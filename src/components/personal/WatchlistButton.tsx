"use client";

import Link from "next/link";
import { useOptimistic, useRef, useState, useTransition } from "react";
import { signInPath } from "@/lib/auth/rules";
import { setWatchlistedAction, setWatchlistedInListAction } from "@/lib/personal/actions";
import BookmarkIcon from "./BookmarkIcon";
import { save } from "./save";

// Adds a show to the Watchlist, or removes it. `compact` is just the bookmark,
// for lists. Changes at once, and back if it couldn't be saved.
export default function WatchlistButton({ showId, title, saved, compact = false }: {
  showId: number;
  title: string;
  saved: boolean;
  compact?: boolean;
}) {
  const [shown, setShown] = useOptimistic(saved);
  const [, start] = useTransition();
  const saving = useRef(false); // set at once, so a double click can't save twice
  const removed = useRef<string | null>(null); // when what was just removed had been added, to restore it
  const [problem, setProblem] = useState<{ message: string; signIn?: string } | null>(null);

  const toggle = () => {
    if (saving.current) return;
    saving.current = true;
    setProblem(null);
    start(async () => {
      setShown(!shown);
      const change = compact ? setWatchlistedInListAction : setWatchlistedAction;
      const answer = await save(() => change({ showId, saved: !shown, addedAt: removed.current }));
      saving.current = false;
      if (answer.ok) removed.current = answer.addedAt;
      const here = window.location.pathname + window.location.search;
      start(() => setProblem(answer.ok ? null : { message: answer.message, signIn: answer.signedOut ? signInPath(here) : undefined }));
    });
  };

  return (
    <>
      {compact ? (
        <button
          type="button"
          data-watchlist
          aria-pressed={shown}
          aria-label={`${title} on your Watchlist`}
          title={shown ? "Remove from Watchlist" : "Add to Watchlist"}
          onClick={toggle}
          className="mr-2 grid size-11 shrink-0 place-items-center rounded-full text-ink-soft transition-colors hover:text-pop aria-pressed:text-pop"
        >
          <BookmarkIcon filled={shown} />
        </button>
      ) : (
        <button
          type="button"
          data-watchlist
          data-saved={shown}
          onClick={toggle}
          className="flex w-full items-center justify-center gap-2 rounded-full border-2 border-ink px-5 py-2.5 font-semibold text-ink transition-colors hover:bg-paper-deep data-[saved=true]:border-pop data-[saved=true]:text-pop"
        >
          <BookmarkIcon filled={shown} />
          {shown ? "On your Watchlist" : "Add to Watchlist"}
        </button>
      )}
      {problem && (
        <p role="alert" className={compact ? "basis-full px-4 pb-3 text-sm text-pop" : "text-pop"}>
          {problem.message}
          {problem.signIn && <>{" "}<Link href={problem.signIn} className="font-semibold underline underline-offset-2">Sign in</Link></>}
        </p>
      )}
    </>
  );
}
