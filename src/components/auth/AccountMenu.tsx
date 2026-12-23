"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { describeAuthFailure, initialsFor } from "@/lib/auth/authErrors";
import { authRequest } from "@/lib/auth/client";
import { announceSessionChange } from "@/lib/auth/sessionSync";
import type { CurrentUser } from "@/lib/auth/session";
import { useSessionRenewal } from "./useSessionRenewal";

// The signed-in person's avatar and name, opening a small panel with links to
// their profile and settings, and "Sign out". Opens with a click, Enter or Space; closes with
// Escape (returning to the button), a click elsewhere, or tabbing away.
export default function AccountMenu({ user }: { user: CurrentUser }) {
  const router = useRouter();
  const pathname = usePathname();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useSessionRenewal(user);

  // Signed-in people never see the sign-in page. Ending up there means that
  // the session has ended, but the navbar stays as it was when only the page
  // changes, so ask for it again.
  useEffect(() => {
    if (pathname === "/sign-in") router.refresh();
  }, [pathname, router]);

  // Closes when another page is opened.
  const [shownFor, setShownFor] = useState(pathname);
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const clickElsewhere = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", clickElsewhere);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", clickElsewhere);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setProblem(null);
    const result = await authRequest("/sign-out");
    if (!result.ok) {
      setSigningOut(false);
      setProblem(`We couldn’t sign you out. ${describeAuthFailure(result).message}`);
      return;
    }
    announceSessionChange();
    // Shows this page again, signed out (private pages send people to sign in).
    startRefresh(() => router.refresh());
  }

  const name = user.displayName;
  const handle = user.displayUsername ?? user.username;
  const busy = signingOut || refreshing;

  return (
    <div
      ref={box}
      className="relative"
      onBlur={(event) => {
        if (open && !box.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-full py-1 pr-2 pl-1 text-sm font-medium text-ink hover:bg-paper-deep"
      >
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-full bg-plum text-xs font-semibold tracking-wide text-paper"
        >
          {initialsFor(name)}
        </span>
        <span className="sr-only">Account: </span>
        <span className="max-w-36 truncate max-md:sr-only">{name}</span>
        <svg aria-hidden="true" viewBox="0 0 16 16" className={`size-3.5 text-ink-soft transition-transform ${open ? "rotate-180" : ""}`}>
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      <div
        id={panelId}
        hidden={!open}
        className="absolute right-0 z-40 mt-2 w-64 max-w-[calc(100vw-3rem)] rounded-2xl border border-line bg-paper p-2 shadow-lg shadow-ink/10"
      >
        <div className="px-3 pt-2 pb-3">
          <p className="truncate font-semibold text-ink">{name}</p>
          {handle && <p className="truncate text-sm text-ink-soft">@{handle}</p>}
        </div>
        <ul className="border-t border-line pt-2">
          <li>
            <Link href="/profile" className="block rounded-lg px-3 py-2 text-sm text-ink hover:bg-paper-deep">
              Your profile
            </Link>
          </li>
          <li>
            <Link href="/settings" className="block rounded-lg px-3 py-2 text-sm text-ink hover:bg-paper-deep">
              Settings
            </Link>
          </li>
          <li>
            <button
              type="button"
              onClick={signOut}
              aria-disabled={busy}
              className="block w-full rounded-lg px-3 py-2 text-left text-sm text-ink hover:bg-paper-deep aria-disabled:cursor-wait aria-disabled:text-ink-soft"
            >
              {busy ? "Signing out…" : "Sign out"}
            </button>
          </li>
        </ul>
        {problem && (
          <p role="alert" className="mx-1 mt-2 rounded-lg bg-pop-soft/60 px-3 py-2 text-sm text-ink">
            {problem}
          </p>
        )}
      </div>
    </div>
  );
}
