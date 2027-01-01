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
        className="btn"
      >
        Sign out of all devices
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        onCancel={(event) => busy && event.preventDefault()}
        className="entry-form m-auto w-[calc(100%-3rem)] max-w-md p-6"
      >
        <h3 id={`${id}-title`} className="text-2xl leading-tight font-bold tracking-tight">
          Sign out of all devices?
        </h3>
        <p id={`${id}-text`} className="mt-2.5 mb-5">
          You’ll be signed out everywhere, including here. You can sign in again with your email address and password.
        </p>
        <FormProblem error={problem} waitSeconds={waitSeconds} />
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          {/* First, so it has the focus when the dialog opens. */}
          <button
            type="button"
            onClick={() => !busy && dialog.current?.close()}
            className="btn"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            aria-disabled={busy || waitSeconds > 0}
            aria-busy={busy || undefined}
            className="btn main"
          >
            {busy ? "Signing out…" : "Sign out everywhere"}
          </button>
        </div>
      </dialog>
    </>
  );
}
