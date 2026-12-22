// Who is signed in, for pages, layouts and server actions. Personal data must
// only ever be read or changed through these helpers:
//
//   const user = await requireUser("/diary");
//   prisma.watchLog.findMany({ where: { userId: user.id } });
//
// Reading it for pages happens in src/lib/personal/queries.ts.
//
// - The user ID always comes from the session, never from the browser (a form
//   field, the address or a cookie of our own).
// - Every query for personal data filters by that ID, including updates and
//   deletes (updateMany/deleteMany with { id, userId }), so someone else's
//   data is never found. Show "not found" rather than "forbidden", which
//   would reveal that it exists.

import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { loadForPage, type Loaded } from "@/lib/catalog/load";
import { auth } from "./auth";
import { signInPath } from "./rules";

// Only what pages need. In particular no email address, which other people
// must never see; settings pages can ask for it separately.
export type CurrentUser = {
  id: string;
  username: string | null; // lowercase, e.g. "pranav_j"
  displayUsername: string | null; // as typed, e.g. "Pranav_J"
  displayName: string;
};

// Checks the session cookie against the database: an expired, revoked or
// forged cookie counts as signed out. Runs at most once per request, however
// many components ask. Throws if the database can't be reached.
//
// Only reads the session, never extends it: pages can't change cookies, so
// extending it here would leave the cookie running out while the database
// says the session continues. The account menu renews sessions through
// /api/auth/get-session instead (see useSessionRenewal).
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth.api.getSession({ headers: await headers(), query: { disableRefresh: true } });
  if (!session) return null;
  // Better Auth calls the display name "name" (stored in User.displayName).
  const { id, username, displayUsername, name } = session.user;
  return { id, username: username ?? null, displayUsername: displayUsername ?? null, displayName: name };
});

// For pages that are only for signed-in people. Anyone else is sent to the
// sign-in page, and back to `returnTo` afterwards.
export async function requireUser(returnTo: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) {
    // Signing out removes the cookie. If there still is one, its session has
    // expired, was ended from another device, or was never real.
    const ended = /(^|[\s;.-])session_token=[^;\s]/.test((await headers()).get("cookie") ?? "");
    redirect(signInPath(returnTo, { ended }));
  }
  return user;
}

// For public pages that only show something extra to signed-in people (like
// the navbar): if the database can't be reached, the page still works and
// can say so, instead of failing completely.
export function loadCurrentUser(where: string): Promise<Loaded<CurrentUser | null>> {
  return loadForPage(getCurrentUser, { where, doing: "checking who is signed in" });
}
