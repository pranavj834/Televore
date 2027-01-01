"use client";

import Link from "@/components/shell/Link";
import { useRef, useState, type FormEvent } from "react";
import { FormNotice, FormProblem, PasswordField, SubmitButton } from "@/components/auth/fields";
import NewPasswordField from "@/components/auth/NewPasswordField";
import { newPasswordProblem } from "@/lib/auth/rules";
import { useSettingsRequest } from "./useSettingsRequest";

export default function PasswordForm({ email }: { email: string }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<{ current?: string; next?: string }>({});
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNext, setShowNext] = useState(false);
  const [saved, setSaved] = useState(false);
  const { send, busy, problem, waitSeconds } = useSettingsRequest();
  const currentField = useRef<HTMLInputElement>(null);
  const nextField = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || waitSeconds > 0) return;
    setShowCurrent(false);
    setShowNext(false);
    setSaved(false);
    const found = {
      current: current ? undefined : "Please enter your current password.",
      next: newPasswordProblem(next),
    };
    setErrors(found);
    if (found.current) return currentField.current?.focus();
    if (found.next) return nextField.current?.focus();

    const answer = await send("/change-password", { currentPassword: current, newPassword: next });
    if (answer === "done") {
      setCurrent("");
      setNext("");
      setSaved(true);
    } else if (answer?.field === "currentPassword") {
      setErrors({ current: answer.message });
      currentField.current?.focus();
    } else if (answer?.field === "password") {
      setErrors({ next: answer.message });
      nextField.current?.focus();
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-label="Password" className="space-y-5">
      <FormProblem error={problem} waitSeconds={waitSeconds} />
      {saved && <FormNotice>Your new password is saved, and you’re signed out on every other device.</FormNotice>}
      {/* Tells password managers which account the new password is for. */}
      <input type="text" name="email" autoComplete="username" value={email} readOnly hidden />
      <PasswordField
        ref={currentField}
        label="Current password"
        name="currentPassword"
        autoComplete="current-password"
        required
        value={current}
        onChange={(e) => {
          setCurrent(e.target.value);
          setSaved(false);
          setErrors((x) => ({ ...x, current: undefined }));
        }}
        visible={showCurrent}
        onToggle={() => setShowCurrent((v) => !v)}
        error={errors.current}
        hint={
          <>
            Can’t remember it?{" "}
            <Link href="/forgot-password" className="font-semibold underline underline-offset-4 hover:text-ink">
              Reset it by email
            </Link>
          </>
        }
      />
      <NewPasswordField
        ref={nextField}
        label="New password"
        name="newPassword"
        value={next}
        onChange={(e) => {
          setNext(e.target.value);
          setSaved(false);
          if (errors.next) setErrors((x) => ({ ...x, next: newPasswordProblem(e.target.value) }));
        }}
        onBlur={() => next && setErrors((x) => ({ ...x, next: newPasswordProblem(next) }))}
        visible={showNext}
        onToggle={() => setShowNext((v) => !v)}
        error={errors.next}
      />
      <SubmitButton busy={busy} busyLabel="Saving…" waitSeconds={waitSeconds}>
        Change password
      </SubmitButton>
    </form>
  );
}
