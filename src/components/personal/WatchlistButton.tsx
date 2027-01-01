"use client";

import { useOptimistic, useRef } from "react";
import Icon from "@/components/shell/Icon";
import { setWatchlistedAction, setWatchlistedInListAction } from "@/lib/personal/actions";
import type { WasSaved } from "@/lib/personal/changes";
import { useChange } from "./useChange";

// Saves a show to the Watchlist, or removes it. `compact` is just the bookmark,
// on a poster; `inList` is for the list of shows. Changes at once, and back if it
// couldn't be saved.
export default function WatchlistButton({ showId, title, saved, compact = false, inList = compact }: {
  showId: number;
  title: string;
  saved: boolean;
  compact?: boolean;
  inList?: boolean;
}) {
  const change = useChange();
  const [shown, setShown] = useOptimistic(saved);
  const removed = useRef<WasSaved | null>(null); // the entry that was just removed, to restore it

  const toggle = () =>
    change(showId, () => (inList ? setWatchlistedInListAction : setWatchlistedAction)({ showId, saved: !shown, addedAt: removed.current?.addedAt, position: removed.current?.position }), {
      now: () => setShown(!shown),
      done: (answer) => void (removed.current = answer),
    });

  return (
    <button
      type="button"
      data-watchlist
      aria-pressed={shown}
      aria-label={`${title} on your Watchlist`}
      title={shown ? "Remove from Watchlist" : "Add to Watchlist"}
      onClick={toggle}
      className={compact ? "save chip" : "btn"}
    >
      <Icon name="mark" filled={shown} />
      {!compact && (shown ? "Saved" : "Save")}
    </button>
  );
}
