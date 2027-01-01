"use client";

import Link from "@/components/shell/Link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { playOpening } from "@/components/motion/opening/play";
import { describeAuthFailure, initialsFor } from "@/lib/auth/authErrors";
import { authRequest } from "@/lib/auth/client";
import { announceSessionChange } from "@/lib/auth/sessionSync";
import type { CurrentUser } from "@/lib/auth/session";
import { useSessionRenewal } from "./useSessionRenewal";

// The signed-in person's initials, opening a small panel with links to
// their profile and settings, and "Sign out". Opens with a click, Enter or Space; closes with
// Escape (returning to the button), a click elsewhere, or tabbing away.
export default function AccountMenu({ user }: { user: CurrentUser }) {
  const router = useRouter();
  const pathname = usePathname();
  const panelId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [refreshing, startRefresh] = useTransition();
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
  }, [open, button]);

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
      className="account"
      onBlur={(event) => {
        if (open && !box.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        title={name}
        onClick={() => setOpen((v) => !v)}
        className="me"
      >
        <span aria-hidden="true">{initialsFor(name)}</span>
        <span className="sr-only">Account: {name}</span>
      </button>

      <div id={panelId} hidden={!open} className="drop">
        <div className="px-3 pt-2 pb-3">
          <p className="truncate font-bold">{name}</p>
          {handle && <p className="truncate dim">@{handle}</p>}
        </div>
        <ul>
          <li><Link href="/profile" className="item">Your profile</Link></li>
          <li><Link href="/settings" className="item">Settings</Link></li>
          <li className="play-opening">
            <button type="button" className="item" onClick={() => { setOpen(false); button.current?.focus(); void playOpening(); }}>
              Play the opening again
            </button>
          </li>
          <li>
            <button type="button" onClick={signOut} aria-disabled={busy} className="item aria-disabled:cursor-wait aria-disabled:opacity-70">
              {busy ? "Signing out…" : "Sign out"}
            </button>
          </li>
        </ul>
        {problem && <p role="alert" className="problem px-3 py-2 text-sm">{problem}</p>}
      </div>
    </div>
  );
}
