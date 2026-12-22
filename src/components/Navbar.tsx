"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/", label: "Home" },
  { href: "/shows", label: "Shows" },
  { href: "/diary", label: "Diary" },
  { href: "/library", label: "Library" },
  { href: "/profile", label: "Profile" },
];

export default function Navbar() {
  const pathname = usePathname();
  // "Shows" stays highlighted on a show's own pages too.
  const isCurrent = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <nav className="border-b border-line/70 bg-paper/75 px-6 py-4 backdrop-blur-md">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <Link href="/" className="font-display text-2xl font-semibold italic tracking-tight text-ink">
          Afterwatch<span className="text-pop">.</span>
        </Link>
        <ul className="flex gap-5 sm:gap-6">
          {links.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                aria-current={isCurrent(link.href) ? "page" : undefined}
                className={`text-sm font-medium underline-offset-8 transition-colors ${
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
      </div>
    </nav>
  );
}
