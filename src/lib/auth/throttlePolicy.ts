// How long someone waits after unsuccessful sign-ins to the same account (see
// signInThrottle.ts). Kept separate so it can be tested on its own.

export const FAILURES_BEFORE_WAITING = 4;
const WAIT_MINUTES = [1, 5, 15, 30]; // after the 4th, 5th, 6th, and 7th or later
export const MAX_WAIT_MINUTES = WAIT_MINUTES[WAIT_MINUTES.length - 1];
export const FORGET_AFTER_MS = 24 * 60 * 60 * 1000; // a day without unsuccessful attempts

// How long to wait after this many unsuccessful attempts in a row, in ms.
export function waitAfter(failures: number): number {
  if (failures < FAILURES_BEFORE_WAITING) return 0;
  const step = Math.min(failures - FAILURES_BEFORE_WAITING, WAIT_MINUTES.length - 1);
  return WAIT_MINUTES[step] * 60_000;
}

const inMinutes = (seconds: number) => {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
};

// When changing the password.
export const wrongPasswordsMessage = (retryAfterSeconds: number) =>
  `The current password was wrong too many times. Please try again in ${inMinutes(retryAfterSeconds)}, or reset your password by email.`;

// The same message whether or not the email has an account.
export function lockedMessage(retryAfterSeconds: number): string {
  const wait = inMinutes(retryAfterSeconds);
  return `Too many unsuccessful attempts to sign in to this account. Please try again in ${wait}, or reset your password.`;
}
