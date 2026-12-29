"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import AccountMenu from "@/components/auth/AccountMenu";
import BrandLogo from "@/components/brand/BrandLogo";
import { AUTH_PAGES, signInPath, withReturn } from "@/lib/auth/rules";
import type { CurrentUser } from "@/lib/auth/session";

const links = [
  { href: "/", label: "Home" },
  { href: "/shows", label: "Shows" },
  { href: "/watchlist", label: "Watchlist" },
  { href: "/diary", label: "Diary" },
  { href: "/library", label: "Library" },
  { href: "/profile", label: "Profile" },
];

// Who is signed in, worked out by the layout on the server. "unknown" when
// the database couldn't be asked.
export type NavbarAccount =
  | { status: "signed-in"; user: CurrentUser }
  | { status: "visitor" }
  | { status: "unknown" };

export default function Navbar({ account }: { account: NavbarAccount }) {
  const pathname = usePathname();
  // "Shows" stays highlighted on a show's own pages too.
  const isCurrent = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <nav aria-label="Main" className="border-b border-line/70 bg-paper/75 px-6 py-3 backdrop-blur-md">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2">
        <Link href="/" className="inline-flex items-center py-1 text-2xl text-ink" aria-label="Televore home">
          <BrandLogo variant="tile" />
        </Link>
        <ul className="order-last flex w-full flex-wrap justify-between gap-x-1.5 gap-y-1 min-[27rem]:justify-start min-[27rem]:gap-x-5 md:order-none md:w-auto md:flex-1 md:gap-x-6">
          {links.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                aria-current={isCurrent(link.href) ? "page" : undefined}
                className={`text-[0.8125rem] font-medium underline-offset-8 min-[27rem]:text-sm transition-colors ${
                  isCurrent(link.href)
                    ? "text-pop underline decoration-2"
                    : "text-ink-soft hover:text-ink"
                }`}
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
        <div className="ml-auto flex items-center gap-2 md:ml-0">
          {account.status === "signed-in" && <AccountMenu user={account.user} />}
          {account.status === "visitor" && (
            // Next.js asks for this around anything that reads the ?query.
            <Suspense fallback={<VisitorLinks pathname={pathname} returnTo={pathname} />}>
              <ReturningVisitorLinks pathname={pathname} />
            </Suspense>
          )}
          {account.status === "unknown" && (
            <span className="text-sm text-ink-soft">Account unavailable</span>
          )}
        </div>
      </div>
    </nav>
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
      <Link
        href={signInPath(returnTo)}
        aria-current={pathname === "/sign-in" ? "page" : undefined}
        className="rounded-full px-3 py-1.5 text-sm font-semibold text-ink hover:bg-paper-deep"
      >
        Sign in
      </Link>
      <Link
        href={withReturn("/sign-up", returnTo)}
        aria-current={pathname === "/sign-up" ? "page" : undefined}
        className="rounded-full bg-ink px-4 py-1.5 text-sm font-semibold text-paper hover:bg-pop"
      >
        Sign up
      </Link>
    </>
  );
}
