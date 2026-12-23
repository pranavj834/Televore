"use client";

// Building blocks for the sign-in and sign-up forms. Every field has a visible
// label, its hint and error are read out with it (aria-describedby), and the
// names and autocomplete values let browsers and password managers fill it in.

import { useId, useSyncExternalStore, type ComponentProps, type ReactNode, type Ref } from "react";
import { formatCountdown, type FormError } from "@/lib/auth/authErrors";

const INPUT =
  "block w-full rounded-xl border border-line bg-white px-4 py-2.5 text-base text-ink " +
  "transition-colors placeholder:text-ink-soft/70 hover:border-ink-soft/60 " +
  "focus:border-ink focus:outline-2 focus:outline-offset-2 focus:outline-pop " +
  "aria-invalid:border-pop";

type FieldProps = Omit<ComponentProps<"input">, "id" | "ref"> & {
  label: string;
  hint?: ReactNode;
  error?: string;
  ref?: Ref<HTMLInputElement>;
  trailing?: ReactNode; // e.g. the show/hide button inside the field
};

export function TextField({ label, hint, error, trailing, ref, className, ...input }: FieldProps) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-semibold text-ink">
        {label}
      </label>
      <div className="relative mt-1.5">
        <input
          id={id}
          ref={ref}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`${INPUT} ${trailing ? "pr-20" : ""}`}
          {...input}
        />
        {trailing}
      </div>
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-pop">
          {error}
        </p>
      )}
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-ink-soft">
          {hint}
        </p>
      )}
    </div>
  );
}

// A password field with a button to show what was typed. The form hides it
// again when it's sent, so that browsers offer to save the password.
export function PasswordField({ visible, onToggle, ...props }: Omit<FieldProps, "type" | "trailing"> & {
  visible: boolean;
  onToggle: () => void;
}) {
  return (
    <TextField
      {...props}
      type={visible ? "text" : "password"}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      trailing={
        <button
          type="button"
          onClick={onToggle}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="absolute inset-y-1.5 right-1.5 rounded-lg px-3 text-sm font-semibold text-ink-soft hover:bg-paper-deep hover:text-ink"
        >
          {visible ? "Hide" : "Show"}
        </button>
      }
    />
  );
}

// A problem with the whole form, announced by screen readers when it appears.
export function FormAlert({ children, reference }: { children: ReactNode; reference?: string }) {
  return (
    <div role="alert" className="rounded-xl border border-pop/40 bg-pop-soft/60 px-4 py-3 text-sm text-ink">
      <p>{children}</p>
      {reference && (
        <p className="mt-1 text-ink-soft">
          Error code: <span className="font-mono">{reference}</span>
        </p>
      )}
    </div>
  );
}

// Good news or information, such as "your email is confirmed".
export function FormNotice({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="rounded-xl border border-line bg-paper-deep px-4 py-3 text-sm text-ink">
      {children}
    </div>
  );
}

// Seconds left until `until` (a time in milliseconds). Always read from the
// clock, so it's right from the first moment and after the computer has slept.
export function useSecondsUntil(until: number | null): number {
  return useSyncExternalStore(
    everyQuarterSecond,
    () => (until === null ? 0 : Math.max(0, Math.ceil((until - Date.now()) / 1000))),
    () => 0,
  );
}

// Checked often so that no second is skipped; only a new value draws again.
function everyQuarterSecond(check: () => void) {
  const timer = setInterval(check, 250);
  return () => clearInterval(timer);
}

// Not `disabled` while busy or waiting, which would make keyboard and screen
// reader users lose their place; the form ignores it instead.
export function SubmitButton({ busy, busyLabel, waitSeconds, children }: {
  busy: boolean;
  busyLabel: string;
  waitSeconds: number;
  children: ReactNode;
}) {
  const blocked = busy || waitSeconds > 0;
  return (
    <button
      type="submit"
      aria-disabled={blocked}
      className="w-full rounded-full bg-ink px-5 py-3 font-semibold text-paper transition-colors hover:bg-pop aria-disabled:cursor-not-allowed aria-disabled:bg-ink/60 aria-busy:cursor-wait"
      aria-busy={busy || undefined}
    >
      {busy ? busyLabel : waitSeconds > 0 ? `Try again in ${formatCountdown(waitSeconds)}` : children}
    </button>
  );
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function emailProblem(email: string): string | undefined {
  if (!email.trim()) return "Please enter your email address.";
  if (!EMAIL_PATTERN.test(email.trim())) return "Please enter a valid email address, like name@example.com.";
}

// The form's overall problem, if any. Once a wait is over, says so instead.
export function FormProblem({ error, waitSeconds }: {
  error: Omit<FormError, "field"> | null;
  waitSeconds: number;
}) {
  if (!error) return null;
  if (error.waitSeconds && waitSeconds === 0) return <FormNotice>You can try again now.</FormNotice>;
  return <FormAlert reference={error.reference}>{error.message}</FormAlert>;
}
