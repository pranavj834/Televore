"use client"; // Next.js requires this for error pages.

import Link from "@/components/shell/Link";
import BrandPanel from "@/components/BrandPanel";
import RetryButton from "@/components/RetryButton";

// Shown in place of a page that fails unexpectedly. The frame around it stays.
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
    <BrandPanel title="Something went wrong">
      <div role="alert">
        <p className="text-lg">We couldn’t load this page. This is usually temporary, so please try again in a moment.</p>
        {digest && <p className="hint">Error code: <code>{digest}</code></p>}
      </div>
      <div className="acts mt-7">
        <RetryButton onRetry={retry} />
        <Link href="/" className="btn">Go to the home page</Link>
      </div>
    </BrandPanel>
  );
}
