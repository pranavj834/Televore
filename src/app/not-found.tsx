import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found | Afterwatch" };

export default function NotFound() {
  return (
    <div>
      <h1 className="text-3xl font-bold">Page not found</h1>
      <p className="mt-3 text-gray-600">
        This page doesn’t exist. The address may be misspelled, or the page may
        have moved.
      </p>
      <p className="mt-6 flex gap-4">
        <Link href="/shows" className="text-blue-600 underline">
          Browse shows
        </Link>
        <Link href="/" className="text-blue-600 underline">
          Go to the home page
        </Link>
      </p>
    </div>
  );
}
