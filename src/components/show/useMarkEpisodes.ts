"use client";

import { sparks } from "@/components/personal/sparks";
import { useChange, useUndoMarks } from "@/components/personal/useChange";
import { useToast } from "@/components/shell/Toaster";
import type { EpisodeItem } from "@/lib/catalog/episodeItems";
import { markWatchedAction, markWatchedUpToAction, unmarkWatchedAction } from "@/lib/personal/actions";
import type { Marking } from "./EpisodeTiles";

type Marked = Pick<EpisodeItem, "id" | "key" | "seasonNumber" | "episodeNumber" | "code">;

// Marks single episodes of a show as watched, and takes it back. `mark` shows it in
// the page at once.
export function useMarkEpisodes(showId: number, mark: (marking: Marking) => void) {
  const toast = useToast();
  const change = useChange();
  const undo = useUndoMarks();
  const itemOf = ({ id: rowId, seasonNumber, episodeNumber }: Marked) => ({ showId, seasonNumber, episodeNumber, rowId });

  return {
    itemOf,
    watch(episode: Marked, button: HTMLElement) {
      sparks(button);
      change(episode.key, () => markWatchedAction(itemOf(episode)), {
        now: () => mark({ keys: [episode.key], watched: true }),
        done: ({ added }) => toast({ text: `Episode ${episode.episodeNumber} marked as watched.`, action: undo(added) }),
      });
    },
    unwatch(episode: Marked) {
      change(episode.key, () => unmarkWatchedAction(itemOf(episode)), {
        now: () => mark({ keys: [episode.key], watched: false }),
        done: ({ kept }) => toast({ text: kept > 0 ? "Still watched: you logged it." : `Episode ${episode.episodeNumber} marked as not watched.` }),
      });
    },
    // `episodes` are those of its season, or some of them.
    watchUpTo(episode: EpisodeItem, episodes: EpisodeItem[], button: HTMLElement) {
      sparks(button);
      change(episode.key, () => markWatchedUpToAction(itemOf(episode)), {
        now: () => mark({ keys: episodes.slice(0, episodes.indexOf(episode) + 1).filter((other) => other.isOut || other === episode).map(({ key }) => key), watched: true }),
        done: ({ added }) => toast({ text: `Everything up to ${episode.code} marked as watched.`, action: undo(added) }),
      });
    },
  };
}
