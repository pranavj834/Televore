import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found | Afterwatch" };

export default function NotFound() {
  return (
    <div>
      <h1 className="font-display text-4xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-3 text-ink-soft">
        This page doesn’t exist. The address may be misspelled, or the page may
        have moved.
      </p>
      <p className="mt-6 flex gap-4">
        <Link href="/shows" className="text-pop underline underline-offset-2">
          Browse shows
        </Link>
        <Link href="/" className="text-pop underline underline-offset-2">
          Go to the home page
        </Link>
      </p>
    </div>
  );
}
