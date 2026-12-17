"use client";

import { useRouter } from "next/navigation";
import RetryButton from "@/components/RetryButton";
import type { Problem } from "@/lib/serverErrors";

const MESSAGES: Record<Problem, { title: string; advice: string }> = {
  unavailable: {
    title: "We can’t reach the show list right now",
    advice: "The database isn’t responding. This is usually temporary, so please try again in a moment.",
  },
  timeout: {
    title: "This is taking too long",
    advice: "The database is responding slowly. Please try again in a moment.",
  },
  unexpected: {
    title: "We couldn’t load the shows",
    advice: "Something unexpected went wrong. If trying again doesn’t help, the code below will help find the cause.",
  },
};

// Shown in place of content that failed to load. The rest of the page,
// including anything typed into the search field, stays as it is.
export default function LoadError({
  problem,
  reference,
}: {
  problem: Problem;
  reference: string;
}) {
  const router = useRouter();
  const { title, advice } = MESSAGES[problem];

  return (
    <div className="mt-6 rounded-lg border border-red-200 bg-red-50 p-6">
      {/* Read aloud by screen readers. The code changes with each attempt, so a
          failed retry is announced too. */}
      <div role="alert">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-1 text-gray-700">{advice}</p>
        <p className="mt-2 text-sm text-gray-600">
          Error code: <span className="font-mono">{reference}</span>
        </p>
      </div>
      <div className="mt-4">
        <RetryButton onRetry={() => router.refresh()} />
      </div>
    </div>
  );
}
