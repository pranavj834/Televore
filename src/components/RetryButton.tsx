"use client";

import { useEffect, useRef, useTransition } from "react";

// Runs `onRetry`, and ignores further clicks until it has finished.
export default function RetryButton({ onRetry }: { onRetry: () => void }) {
  const [isRetrying, startTransition] = useTransition();
  // Set at once, as isRetrying only changes when the button is next drawn. That
  // would let a fast double click through.
  const isBusy = useRef(false);

  useEffect(() => {
    if (!isRetrying) isBusy.current = false;
  }, [isRetrying]);

  return (
    <button
      type="button"
      // Not `disabled`, which would make keyboard users lose their place.
      aria-disabled={isRetrying}
      onClick={() => {
        if (isBusy.current) return;
        isBusy.current = true;
        startTransition(() => onRetry());
      }}
      className="btn main"
    >
      {isRetrying ? "Trying again…" : "Try again"}
    </button>
  );
}
