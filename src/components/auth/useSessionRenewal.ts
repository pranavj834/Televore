"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PRIVATE_PAGES, signInPath } from "@/lib/auth/rules";
import type { CurrentUser } from "@/lib/auth/session";
import { announceSessionChange, onSessionChange } from "@/lib/auth/sessionSync";

// Keeps the signed-in state of an open page right, and a session in use from
// running out.
//
// Renewing: sessions last 30 days, and Better Auth extends one (and its
// cookie) when it's checked through /api/auth at least a day after it was last
// extended. Pages read the session too, but they can't change cookies, so the
// account menu asks /api/auth/get-session: when a page is opened, and at most
// once an hour per tab.
//
// Noticing that it's over, someone else's, or that their name was changed:
// when it happens in another tab, at once; when it happened elsewhere (it expired, or the password was
// reset on another device), as soon as this tab is looked at again. The page is then
// refreshed, which also empties Next.js's memory of pages seen before: public
// pages show the signed-out state, and private ones lead to the sign-in page.

const CHECKED_AT = "afterwatch:session-checked-at";
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export function useSessionRenewal({ id, displayName, username, displayUsername }: CurrentUser) {
  const router = useRouter();
  const shown = JSON.stringify([id, displayName, displayUsername ?? username]);
  useEffect(() => {
    // Asks, unless this tab already did less than `pause` ago.
    const check = (pause: number) => {
      try {
        if (Date.now() - Number(sessionStorage.getItem(CHECKED_AT)) < pause) return;
        sessionStorage.setItem(CHECKED_AT, String(Date.now()));
      } catch {
        // Storage can be turned off; then it's checked every time.
      }
      fetch("/api/auth/get-session", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : undefined))
        .then((session) => {
          if (session === undefined) return;
          const now = session?.user;
          if (now && JSON.stringify([now.id, now.name, now.displayUsername ?? now.username ?? null]) === shown) return;
          if (session === null) {
            announceSessionChange();
            // The answer also removed the cookie, so the server can no longer
            // tell that there was a session: say so from here.
            const page = window.location.pathname;
            if (PRIVATE_PAGES.includes(page)) return router.replace(signInPath(page, { ended: true }));
          }
          router.refresh();
        })
        .catch(() => {
          // Offline or the database is down: try again next time.
        });
    };

    check(HOUR);
    const visible = () => {
      if (document.visibilityState === "visible") check(MINUTE);
    };
    // Brought back by the browser as it was left, e.g. with the back button.
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) check(0);
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pageshow", restored);
    const stopListening = onSessionChange(() => router.refresh());
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pageshow", restored);
      stopListening();
    };
  }, [router, shown]);
}
