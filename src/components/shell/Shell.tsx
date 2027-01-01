"use client";

import Link from "@/components/shell/Link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import AccountMenu from "@/components/auth/AccountMenu";
import { TelevoreSymbol, TelevoreWordmark } from "@/components/brand/TelevoreLogo";
import PageTransition from "@/components/motion/PageTransition";
import { rehearse } from "@/components/motion/rehearse";
import { onStatus, setUp, statusNow, statusOnServer } from "@/components/motion/transition";
import { AUTH_PAGES, signInPath, withReturn } from "@/lib/auth/rules";
import type { CurrentUser } from "@/lib/auth/session";
import Icon, { type IconName } from "./Icon";
import { LogButton, Logger } from "./Logger";
import TimeZone from "./TimeZone";
import SearchBox from "./SearchBox";
import { Toaster } from "./Toaster";
import { wordsFor } from "@/components/motion/words";
import { usePointer } from "./usePointer";
import { usePrefetch } from "./usePrefetch";

const links: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/shows", label: "Shows", icon: "shows" },
  { href: "/watchlist", label: "Watchlist", icon: "mark" },
  { href: "/diary", label: "Diary", icon: "diary" },
  { href: "/library", label: "Library", icon: "library" },
];

// Who is signed in, worked out by the layout on the server. "unknown" when
// the database couldn't be asked.
export type ShellAccount =
  | { status: "signed-in"; user: CurrentUser }
  | { status: "visitor" }
  | { status: "unknown" };

// Which of the page colors to use (see shell.css). A show's seasons and episodes
// have the show's, and everything else has those of Home.
const pageOf = (pathname: string) =>
  pathname.startsWith("/shows/") ? "show" : (links.find(({ href }) => href !== "/" && href === pathname)?.href.slice(1) ?? "home");

// The frame around every page. It stays in place while the pages change, and has the
// canvas for the transition between them: see motion/transition.ts.
export default function Shell({ account, children }: { account: ShellAccount; children: ReactNode }) {
  const pathname = usePathname();
  const follow = usePointer();
  const prefetch = usePrefetch();
  const canvas = useRef<HTMLCanvasElement>(null);
  const page = useRef<HTMLElement>(null);
  useEffect(() => setUp(canvas.current!, page.current!), []);
  const { going, wait } = useSyncExternalStore(onStatus, statusNow, statusOnServer);
  // "Shows" stays highlighted on a show's own pages too.
  const isAt = (href: string, at: string) => (href === "/" ? at === "/" : at === href || at.startsWith(`${href}/`));
  const user = account.status === "signed-in" ? account.user : null;
  const isSignedIn = user !== null;
  useEffect(() => rehearse(isSignedIn ? [...links.map(({ href }) => href), "/profile"] : ["/", "/shows", "/sign-in"]), [isSignedIn]);

  return (
    <div className="app" data-page={pageOf(pathname)} onPointerMove={follow} {...prefetch}>
      <Toaster>
        <Logger owner={user?.id ?? null}>
          <div className="ground" aria-hidden="true">
            <svg viewBox="0 0 1440 900" preserveAspectRatio="none">
              <path d="M1440 0H760C980 170 700 330 860 520S700 820 420 900H1440Z" />
            </svg>
          </div>
          <header className="top-bar">
            <Link href="/" aria-label="Televore, home" className="logo">
              <TelevoreSymbol className="star" />
              <TelevoreWordmark className="word" />
            </Link>
            {/* Next.js asks for this around anything that reads the ?query. */}
            <Suspense fallback={<div className="find" />}>
              <SearchBox />
            </Suspense>
            {user && <LogButton />}
            {user && <AccountMenu user={user} />}
            {account.status === "visitor" && (
              <Suspense fallback={<VisitorLinks pathname={pathname} returnTo={pathname} />}>
                <ReturningVisitorLinks pathname={pathname} />
              </Suspense>
            )}
            {account.status === "unknown" && <span className="dim">Account unavailable</span>}
          </header>
          <nav aria-label="Main" className="side">
            <ul>
              {links.map(({ href, label, icon }) => (
                <li key={href}>
                  <Link href={href} aria-current={isAt(href, pathname) ? "page" : undefined} data-lit={isAt(href, going?.split("?")[0] ?? pathname) || undefined}>
                    <Icon name={icon} />
                    <span>{label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <main ref={page} className="page">{children}</main>
          <canvas ref={canvas} className="melt" aria-hidden="true" hidden />
          <p role="status" className="on-its-way">{going !== null && wait > 0 && (
            <>
              {wordsFor(going)}
              {wait === 2 && <small>This is taking longer than usual.</small>}
            </>
          )}</p>
          <Suspense fallback={null}>
            <TimeZone />
            <PageTransition />
          </Suspense>
        </Logger>
      </Toaster>
    </div>
  );
}

// After signing in, come back to this page as it is now; from the pages for
// getting signed in, to wherever those were going to lead.
function ReturningVisitorLinks({ pathname }: { pathname: string }) {
  const query = useSearchParams();
  const search = query.toString();
  const returnTo = AUTH_PAGES.includes(pathname) ? query.get("next") : search ? `${pathname}?${search}` : pathname;
  return <VisitorLinks pathname={pathname} returnTo={returnTo} />;
}

function VisitorLinks({ pathname, returnTo }: { pathname: string; returnTo: string | null }) {
  return (
    <>
      <Link href={signInPath(returnTo)} aria-current={pathname === "/sign-in" ? "page" : undefined} className="btn">
        Sign in
      </Link>
      <Link href={withReturn("/sign-up", returnTo)} aria-current={pathname === "/sign-up" ? "page" : undefined} className="btn main">
        Sign up
      </Link>
    </>
  );
}
