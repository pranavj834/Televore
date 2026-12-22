import "server-only";

import { auth } from "./auth";

// Whether a password-reset link can still be used, so that nobody chooses a
// new password only to hear that it can't be saved. Doesn't use the link up;
// Better Auth checks it again, and uses it up, when the password is saved.
// Used links are deleted, so they can't be told apart from made-up ones.
export async function resetLinkWorks(token: string): Promise<boolean> {
  const { internalAdapter } = await auth.$context;
  const link = await internalAdapter.findVerificationValue(`reset-password:${token}`);
  return link !== null && link.expiresAt > new Date();
}
