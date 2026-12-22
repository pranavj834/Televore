import Link from "next/link";
import type { ReactNode } from "react";

// The frame of the Diary, Library and Profile pages.
export default function PersonalPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div>
      <h1 className="font-display text-4xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-3 text-ink-soft">{intro}</p>
      {children}
    </div>
  );
}

export function NothingYet({ children }: { children: ReactNode }) {
  return (
    <div className="mt-8 rounded-3xl border-2 border-dashed border-line p-6">
      <p className="text-ink-soft">{children}</p>
      <Link
        href="/shows"
        className="mt-5 inline-block rounded-full bg-ink px-5 py-2.5 font-semibold text-paper hover:bg-pop"
      >
        Browse shows
      </Link>
    </div>
  );
}
