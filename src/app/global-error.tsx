"use client"; // Next.js requires this for error pages.

import "./globals.css";
import { fontClasses } from "./fonts";
import BrandPanel from "@/components/BrandPanel";
import RetryButton from "@/components/RetryButton";

// The last resort, for errors in the layout or the frame. It replaces the whole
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
    <html lang="en" className={fontClasses}>
      <body className="min-h-screen font-sans text-ink antialiased">
        <title>Something went wrong | Televore</title>
        <main className="app grid content-center p-4">
          <BrandPanel title="Televore couldn’t start">
            <div role="alert">
              <p className="text-lg">Something went wrong while loading the site. Please try again, or reload the page.</p>
              {digest && <p className="hint">Error code: <code>{digest}</code></p>}
            </div>
            <div className="acts mt-7">
              <RetryButton onRetry={retry} />
              {/* A normal link, which reloads everything from the start. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/" className="btn">Reload the home page</a>
            </div>
          </BrandPanel>
        </main>
      </body>
    </html>
  );
}
