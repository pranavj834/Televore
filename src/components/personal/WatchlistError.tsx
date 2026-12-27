"use client";

import { useRouter } from "next/navigation";
import RetryButton from "@/components/RetryButton";

// Above the list of shows, when there's no telling which are on the Watchlist.
export default function WatchlistError({ reference }: { reference: string }) {
  const router = useRouter();
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl border border-pop/30 bg-pop-soft/60 px-5 py-4">
      <p role="alert">
        We couldn’t load your Watchlist.{" "}
        <span className="text-sm text-ink-soft">
          Error code: <span className="font-mono">{reference}</span>
        </span>
      </p>
      <RetryButton onRetry={() => router.refresh()} />
    </div>
  );
}
