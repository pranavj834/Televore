"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  emailProblem,
  FormProblem,
  PasswordField,
  SubmitButton,
  TextField,
  useSecondsUntil,
} from "@/components/auth/fields";
import { describeAuthFailure, type FormError, type FormField } from "@/lib/auth/authErrors";
import { authRequest } from "@/lib/auth/client";
import { PASSWORD_MAX, PASSWORD_MIN, USERNAME_MAX, USERNAME_MESSAGES, USERNAME_MIN, usernameProblem } from "@/lib/auth/rules";

type Errors = Partial<Record<FormField, string>>;

const check: Record<FormField, (value: string) => string | undefined> = {
  email: emailProblem,
  username(value) {
    if (!value.trim()) return "Please choose a username.";
    const problem = usernameProblem(value.trim());
    return problem ? USERNAME_MESSAGES[problem] : undefined;
  },
  password(value) {
    if (!value) return "Please choose a password.";
    if (value.length < PASSWORD_MIN) return `Passwords need at least ${PASSWORD_MIN} characters. This one has ${value.length}.`;
    if (value.length > PASSWORD_MAX) return `Passwords can have up to ${PASSWORD_MAX} characters.`;
  },
};

export default function SignUpForm({ signInHref, devInbox }: { signInHref: string; devInbox: boolean }) {
  const [values, setValues] = useState({ email: "", username: "", password: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<FormError | null>(null);
  const [usernameFree, setUsernameFree] = useState<string | null>(null); // the name confirmed as available
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const waitSeconds = useSecondsUntil(waitUntil);
  const sending = useRef(false); // set at once, so a double click can't send twice
  const emailField = useRef<HTMLInputElement>(null);
  const usernameField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const focus = (field: FormField) =>
    ({ email: emailField, username: usernameField, password: passwordField })[field].current?.focus();
  const doneHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (sentTo) doneHeading.current?.focus();
  }, [sentTo]);

  const update = (field: FormField, value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    // Once a field shows a problem, it disappears as soon as it's fixed.
    if (errors[field]) setErrors((e) => ({ ...e, [field]: check[field](value) }));
  };

  // Checked when leaving a field, not on every key press.
  const leave = async (field: FormField) => {
    const value = values[field];
    if (!value) return;
    const problem = check[field](value);
    setErrors((e) => ({ ...e, [field]: problem }));
    if (field !== "username" || problem) return;

    const name = value.trim();
    const answer = await authRequest<{ available: boolean }>("/is-username-available", { username: name });
    if (!answer.ok || usernameField.current?.value.trim() !== name) return; // checked again when sent
    if (answer.data.available) setUsernameFree(name.toLowerCase());
    else setErrors((e) => ({ ...e, username: "That username is taken. Please choose another." }));
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || waitSeconds > 0) return;
    setShowPassword(false);

    const found: Errors = {
      email: check.email(values.email),
      username: check.username(values.username),
      password: check.password(values.password),
    };
    setErrors(found);
    const firstProblem = (Object.keys(found) as FormField[]).find((field) => found[field]);
    if (firstProblem) {
      focus(firstProblem);
      return;
    }

    sending.current = true;
    setBusy(true);
    setFormError(null);
    const email = values.email.trim();
    const result = await authRequest("/sign-up/email", {
      email,
      username: values.username.trim(),
      password: values.password,
    });
    sending.current = false;
    setBusy(false);

    if (result.ok) {
      setSentTo(email);
      return;
    }
    const error = describeAuthFailure(result);
    if (error.waitSeconds) setWaitUntil(Date.now() + error.waitSeconds * 1000);
    if (error.field) {
      setErrors((e) => ({ ...e, [error.field!]: error.message }));
      focus(error.field);
    } else {
      setFormError(error);
    }
  }

  if (sentTo) {
    return (
      <div className="rounded-2xl border border-line bg-white px-6 py-7">
        <h2 ref={doneHeading} tabIndex={-1} className="font-display text-2xl font-semibold tracking-tight focus:outline-none">
          Check your email
        </h2>
        <p className="mt-3 text-ink">
          We’ve sent a link to <strong className="font-semibold break-all">{sentTo}</strong>. Open it to confirm
          your email address, then sign in. The link works for 24 hours.
        </p>
        <p className="mt-3 text-sm text-ink-soft">
          Can’t find it? Check your spam folder. If the link has expired, just sign in: we’ll send you a new one.
        </p>
        {devInbox && (
          <p className="mt-3 text-sm text-ink-soft">
            Development: emails aren’t really sent. Open the{" "}
            <Link href="/dev-inbox" className="font-medium text-pop underline underline-offset-2">
              development inbox
            </Link>{" "}
            to find it.
          </p>
        )}
        <Link
          href={signInHref}
          className="mt-6 inline-block rounded-full bg-ink px-5 py-2.5 font-semibold text-paper hover:bg-pop"
        >
          Go to sign in
        </Link>
      </div>
    );
  }

  const passwordCount = values.password.length;
  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <FormProblem error={formError} waitSeconds={waitSeconds} />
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
        value={values.email}
        onChange={(e) => update("email", e.target.value)}
        onBlur={() => leave("email")}
        error={errors.email}
        hint="You’ll use this to sign in. It stays private."
      />
      <TextField
        ref={usernameField}
        label="Username"
        name="handle"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        required
        minLength={USERNAME_MIN}
        maxLength={USERNAME_MAX}
        value={values.username}
        onChange={(e) => {
          update("username", e.target.value);
          setUsernameFree(null);
        }}
        onBlur={() => leave("username")}
        error={errors.username}
        hint={
          !errors.username && usernameFree === values.username.trim().toLowerCase() && usernameFree
            ? `✓ “${values.username.trim()}” is available.`
            : `${USERNAME_MIN}–${USERNAME_MAX} letters, numbers or underscores. Others will see it on your profile.`
        }
      />
      <PasswordField
        ref={passwordField}
        label="Password"
        name="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN}
        maxLength={PASSWORD_MAX}
        // Tells Safari's password generator our rules.
        {...{ passwordrules: `minlength: ${PASSWORD_MIN}; maxlength: ${PASSWORD_MAX};` }}
        value={values.password}
        onChange={(e) => update("password", e.target.value)}
        onBlur={() => leave("password")}
        visible={showPassword}
        onToggle={() => setShowPassword((v) => !v)}
        error={errors.password}
        hint={
          passwordCount >= PASSWORD_MIN && passwordCount <= PASSWORD_MAX
            ? "✓ Long enough."
            : `At least ${PASSWORD_MIN} characters${passwordCount ? ` (${passwordCount} so far)` : ""}. A few unrelated words make a strong password that’s easy to remember.`
        }
      />
      <SubmitButton busy={busy} busyLabel="Creating your account…" waitSeconds={waitSeconds}>
        Create account
      </SubmitButton>
    </form>
  );
}
