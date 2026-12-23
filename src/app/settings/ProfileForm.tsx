"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { FormNotice, FormProblem, SubmitButton, TextField } from "@/components/auth/fields";
import { authRequest } from "@/lib/auth/client";
import {
  DISPLAY_NAME_MAX,
  DISPLAY_NAME_MESSAGES,
  displayNameProblem,
  normalizeDisplayName,
  USERNAME_MAX,
  USERNAME_MESSAGES,
  USERNAME_MIN,
  usernameProblem,
} from "@/lib/auth/rules";
import { announceSessionChange } from "@/lib/auth/sessionSync";
import { useSettingsRequest } from "./useSettingsRequest";

type Field = "displayName" | "username";
type Values = Record<Field, string>;

const TAKEN = "That username is taken. Please choose another.";

const check: Record<Field, (value: string) => string | undefined> = {
  displayName(value) {
    const problem = displayNameProblem(value);
    return problem ? DISPLAY_NAME_MESSAGES[problem] : undefined;
  },
  username(value) {
    if (!value.trim()) return "Please choose a username.";
    const problem = usernameProblem(value.trim());
    return problem ? USERNAME_MESSAGES[problem] : undefined;
  },
};

export default function ProfileForm(saved: Values) {
  const router = useRouter();
  // Only what has been typed. Untouched fields show what's saved, also when
  // it's changed in another tab.
  const [typed, setTyped] = useState<Partial<Values>>({});
  const [errors, setErrors] = useState<Partial<Values>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const { send, busy, problem, setProblem, waitSeconds } = useSettingsRequest();
  const displayNameField = useRef<HTMLInputElement>(null);
  const usernameField = useRef<HTMLInputElement>(null);
  const focus = (field: Field) => (field === "username" ? usernameField : displayNameField).current?.focus();
  const values: Values = { displayName: typed.displayName ?? saved.displayName, username: typed.username ?? saved.username };

  const update = (field: Field, value: string) => {
    setTyped((t) => ({ ...t, [field]: value }));
    setNotice(null);
    if (errors[field]) setErrors((e) => ({ ...e, [field]: check[field](value) }));
  };

  // Checked when leaving a field, not on every key press.
  const leave = async (field: Field) => {
    if (typed[field] === undefined) return;
    const found = check[field](values[field]);
    setErrors((e) => ({ ...e, [field]: found }));
    const name = values.username.trim();
    // Their own username counts as taken, but they can change its capitals.
    if (field !== "username" || found || name.toLowerCase() === saved.username.toLowerCase()) return;
    const answer = await authRequest<{ available: boolean }>("/is-username-available", { username: name });
    if (!answer.ok || answer.data.available || usernameField.current?.value.trim() !== name) return; // checked again when saved
    setErrors((e) => ({ ...e, username: TAKEN }));
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || refreshing) return;
    setNotice(null);
    const found = { displayName: check.displayName(values.displayName), username: check.username(values.username) };
    setErrors(found);
    if (found.displayName || found.username) return focus(found.displayName ? "displayName" : "username");

    const name = normalizeDisplayName(values.displayName);
    const username = values.username.trim();
    const changes = {
      ...(name !== saved.displayName && { name }),
      ...(username !== saved.username && { username }),
    };
    if (Object.keys(changes).length === 0) {
      setTyped({});
      setProblem(null);
      setNotice("There’s nothing new to save.");
      return;
    }

    const answer = await send("/update-user", changes);
    if (answer === "done") {
      setNotice("Your profile is saved.");
      announceSessionChange(); // other tabs show the name too
      // Asks the server for this page and the navbar again. What was typed is
      // kept on screen until then, so the old name doesn't flash by.
      startRefresh(() => {
        setTyped({});
        router.refresh();
      });
    } else if (answer?.field === "displayName" || answer?.field === "username") {
      const { field, message } = answer;
      setErrors((e) => ({ ...e, [field]: message }));
      focus(field);
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-label="Profile" className="space-y-5">
      <FormProblem error={problem} waitSeconds={waitSeconds} />
      {notice && <FormNotice>{notice}</FormNotice>}
      <TextField
        ref={displayNameField}
        label="Display name"
        name="displayName"
        autoComplete="name"
        required
        value={values.displayName}
        onChange={(e) => update("displayName", e.target.value)}
        onBlur={() => leave("displayName")}
        error={errors.displayName}
        hint={`Shown across Afterwatch. Any language, up to ${DISPLAY_NAME_MAX} characters.`}
      />
      <TextField
        ref={usernameField}
        label="Username"
        name="handle" // "username" would make browsers offer an email address
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        required
        maxLength={USERNAME_MAX}
        value={values.username}
        onChange={(e) => update("username", e.target.value)}
        onBlur={() => leave("username")}
        error={errors.username}
        hint={`${USERNAME_MIN} to ${USERNAME_MAX} letters, numbers or underscores. If you change it, someone else can take the old one.`}
      />
      <SubmitButton busy={busy || refreshing} busyLabel="Saving…" waitSeconds={waitSeconds}>
        Save profile
      </SubmitButton>
    </form>
  );
}
