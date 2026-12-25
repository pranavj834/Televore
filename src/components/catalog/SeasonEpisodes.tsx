"use client";

import { useEffect, useState } from "react";
import EpisodeList, { type Marks } from "@/components/episodes/EpisodeList";
import type { EpisodeItem } from "@/lib/catalog/episodeItems";

// The episodes of a season in the season list, asked for once it's opened.
// They stay loaded when it's closed.
export default function SeasonEpisodes({ seasonId, isOpen, marks }: { seasonId: number; isOpen: boolean; marks?: Marks }) {
  const [episodes, setEpisodes] = useState<EpisodeItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const wanted = isOpen && episodes === null && !failed;

  useEffect(() => {
    if (!wanted) return;
    const stop = new AbortController();
    fetch(`/api/seasons/${seasonId}`, { signal: stop.signal })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then(setEpisodes)
      .catch(() => !stop.signal.aborted && setFailed(true));
    return () => stop.abort();
  }, [wanted, seasonId]);

  if (episodes) return <EpisodeList episodes={episodes} marks={marks} />;
  return (
    <p role="status" className="px-3 py-2 text-ink-soft italic">
      {failed ? (
        <>
          The episodes couldn’t be loaded.{" "}
          <button type="button" onClick={() => setFailed(false)} className="font-semibold text-pop not-italic underline underline-offset-2">
            Try again
          </button>
        </>
      ) : (
        isOpen && "Loading episodes…"
      )}
    </p>
  );
}
