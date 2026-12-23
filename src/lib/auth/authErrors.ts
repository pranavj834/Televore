// Turns answers from /api/auth into messages for the sign-in and sign-up
// forms. Used in the browser, so it holds no secrets and imports nothing from
// the server.

import type { Problem } from "@/lib/serverErrors";

// Seconds until a sign-in can be tried again, for each limit that applies.
export type SignInLimits = { account?: number; connection?: number };

// What the forms get back from /api/auth (see client.ts).
export type AuthFailure = {
  status: number; // 0 when the server couldn't be reached at all
  code: string;
  message: string;
  retryAfterSeconds?: number;
  limits?: SignInLimits; // only when a sign-in is refused
  problem?: Problem;
  reference?: string;
};

export type FormField = "email" | "username" | "password";

export type FormError = {
  message: string;
  field?: FormField; // shown next to this field instead of above the form
  waitSeconds?: number; // the form can't be sent again until then
  reference?: string; // the error code from our log, for unexpected problems
};

// "1 minute", "45 seconds", "12 minutes": rounded up, so it's never too short.
export function formatWait(seconds: number): string {
  if (seconds < 60) {
    const s = Math.max(1, Math.ceil(seconds));
    return `${s} second${s === 1 ? "" : "s"}`;
  }
  const m = Math.ceil(seconds / 60);
  return `${m} minute${m === 1 ? "" : "s"}`;
}

// Which limits refused a sign-in, or null if it wasn't a limit.
export function signInLimits(failure: AuthFailure): SignInLimits | null {
  if (failure.status !== 429) return null;
  if (failure.limits) return failure.limits;
  const seconds = failure.retryAfterSeconds ?? 60;
  return failure.code === "TOO_MANY_FAILED_SIGN_INS" ? { account: seconds } : { connection: seconds };
}

// Why sign-ins have to wait, and for how long: as long as the longer of the
// two. In whole minutes, since it's shown beside a countdown and read out by
// screen readers whenever it changes.
export function describeSignInLimits({ account = 0, connection = 0 }: SignInLimits): string | null {
  const seconds = Math.max(account, connection);
  if (seconds <= 0) return null;
  const wait = seconds < 60 ? "less than a minute" : formatWait(seconds);
  if (account > 0 && connection > 0) {
    return `Too many unsuccessful attempts to sign in to this account, and too many attempts from your connection. Please wait ${wait} before trying again.`;
  }
  return account > 0
    ? `Too many unsuccessful attempts to sign in to this account. For its protection, please wait ${wait} before trying again.`
    : `Too many attempts from your connection. Please wait ${wait} before trying again.`;
}

// "0:45", "14:30": for the countdown on the button.
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const SERVER_MESSAGES: Record<Problem, string> = {
  unavailable: "We can’t reach our database right now. This is usually temporary, so please try again in a moment.",
  timeout: "This is taking too long. Please try again in a moment.",
  unexpected: "Something unexpected went wrong. If trying again doesn’t help, the code below will help find the cause.",
};

// A password-reset link that's made up, used or expired, or whose account is gone.
export const isDeadLink = ({ code }: AuthFailure) => code === "INVALID_TOKEN" || code === "USER_NOT_FOUND";

export function describeAuthFailure(failure: AuthFailure): FormError {
  const { code, status } = failure;

  if (status === 0) {
    return { message: "We couldn’t reach Afterwatch. Please check your internet connection and try again." };
  }

  // Sign-ins have a second limit, and use signInLimits instead.
  if (status === 429) {
    const wait = failure.retryAfterSeconds ?? 60;
    return {
      message: `Too many attempts from your connection. Please wait ${formatWait(wait)} before trying again.`,
      waitSeconds: wait,
    };
  }

  if (failure.problem) {
    return { message: SERVER_MESSAGES[failure.problem], reference: failure.reference };
  }

  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return { message: "That email address and password don’t match. Please check them and try again." };
    case "EMAIL_NOT_VERIFIED":
      return {
        message:
          "This account’s email address was never confirmed, so it can’t be used to sign in.", // can't happen to new accounts
      };
    case "INVALID_EMAIL":
    case "VALIDATION_ERROR": // only email addresses are checked this way
      return { message: "Please enter a valid email address.", field: "email" };
    case "PASSWORD_TOO_SHORT":
    case "PASSWORD_TOO_LONG":
    case "PASSWORD_COMPROMISED":
      return { message: failure.message, field: "password" };
    case "USERNAME_IS_ALREADY_TAKEN":
      return { message: "That username is taken. Please choose another.", field: "username" };
    case "PASSWORD_CHECK_UNAVAILABLE":
      return { message: failure.message };
  }
  // Our own username rules (USERNAME_TOO_SHORT, USERNAME_RESERVED, ...) and
  // Better Auth's (USERNAME_TOO_LONG, INVALID_USERNAME, ...).
  if (code.startsWith("USERNAME_") || code === "INVALID_USERNAME") {
    return { message: failure.message, field: "username" };
  }
  // Anything else, such as a request refused as coming from another site
  // (which a page left open from an older version could cause).
  return { message: "Something went wrong. Please reload the page and try again." };
}

export type SettingsError = Omit<FormError, "field"> & { field?: "displayName" | "username" | "currentPassword" | "password" };

// The same for the forms on the settings page.
export function describeSettingsFailure(failure: AuthFailure): SettingsError {
  const { code, message, retryAfterSeconds } = failure;
  if (code === "INVALID_PASSWORD") {
    return { message: "That isn’t your current password. Please check it and try again.", field: "currentPassword" };
  }
  if (code === "PASSWORD_UNCHANGED") return { message, field: "password" };
  if (code === "TOO_MANY_WRONG_PASSWORDS") return { message, waitSeconds: retryAfterSeconds ?? 60 };
  if (code.startsWith("DISPLAY_NAME_")) return { message, field: "displayName" };
  const { field, ...problem } = describeAuthFailure(failure);
  return field === "username" || field === "password" ? { ...problem, field } : problem;
}

// Up to two letters for the avatar: "Pranav Jasti" or "pranav_j" → "PJ", "heisenberg" → "H".
// Counts whole characters, so names in any language and emoji work.
export function initialsFor(name: string): string {
  const parts = name.trim().split(/[\s_.-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  // Numbers, as in "night_owl_42", aren't part of the name.
  const named = parts.filter((part) => !/^\p{N}/u.test(part));
  const words = named.length > 0 ? named : parts;
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const first = (word: string) => segmenter.segment(word)[Symbol.iterator]().next().value?.segment ?? "";
  const letters = words.length === 1 ? [first(words[0])] : [first(words[0]), first(words[words.length - 1])];
  return letters.join("").toLocaleUpperCase();
}
