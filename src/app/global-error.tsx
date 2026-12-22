"use client"; // Next.js requires this for error pages.

import "./globals.css";
import RetryButton from "@/components/RetryButton";

// The last resort, for errors in the layout or navbar. It replaces the whole
// document, so it needs its own <html> and <body>.
export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const digest = (error as { digest?: string } | null)?.digest;

  return (
    <html lang="en">
      <body className="min-h-screen bg-paper font-sans text-ink antialiased">
        <title>Something went wrong | Afterwatch</title>
        <main className="mx-auto max-w-5xl px-6 py-10">
          <div role="alert">
            <h1 className="font-display text-4xl font-semibold tracking-tight">Afterwatch couldn’t start</h1>
            <p className="mt-3 text-ink-soft">
              Something went wrong while loading the site. Please try again, or
              reload the page.
            </p>
            {digest && (
              <p className="mt-2 text-sm text-ink-soft">
                Error code: <span className="font-mono">{digest}</span>
              </p>
            )}
          </div>
          <div className="mt-6 flex items-center gap-4">
            <RetryButton onRetry={retry} />
            {/* A normal link, which reloads everything from the start. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" className="text-pop underline underline-offset-2">
              Reload the home page
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
