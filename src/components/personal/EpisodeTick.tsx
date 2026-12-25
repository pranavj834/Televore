"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";
import type { EpisodeItem } from "@/lib/catalog/episodeItems";
import { markWatchedAction, unmarkWatchedAction } from "@/lib/personal/actions";
import CheckIcon from "./CheckIcon";
import { save } from "./save";

// The tick beside an episode in a list. Changes at once; `onProblem` gets a
// message if it couldn't be saved, or null.
export default function EpisodeTick({
  showId,
  episode,
  watched,
  onProblem,
}: {
  showId: number;
  episode: EpisodeItem;
  watched: boolean;
  onProblem: (message: string | null) => void;
}) {
  const [shown, setShown] = useOptimistic(watched);
  const [, start] = useTransition();
  const saving = useRef(false); // set at once, so a double click can't save twice
  const [touched, setTouched] = useState(false); // animates the tick only after a click
  const { id: rowId, seasonNumber, episodeNumber } = episode;

  const toggle = () => {
    if (saving.current) return;
    saving.current = true;
    setTouched(true);
    onProblem(null);
    start(async () => {
      setShown(!shown);
      const item = { showId, seasonNumber, episodeNumber, rowId };
      if (shown) {
        const answer = await save(() => unmarkWatchedAction(item));
        saving.current = false;
        start(() => onProblem(!answer.ok ? answer.message : answer.kept > 0 ? "Still watched: you logged it." : null));
      } else {
        const answer = await save(() => markWatchedAction(item));
        saving.current = false;
        start(() => onProblem(answer.ok ? null : answer.message));
      }
    });
  };

  return (
    <button
      type="button"
      aria-pressed={shown}
      aria-label={`Watched episode ${episodeNumber}, ${episode.title}`}
      onClick={toggle}
      className="group/tick grid size-9 shrink-0 place-items-center rounded-full"
    >
      <span className="grid size-6 place-items-center rounded-full border-2 border-ink-soft/50 text-transparent transition-colors group-hover/tick:border-pop group-aria-pressed/tick:border-pop group-aria-pressed/tick:bg-pop group-aria-pressed/tick:text-paper">
        {shown && <CheckIcon className={touched ? "tick-in size-4" : "size-4"} />}
      </span>
    </button>
  );
}
