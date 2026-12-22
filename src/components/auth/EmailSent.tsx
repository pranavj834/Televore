"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { describeAuthFailure, formatCountdown, type FormError } from "@/lib/auth/authErrors";
import { authRequest } from "@/lib/auth/client";
import { FormNotice, FormProblem, useSecondsUntil } from "./fields";

const PAUSE_SECONDS = 60; // between emails, so an impatient click doesn't use up the limit

// "Check your email", after asking for a link, with a button to send another.
// The answer is the same whether or not an email was sent, so neither this
// nor `children` may promise that one was (unless we know).
export default function EmailSent({ email, resendPath, resendWith, devInbox, action, children }: {
  email: string;
  resendPath: "/send-verification-email" | "/request-password-reset";
  resendWith: object; // sent along with the email address
  devInbox: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const waitSeconds = useSecondsUntil(waitUntil);

  useEffect(() => heading.current?.focus(), []);

  async function resend() {
    if (sending.current || waitSeconds > 0) return;
    sending.current = true;
    setBusy(true);
    setResent(false);
    setError(null);
    const result = await authRequest(resendPath, { ...resendWith, email });
    sending.current = false;
    setBusy(false);
    if (result.ok) {
      setResent(true);
      setWaitUntil(Date.now() + PAUSE_SECONDS * 1000);
      return;
    }
    const problem = describeAuthFailure(result);
    setError(problem);
    if (problem.waitSeconds) setWaitUntil(Date.now() + problem.waitSeconds * 1000);
  }

  return (
    <div className="rounded-2xl border border-line bg-white px-6 py-7">
      <h2 ref={heading} tabIndex={-1} className="font-display text-2xl font-semibold tracking-tight focus:outline-none">
        Check your email
      </h2>
      <div className="mt-3 space-y-3 text-ink">{children}</div>
      {devInbox && (
        <p className="mt-3 text-sm text-ink-soft">
          Development: emails aren’t really sent. Open the{" "}
          <Link href="/dev-inbox" className="font-medium text-pop underline underline-offset-2">
            development inbox
          </Link>{" "}
          to find it.
        </p>
      )}
      <div className="mt-4 space-y-3 empty:hidden">
        {resent && <FormNotice>Done. If a link is needed, another one is on its way.</FormNotice>}
        <FormProblem error={error} waitSeconds={waitSeconds} />
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        {action}
        <button
          type="button"
          onClick={resend}
          aria-disabled={busy || waitSeconds > 0}
          aria-busy={busy || undefined}
          className="rounded-full border border-line px-5 py-2.5 font-semibold text-ink hover:border-ink aria-disabled:cursor-not-allowed aria-disabled:border-line aria-disabled:text-ink-soft"
        >
          {busy ? "Sending…" : waitSeconds > 0 ? `Send again in ${formatCountdown(waitSeconds)}` : "Send it again"}
        </button>
      </div>
    </div>
  );
}
