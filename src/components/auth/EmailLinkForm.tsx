"use client";

// Asks for an email address to send a link to: to reset a password, or to
// create an account.

import { useRef, useState, type FormEvent } from "react";
import { describeAuthFailure, type FormError } from "@/lib/auth/authErrors";
import { authRequest } from "@/lib/auth/client";
import { signInPath } from "@/lib/auth/rules";
import EmailSent from "./EmailSent";
import { emailProblem, FormProblem, SubmitButton, TextField, useSecondsUntil } from "./fields";

const KINDS = {
  reset: {
    path: "/request-password-reset",
    extra: (returnTo: string) => ({ redirectTo: signInPath(returnTo) }),
    hint: "The one you signed up with.",
    submit: "Email me a link",
    sent: (email: string) => (
      <>
        <p>
          If <strong className="font-semibold break-all">{email}</strong> has an Afterwatch account, we’ve sent it a
          link to choose a new password.
        </p>
        <p className="text-sm text-ink-soft">
          The link works once, for 1 hour. Can’t find it? Check your spam folder, and that the address is the one you
          signed up with.
        </p>
      </>
    ),
  },
  register: {
    path: "/registration/start",
    extra: (returnTo: string) => ({ next: returnTo }),
    hint: "You’ll use this to sign in. It stays private.",
    submit: "Continue",
    sent: (email: string) => (
      <>
        <p>
          Look for our email to <strong className="font-semibold break-all">{email}</strong>. Open the link in it to
          choose your username and password.
        </p>
        <p className="text-sm text-ink-soft">
          The link works for up to 24 hours. Can’t find it? Check your spam folder. We send at most three of these
          emails a day to an address, and the links in all of them work.
        </p>
      </>
    ),
  },
} as const;

export default function EmailLinkForm({ kind, returnTo, devInbox }: {
  kind: keyof typeof KINDS;
  returnTo: string; // where to go once signed in
  devInbox: boolean;
}) {
  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const [formError, setFormError] = useState<FormError | null>(null);
  const [busy, setBusy] = useState(false);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const waitSeconds = useSecondsUntil(waitUntil);
  const sending = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const { path, sent, hint, submit: submitLabel } = KINDS[kind];
  const extra = KINDS[kind].extra(returnTo);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || waitSeconds > 0) return;
    const found = emailProblem(email);
    setFieldError(found);
    if (found) return field.current?.focus();

    sending.current = true;
    setBusy(true);
    setFormError(null);
    const address = email.trim();
    const result = await authRequest(path, { ...extra, email: address });
    sending.current = false;
    setBusy(false);
    if (result.ok) return setSentTo(address);

    const error = describeAuthFailure(result);
    if (error.waitSeconds) setWaitUntil(Date.now() + error.waitSeconds * 1000);
    if (error.field === "email") {
      setFieldError(error.message);
      field.current?.focus();
    } else {
      setFormError(error);
    }
  }

  if (sentTo) {
    return (
      <EmailSent email={sentTo} resendPath={path} resendWith={extra} devInbox={devInbox}>
        {sent(sentTo)}
      </EmailSent>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <FormProblem error={formError} waitSeconds={waitSeconds} />
      <TextField
        ref={field}
        label="Email address"
        name="email"
        type="email"
        autoComplete="username"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        required
        value={email}
        onChange={(e) => {
          setEmail(e.target.value);
          if (fieldError) setFieldError(emailProblem(e.target.value));
        }}
        error={fieldError}
        hint={hint}
      />
      <SubmitButton busy={busy} busyLabel="Sending…" waitSeconds={waitSeconds}>
        {submitLabel}
      </SubmitButton>
    </form>
  );
}
