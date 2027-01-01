"use client";

import Link from "@/components/shell/Link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { describeAuthFailure, formatCountdown, type FormError } from "@/lib/auth/authErrors";
import { authRequest } from "@/lib/auth/client";
import { FormNotice, FormProblem, useSecondsUntil } from "./fields";

const PAUSE_SECONDS = 60; // between emails, so an impatient click doesn't use up the limit

// "Check your email", after asking for a link, with a button to send another.
// The answer is the same whether or not an email was sent, so neither this
// nor `children` may promise that one was (unless we know).
export default function EmailSent({ email, resendPath, resendWith, devInbox, children }: {
  email: string;
  resendPath: "/registration/start" | "/request-password-reset";
  resendWith: object; // sent along with the email address
  devInbox: boolean;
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
    <div>
      <h2 ref={heading} tabIndex={-1} className="text-[1.6875rem] leading-tight font-bold tracking-tight focus:outline-none">
        Check your email
      </h2>
      <div className="mt-3 space-y-3 text-ink">{children}</div>
      {devInbox && (
        <p className="mt-3 text-sm text-ink-soft">
          Development: emails aren’t really sent. Open the{" "}
          <Link href="/dev-inbox" className="text-link">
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
        <button
          type="button"
          onClick={resend}
          aria-disabled={busy || waitSeconds > 0}
          aria-busy={busy || undefined}
          className="btn"
        >
          {busy ? "Sending…" : waitSeconds > 0 ? `Send again in ${formatCountdown(waitSeconds)}` : "Send it again"}
        </button>
      </div>
    </div>
  );
}
