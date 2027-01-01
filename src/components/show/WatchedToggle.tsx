"use client";

import { useOptimistic } from "react";
import Icon from "@/components/shell/Icon";
import type { EpisodeItem } from "@/lib/catalog/episodeItems";
import { useMarkEpisodes } from "./useMarkEpisodes";

// Marks the episode a page is about as watched, or unmarks it.
export default function WatchedToggle({ showId, episode, watched }: {
  showId: number;
  episode: Pick<EpisodeItem, "id" | "key" | "seasonNumber" | "episodeNumber" | "code">;
  watched: boolean;
}) {
  const [shown, mark] = useOptimistic(watched, (_, marking: { watched: boolean }) => marking.watched);
  const { watch, unwatch } = useMarkEpisodes(showId, mark);
  return (
    <button type="button" data-watched={shown} aria-pressed={shown} onClick={(event) => (shown ? unwatch(episode) : watch(episode, event.currentTarget))} className={shown ? "btn" : "btn main"}>
      <Icon name="check" />
      {shown ? "Watched" : "Mark as watched"}
    </button>
  );
}
