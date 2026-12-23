"use client";

import { useId, useRef, useState } from "react";
import { FormProblem } from "@/components/auth/fields";
import { announceSessionChange } from "@/lib/auth/sessionSync";
import { useSettingsRequest } from "./useSettingsRequest";

// Asks first, in the browser's own dialog: it keeps the keyboard inside,
// closes with Escape, and gives the focus back to the button afterwards.
export default function SignOutEverywhere() {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [leaving, setLeaving] = useState(false); // until the sign-in page has loaded
  const { send, busy: sending, problem, setProblem, waitSeconds } = useSettingsRequest();
  const busy = sending || leaving;

  async function confirm() {
    if (busy || (await send("/revoke-sessions")) !== "done") return;
    setLeaving(true);
    announceSessionChange();
    // A full page load, so nothing from before stays in memory.
    window.location.replace("/sign-in?everywhere=1");
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setProblem(null);
          dialog.current?.showModal();
        }}
        className="rounded-full border border-ink px-5 py-2.5 font-semibold text-ink hover:bg-paper-deep"
      >
        Sign out of all devices
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        onCancel={(event) => busy && event.preventDefault()}
        className="m-auto w-[calc(100%-3rem)] max-w-md rounded-3xl border border-line bg-paper p-6 text-ink shadow-lg backdrop:bg-ink/50"
      >
        <h3 id={`${id}-title`} className="font-display text-2xl font-semibold">
          Sign out of all devices?
        </h3>
        <p id={`${id}-text`} className="mt-2 mb-5 text-ink-soft">
          You’ll be signed out everywhere, including here. You can sign in again with your email address and password.
        </p>
        <FormProblem error={problem} waitSeconds={waitSeconds} />
        <div className="mt-5 flex flex-wrap justify-end gap-3">
          {/* First, so it has the focus when the dialog opens. */}
          <button
            type="button"
            onClick={() => !busy && dialog.current?.close()}
            className="rounded-full px-5 py-2.5 font-semibold text-ink hover:bg-paper-deep"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            aria-disabled={busy || waitSeconds > 0}
            aria-busy={busy || undefined}
            className="rounded-full bg-ink px-5 py-2.5 font-semibold text-paper hover:bg-pop aria-disabled:cursor-wait aria-disabled:bg-ink/60"
          >
            {busy ? "Signing out…" : "Sign out everywhere"}
          </button>
        </div>
      </dialog>
    </>
  );
}
