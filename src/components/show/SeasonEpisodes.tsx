"use client";

import Link from "@/components/shell/Link";
import { useEffect, useOptimistic, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { changeWithin } from "@/components/motion/transition";
import type { EpisodeItem } from "@/lib/catalog/episodeItems";
import { plural } from "@/lib/catalog/format";
import { isComplete, progressOf } from "@/lib/personal/progress";
import EpisodeTiles, { withMarking } from "./EpisodeTiles";
import MarkMany from "./MarkMany";

const PART = 50; // episodes shown at once, of a season with many
const MANY = 60;
const storageKey = (seasonId: number) => `televore:part:${seasonId}`;

// A season's episodes, on its own page and on those of its episodes (`current` is the
// key of that one): the same tiles as on the show's page. A long
// season is divided into parts, with tabs that fill up like those of the seasons.
export default function SeasonEpisodes({ showId, title, season, episodes, marks, next, gaps, current }: {
  showId: number;
  title: string; // of the show
  season: { id: number; seasonNumber: number; name: string; href: string };
  episodes: EpisodeItem[];
  marks: string[] | null; // the keys of the watched ones, or null for visitors
  next: string | null; // the key of the episode of the show that's up next
  gaps: boolean; // the list has holes, so "all" are only those listed
  current?: string;
}) {
  const [watched, mark] = useOptimistic(new Set(marks), withMarking);
  const parts = episodes.length > MANY
    ? Array.from({ length: Math.ceil(episodes.length / PART) }, (_, i) => episodes.slice(i * PART, (i + 1) * PART))
    : [episodes];
  // To begin with, the part with this episode, or the one that's up next.
  const [chosen, setChosen] = useState(() => Math.max(0, parts.findIndex((part) => part.some(({ key }) => key === (current ?? next)))));
  const part = parts[chosen] ?? parts[0];
  const tabs = useRef<HTMLDivElement>(null);

  // After the first render, so the page matches what the server sent: the part that
  // was open in this tab, such as when coming back from an episode.
  useEffect(() => {
    if (current) return;
    try {
      const stored = sessionStorage.getItem(storageKey(season.id));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the server can't know it
      if (stored !== null) setChosen(Number(stored));
    } catch {
      // Storage can be unavailable: then it isn't remembered.
    }
  }, [season.id, current]);
  useEffect(() => {
    const tab = tabs.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (tab) tabs.current!.scrollLeft = tab.offsetLeft - (tabs.current!.clientWidth - tab.offsetWidth) / 2;
  }, [chosen]);

  const choose = (index: number) => {
    changeWithin(() => flushSync(() => setChosen(index)));
    if (current) return;
    try {
      sessionStorage.setItem(storageKey(season.id), String(index));
    } catch {
      // Not remembered, which is fine.
    }
  };

  const progress = progressOf(episodes, watched);
  const total = plural(progress.aired, gaps ? "listed episode" : "episode");

  return (
    <section className="season" aria-labelledby="episodes-heading">
      <div className="head">
        <h2 id="episodes-heading" className="h2">
          {current && season.name}
          {marks === null || progress.aired === 0 ? !current && "Episodes" : `${current ? " · " : ""}${isComplete(progress) ? `${current ? "all" : "All"} ${total}` : `${progress.watched} of ${total}`} watched`}
        </h2>
        {current && <Link href={season.href} className="more-link">{season.name} page</Link>}
        {!current && marks !== null && progress.aired > 0 && (
          <div className="acts">
            <MarkMany
              main
              item={{ showId, seasonNumber: season.seasonNumber, rowId: season.id }}
              name={season.name.replace("Season", "season")}
              watched={isComplete(progress)}
              episodes={progress.aired}
              onChange={(now) => mark({ keys: episodes.filter(({ isOut }) => isOut).map(({ key }) => key), watched: now })}
            />
          </div>
        )}
      </div>

      {parts.length > 1 && (
        <div ref={tabs} className="seasons" role="group" aria-label="Episodes">
          {parts.map((its, index) => {
            const { aired, watched: has } = progressOf(its, watched);
            const range = `${its[0].episodeNumber}–${its.at(-1)!.episodeNumber}`;
            return (
              <button
                key={range}
                type="button"
                aria-pressed={its === part}
                aria-label={`Episodes ${range}${marks !== null && aired > 0 ? `, ${has} of ${aired} watched` : ""}`}
                onClick={() => choose(index)}
                style={{ flexGrow: its.length }}
              >
                <i style={{ width: `${aired > 0 ? (100 * has) / aired : 0}%` }} />
                <span>{range}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="eps">
        <EpisodeTiles key={part[0].key} showId={showId} title={title} episodes={part} watched={marks && watched} next={next} mark={mark} current={current} />
      </div>
    </section>
  );
}
