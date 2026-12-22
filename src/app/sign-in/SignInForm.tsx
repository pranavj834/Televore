"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import {
  emailProblem,
  FormAlert,
  FormNotice,
  PasswordField,
  SubmitButton,
  TextField,
  useSecondsUntil,
} from "@/components/auth/fields";
import { describeAuthFailure, describeSignInLimits, signInLimits, type FormError } from "@/lib/auth/authErrors";
import { authRequest } from "@/lib/auth/client";
import { signInPath, withReturn } from "@/lib/auth/rules";
import { announceSessionChange } from "@/lib/auth/sessionSync";

// Waits belong to one account, so typing another email address shows its own.
const accountKey = (email: string) => email.trim().toLowerCase();
const inSeconds = (seconds?: number) => (seconds ? Date.now() + seconds * 1000 : null);

type Errors = { email?: string; password?: string };

export default function SignInForm({ returnTo, notice }: {
  returnTo: string;
  notice: string | null;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<FormError | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false); // the last answer: confirm your email first
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  // When each limit ends (see signInLimits.ts), as a time in milliseconds.
  const [accountWaits, setAccountWaits] = useState<Record<string, number | null>>({});
  const [connectionWait, setConnectionWait] = useState<number | null>(null);
  const [tried, setTried] = useState(false); // hides the notice after the first attempt
  const accountWait = accountWaits[accountKey(email)] ?? null;
  const limits = { account: useSecondsUntil(accountWait), connection: useSecondsUntil(connectionWait) };
  const waitSeconds = Math.max(limits.account, limits.connection);
  const waitMessage = describeSignInLimits(limits);
  const waitIsOver = !waitMessage && !busy && (accountWait !== null || connectionWait !== null);
  const sending = useRef(false);
  const emailField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || waitSeconds > 0) return;
    setShowPassword(false);

    const found: Errors = {
      email: emailProblem(email),
      password: password ? undefined : "Please enter your password.",
    };
    setErrors(found);
    if (found.email) return emailField.current?.focus();
    if (found.password) return passwordField.current?.focus();

    sending.current = true;
    setBusy(true);
    setFormError(null);
    setUnconfirmed(false);
    setTried(true);
    const result = await authRequest("/sign-in/email", {
      email: email.trim(),
      password,
      rememberMe: true,
      callbackURL: signInPath(returnTo), // for the link sent if the email isn't confirmed yet
    });

    if (result.ok) {
      announceSessionChange();
      // A full page load, so the whole page (including the navbar) shows the
      // signed-in state. Stays "busy" until the next page appears.
      window.location.assign(returnTo);
      return;
    }
    sending.current = false;
    setBusy(false);
    const refused = signInLimits(result);
    setAccountWaits((waits) => ({ ...waits, [accountKey(email)]: inSeconds(refused?.account) }));
    setConnectionWait(inSeconds(refused?.connection));
    if (refused) return;
    const error = describeAuthFailure(result);
    if (error.field === "email") {
      setErrors({ email: error.message });
      emailField.current?.focus();
      return;
    }
    setFormError(error);
    setUnconfirmed(result.code === "EMAIL_NOT_VERIFIED");
    // Ready for another try, with the email kept.
    if (result.code === "INVALID_EMAIL_OR_PASSWORD") {
      passwordField.current?.focus();
      passwordField.current?.select();
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {notice && !tried && <FormNotice>{notice}</FormNotice>}
      {waitMessage && <FormAlert>{waitMessage}</FormAlert>}
      {waitIsOver && <FormNotice>You can try again now.</FormNotice>}
      {!waitMessage && !waitIsOver && formError && (
        <FormAlert reference={formError.reference}>
          {formError.message}
          {unconfirmed && (
            <>
              {" "}
              <Link href={withReturn("/verify-email", returnTo)} className="font-semibold underline underline-offset-2">
                Didn’t get it?
              </Link>
            </>
          )}
        </FormAlert>
      )}
      <TextField
        ref={emailField}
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
          if (errors.email) setErrors((x) => ({ ...x, email: emailProblem(e.target.value) }));
        }}
        error={errors.email}
      />
      <PasswordField
        ref={passwordField}
        label="Password"
        name="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => {
          setPassword(e.target.value);
          if (errors.password && e.target.value) setErrors((x) => ({ ...x, password: undefined }));
        }}
        visible={showPassword}
        onToggle={() => setShowPassword((v) => !v)}
        error={errors.password}
      />
      <p className="-mt-2 text-sm">
        <Link href={withReturn("/forgot-password", returnTo)} className="font-medium text-pop underline underline-offset-2">
          Forgot password?
        </Link>
      </p>
      <SubmitButton busy={busy} busyLabel="Signing in…" waitSeconds={waitSeconds}>
        Sign in
      </SubmitButton>
    </form>
  );
}
