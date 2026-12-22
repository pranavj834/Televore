"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { FormAlert, FormProblem, SubmitButton, useSecondsUntil } from "@/components/auth/fields";
import NewPasswordField from "@/components/auth/NewPasswordField";
import { describeAuthFailure, isDeadLink, type FormError } from "@/lib/auth/authErrors";
import { authRequest } from "@/lib/auth/client";
import { newPasswordProblem, withReturn } from "@/lib/auth/rules";
import { announceSessionChange } from "@/lib/auth/sessionSync";

export default function ResetPasswordForm({ token, returnTo, linkWorks }: {
  token: string;
  returnTo: string;
  linkWorks: boolean;
}) {
  const [password, setPassword] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const [formError, setFormError] = useState<FormError | null>(null);
  const [dead, setDead] = useState(!linkWorks);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const waitSeconds = useSecondsUntil(waitUntil);
  const sending = useRef(false);
  const field = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || waitSeconds > 0) return;
    setShowPassword(false);
    const found = newPasswordProblem(password);
    setFieldError(found);
    if (found) return field.current?.focus();

    sending.current = true;
    setBusy(true);
    setFormError(null);
    const result = await authRequest("/reset-password", { token, newPassword: password });
    if (result.ok) {
      announceSessionChange(); // this person may be signed in in other tabs
      // A full page load, so the navbar shows the signed-out state. Replaces
      // this page, so "back" doesn't lead to a link that's used up.
      window.location.replace(withReturn("/sign-in", returnTo, { reset: "1" }));
      return;
    }
    sending.current = false;
    setBusy(false);
    if (isDeadLink(result)) return setDead(true);
    const error = describeAuthFailure(result);
    if (error.waitSeconds) setWaitUntil(Date.now() + error.waitSeconds * 1000);
    if (error.field === "password") {
      setFieldError(error.message);
      field.current?.focus();
    } else {
      setFormError(error);
    }
  }

  if (dead) {
    return (
      <div className="space-y-6">
        <FormAlert>
          This link doesn’t work. It may have expired, been used already, or been copied incompletely. Links work once,
          for 1 hour.
        </FormAlert>
        <Link
          href={withReturn("/forgot-password", returnTo)}
          className="inline-block rounded-full bg-ink px-5 py-2.5 font-semibold text-paper hover:bg-pop"
        >
          Get a new link
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <FormProblem error={formError} waitSeconds={waitSeconds} />
      <NewPasswordField
        ref={field}
        label="New password"
        value={password}
        onChange={(e) => {
          setPassword(e.target.value);
          if (fieldError) setFieldError(newPasswordProblem(e.target.value));
        }}
        onBlur={() => password && setFieldError(newPasswordProblem(password))}
        visible={showPassword}
        onToggle={() => setShowPassword((v) => !v)}
        error={fieldError}
      />
      <SubmitButton busy={busy} busyLabel="Saving…" waitSeconds={waitSeconds}>
        Save new password
      </SubmitButton>
    </form>
  );
}
