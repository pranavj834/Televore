// Applies the rules for usernames and display names (rules.ts) to what a
// request contains, and refuses it with a code and message for the forms.

import "server-only";

import { APIError } from "better-auth/api";
import {
  DISPLAY_NAME_MESSAGES,
  displayNameProblem,
  normalizeDisplayName,
  USERNAME_MESSAGES,
  usernameProblem,
} from "./rules";

export const badRequest = (code: string, message: string) => APIError.from("BAD_REQUEST", { code, message });

export function checkUsername(typed: unknown): string {
  if (typeof typed !== "string" || typed.trim() === "") {
    throw badRequest("USERNAME_REQUIRED", "Please choose a username.");
  }
  const value = typed.trim();
  const problem = usernameProblem(value);
  if (problem) throw badRequest(`USERNAME_${problem.toUpperCase()}`, USERNAME_MESSAGES[problem]);
  return value;
}

export function checkDisplayName(name: unknown): string {
  if (typeof name !== "string") throw badRequest("DISPLAY_NAME_EMPTY", DISPLAY_NAME_MESSAGES.empty);
  const problem = displayNameProblem(name);
  if (problem) throw badRequest(`DISPLAY_NAME_${problem.toUpperCase()}`, DISPLAY_NAME_MESSAGES[problem]);
  return normalizeDisplayName(name);
}

// Two people saving the same username at the same moment: both were told it's
// free, and the database let only one have it.
export function lostUsernameRace(error: unknown): boolean {
  const { code, meta } = (error ?? {}) as { code?: string; meta?: unknown };
  return code === "P2002" && /username/i.test(JSON.stringify(meta) ?? "");
}
export const USERNAME_TAKEN = {
  code: "USERNAME_IS_ALREADY_TAKEN",
  message: "Username is already taken. Please try another.",
};
