"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import {
  FormAlert,
  FormNotice,
  FormProblem,
  SubmitButton,
  TextField,
  useSecondsUntil,
} from "@/components/auth/fields";
import NewPasswordField from "@/components/auth/NewPasswordField";
import { describeAuthFailure, type FormError } from "@/lib/auth/authErrors";
import { authRequest } from "@/lib/auth/client";
import {
  newPasswordProblem,
  USERNAME_MAX,
  USERNAME_MESSAGES,
  USERNAME_MIN,
  usernameProblem,
  withReturn,
} from "@/lib/auth/rules";
import { announceSessionChange } from "@/lib/auth/sessionSync";

type Field = "username" | "password";
type Errors = Partial<Record<Field, string>>;

const check: Record<Field, (value: string) => string | undefined> = {
  username(value) {
    if (!value.trim()) return "Please choose a username.";
    const problem = usernameProblem(value.trim());
    return problem ? USERNAME_MESSAGES[problem] : undefined;
  },
  password: newPasswordProblem,
};

export default function FinishForm({ token, email, returnTo, signedInAs }: {
  token: string;
  email: string | null; // null: the link doesn't work
  returnTo: string;
  signedInAs: string | null;
}) {
  const [values, setValues] = useState({ username: "", password: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<FormError | null>(null);
  const [usernameFree, setUsernameFree] = useState<string | null>(null); // the name confirmed as available
  const [dead, setDead] = useState(email === null);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const waitSeconds = useSecondsUntil(waitUntil);
  const sending = useRef(false); // set at once, so a double click can't send twice
  const usernameField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const focus = (field: Field) => ({ username: usernameField, password: passwordField })[field].current?.focus();

  const update = (field: Field, value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    // Once a field shows a problem, it disappears as soon as it's fixed.
    if (errors[field]) setErrors((e) => ({ ...e, [field]: check[field](value) }));
  };

  // Checked when leaving a field, not on every key press.
  const leave = async (field: Field) => {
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

    const found: Errors = { username: check.username(values.username), password: check.password(values.password) };
    setErrors(found);
    const firstProblem = (Object.keys(found) as Field[]).find((field) => found[field]);
    if (firstProblem) return focus(firstProblem);

    sending.current = true;
    setBusy(true);
    setFormError(null);
    const result = await authRequest<{ signedIn: boolean }>("/registration/finish", {
      token,
      username: values.username.trim(),
      password: values.password,
    });
    if (result.ok) {
      if (result.data.signedIn) announceSessionChange();
      // A full page load, so the navbar shows the signed-in state. Replaces
      // this page, so "back" doesn't lead to a link that's used up.
      window.location.replace(result.data.signedIn ? returnTo : withReturn("/sign-in", returnTo, { created: "1" }));
      return;
    }
    sending.current = false;
    setBusy(false);
    if (result.code === "REGISTRATION_LINK_INVALID") return setDead(true);
    const error = describeAuthFailure(result);
    if (error.waitSeconds) setWaitUntil(Date.now() + error.waitSeconds * 1000);
    if (error.field === "username" || error.field === "password") {
      const { field, message } = error;
      setErrors((e) => ({ ...e, [field]: message }));
      focus(field);
    } else {
      setFormError(error);
    }
  }

  if (dead) {
    return (
      <div className="space-y-6">
        <FormAlert>
          This link doesn’t work. It may have expired, been copied incompletely, or been used already: if you’ve
          finished your account, just sign in. Links work for 24 hours.
        </FormAlert>
        <Link
          href={withReturn("/sign-up", returnTo)}
          className="inline-block rounded-full bg-ink px-5 py-2.5 font-semibold text-paper hover:bg-pop"
        >
          Get a new link
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {/* Prominent, in case the link was someone else's: the account belongs to
          whoever reads this address's email. */}
      <div className="rounded-2xl border border-line bg-white px-5 py-4">
        <p className="text-sm text-ink-soft">You’re creating an account for</p>
        <p className="mt-0.5 text-lg font-semibold break-all">{email}</p>
        <p className="mt-1 text-sm text-ink-soft">Not your email address? Then please don’t continue.</p>
      </div>
      {signedInAs && (
        <FormNotice>
          You’re signed in as {signedInAs}. Finishing here signs you in to the new account instead.
        </FormNotice>
      )}
      <FormProblem error={formError} waitSeconds={waitSeconds} />
      {/* Tells password managers which account the new password is for. */}
      <input type="text" name="email" autoComplete="username" value={email ?? ""} readOnly hidden />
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
      <NewPasswordField
        ref={passwordField}
        label="Password"
        value={values.password}
        onChange={(e) => update("password", e.target.value)}
        onBlur={() => leave("password")}
        visible={showPassword}
        onToggle={() => setShowPassword((v) => !v)}
        error={errors.password}
      />
      <SubmitButton busy={busy} busyLabel="Creating your account…" waitSeconds={waitSeconds}>
        Create account
      </SubmitButton>
    </form>
  );
}
