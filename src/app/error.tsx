"use client"; // Next.js requires this for error pages.

import Link from "next/link";
import RetryButton from "@/components/RetryButton";

// Shown in place of a page that fails unexpectedly. The navbar stays visible.
// Details are only in the server's log, since they may be private; the code
// shown here is the "digest" in that log.
export default function ErrorPage({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const digest = (error as { digest?: string } | null)?.digest;

  return (
    <div>
      <div role="alert">
        <h1 className="text-3xl font-bold">Something went wrong</h1>
        <p className="mt-3 text-gray-600">
          We couldn’t load this page. This is usually temporary, so please try
          again in a moment.
        </p>
        {digest && (
          <p className="mt-2 text-sm text-gray-600">
            Error code: <span className="font-mono">{digest}</span>
          </p>
        )}
      </div>
      <div className="mt-6 flex items-center gap-4">
        <RetryButton onRetry={retry} />
        <Link href="/" className="text-blue-600 underline">
          Go to the home page
        </Link>
      </div>
    </div>
  );
}
