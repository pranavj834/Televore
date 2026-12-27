"use client";

import { useRouter } from "next/navigation";
import RetryButton from "@/components/RetryButton";
import type { Problem } from "@/lib/serverErrors";

// What failed to load, as it appears in the messages.
const SUBJECTS = {
  shows: { reach: "the show list", load: "the shows" },
  show: { reach: "this show", load: "this show" },
  season: { reach: "this season", load: "this season" },
  episode: { reach: "this episode", load: "this episode" },
  diary: { reach: "your diary", load: "your diary" },
  watchlist: { reach: "your watchlist", load: "your watchlist" },
  library: { reach: "your library", load: "your library" },
  profile: { reach: "your profile", load: "your profile" },
  settings: { reach: "your settings", load: "your settings" },
  registration: { reach: "your registration", load: "your registration" },
  corner: { reach: "your corner", load: "your corner" },
};
export type Subject = keyof typeof SUBJECTS;

function messageFor(problem: Problem, subject: Subject) {
  const { reach, load } = SUBJECTS[subject];
  switch (problem) {
    case "unavailable":
      return {
        title: `We can’t reach ${reach} right now`,
        advice: "The database isn’t responding. This is usually temporary, so please try again in a moment.",
      };
    case "timeout":
      return {
        title: "This is taking too long",
        advice: "The database is responding slowly. Please try again in a moment.",
      };
    default:
      return {
        title: `We couldn’t load ${load}`,
        advice: "Something unexpected went wrong. If trying again doesn’t help, the code below will help find the cause.",
      };
  }
}

// Shown in place of content that failed to load. The rest of the page,
// including anything typed into the search field, stays as it is.
export default function LoadError({
  problem,
  reference,
  subject = "shows",
}: {
  problem: Problem;
  reference: string;
  subject?: Subject;
}) {
  const router = useRouter();
  const { title, advice } = messageFor(problem, subject);

  return (
    <div className="mt-6 rounded-2xl border border-pop/30 bg-pop-soft/60 p-6">
      {/* Read aloud by screen readers. The code changes with each attempt, so a
          failed retry is announced too. */}
      <div role="alert">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-1 text-ink">{advice}</p>
        <p className="mt-2 text-sm text-ink-soft">
          Error code: <span className="font-mono">{reference}</span>
        </p>
      </div>
      <div className="mt-4">
        <RetryButton onRetry={() => router.refresh()} />
      </div>
    </div>
  );
}
