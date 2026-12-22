"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// Keeps a session in use from running out. Sessions last 30 days, and Better
// Auth extends one (and its cookie) when it's checked through /api/auth at
// least a day after it was last extended. Pages read the session too, but they
// can't change cookies, so the account menu asks /api/auth/get-session: when a
// page is opened, and at most once an hour per tab.
//
// If the session has ended meanwhile (signed out on another device, or the
// password was reset), the page is refreshed so that it shows the signed-out
// state.

const CHECKED_AT = "afterwatch:session-checked-at";
const HOUR = 60 * 60 * 1000;

export function useSessionRenewal() {
  const router = useRouter();
  useEffect(() => {
    try {
      if (Date.now() - Number(sessionStorage.getItem(CHECKED_AT)) < HOUR) return;
      sessionStorage.setItem(CHECKED_AT, String(Date.now()));
    } catch {
      // Storage can be turned off; then it's checked on every page load.
    }
    fetch("/api/auth/get-session", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : undefined))
      .then((session) => {
        if (session === null) router.refresh();
      })
      .catch(() => {
        // Offline or the database is down: try again on the next page load.
      });
  }, [router]);
}
