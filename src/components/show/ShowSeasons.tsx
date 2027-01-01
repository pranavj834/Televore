"use client";

import Link from "@/components/shell/Link";
import { useEffect, useOptimistic, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { changeWithin } from "@/components/motion/transition";
import type { EpisodeItem } from "@/lib/catalog/episodeItems";
import { plural } from "@/lib/catalog/format";
import EpisodeTiles, { withMarking, type EpisodeTilesProps } from "./EpisodeTiles";
import MarkMany from "./MarkMany";

export type SeasonItem = {
  id: number;
  seasonNumber: number;
  name: string;
  subtitle: string | null;
  summary: string; // "10 episodes · 2008", or "No episodes listed"
  href: string;
  count: number; // of episodes
  aired: number; // how many of those are out
  watched: number; // and how many of those they've watched
  episodes: EpisodeItem[] | null; // null: too many in the show, so loaded when it's opened
};

const FEW_SEASONS = 6; // with more, the tabs only have room for the number
const storageKey = (showId: number) => `televore:season:${showId}`;
const seasonOf = (key: string) => Number(key.split("-")[0]);

// A show's episodes, one season at a time: a tile for each, which gets its picture
// once it's watched, so that nothing is given away. `marks` are the keys of the
// watched ones, or null for visitors.
export default function ShowSeasons({ showId, title, seasons, marks, next, first, gaps, note }: {
  showId: number;
  title: string;
  seasons: SeasonItem[];
  marks: string[] | null;
  next: string | null; // the key of the episode that's up next
  first: number; // the season to begin with
  gaps: boolean; // the list has holes, so "all" are only those listed
  note?: string; // about what's missing from it
}) {
  const [seasonNumber, setSeasonNumber] = useState(first);
  const [watched, mark] = useOptimistic(new Set(marks), withMarking);

  // After the first render, so the page matches what the server sent: the season
  // named in the address (#season-3), or the one that was open in this tab.
  useEffect(() => {
    const isKnown = (number: number) => seasons.some((season) => season.seasonNumber === number);
    const read = () => {
      const named = /^#season-([0-9]+)$/.exec(window.location.hash)?.[1];
      if (named !== undefined && isKnown(Number(named))) return Number(named);
      try {
        const stored = sessionStorage.getItem(storageKey(showId));
        if (stored !== null && isKnown(Number(stored))) return Number(stored);
      } catch {
        // Storage can be unavailable: start with the first one.
      }
      return null;
    };
    const open = () => {
      const number = read();
      if (number !== null) setSeasonNumber(number);
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the page opens: `seasons` is new after each change
  }, [showId]);

  // With many seasons, their tabs scroll: keep the chosen one in view.
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tab = tabs.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (tab) tabs.current!.scrollLeft = tab.offsetLeft - (tabs.current!.clientWidth - tab.offsetWidth) / 2;
  }, [seasonNumber]);

  const choose = (number: number) => {
    changeWithin(() => flushSync(() => setSeasonNumber(number)));
    try {
      sessionStorage.setItem(storageKey(showId), String(number));
    } catch {
      // Not remembered, which is fine.
    }
  };

  // The server counted what was watched; add what has just been changed here.
  const before = new Set(marks);
  const watchedIn = (season: SeasonItem) => {
    const change = [...watched].filter((key) => !before.has(key) && seasonOf(key) === season.seasonNumber).length
      - [...before].filter((key) => !watched.has(key) && seasonOf(key) === season.seasonNumber).length;
    return Math.max(0, Math.min(season.aired, season.watched + change));
  };
  const aired = seasons.reduce((sum, season) => sum + season.aired, 0);
  const seen = seasons.reduce((sum, season) => sum + watchedIn(season), 0);
  const total = plural(aired, gaps ? "listed episode" : "episode");
  const season = seasons.find((other) => other.seasonNumber === seasonNumber) ?? seasons[0];
  const isAlone = seasons.filter((other) => other.aired > 0).length === 1;

  const keysOf = (its: SeasonItem[]) => its.flatMap(({ episodes }) => episodes ?? []).filter(({ isOut }) => isOut).map(({ key }) => key);

  return (
    <section id={`season-${season.seasonNumber}`} className="season" aria-labelledby="seasons-heading">
      <div className="head">
        <h2 id="seasons-heading" className="h2">
          {marks === null || aired === 0 ? "Episodes" : seen === aired ? `All ${total} watched` : `${seen.toLocaleString("en-US")} of ${total} watched`}
        </h2>
        {marks !== null && (
          <div className="acts">
            {!isAlone && aired > 0 && (
              <MarkMany key="show" item={{ showId }} name="whole show" watched={seen === aired} episodes={aired} onChange={(now) => mark({ keys: keysOf(seasons), watched: now })} />
            )}
            {season.aired > 0 && (
              <MarkMany
                key={season.id}
                main
                item={{ showId, seasonNumber: season.seasonNumber, rowId: season.id }}
                name={season.name.replace("Season", "season")}
                watched={watchedIn(season) === season.aired}
                episodes={season.aired}
                onChange={(now) => mark({ keys: keysOf([season]), watched: now })}
              />
            )}
          </div>
        )}
      </div>

      {seasons.length > 1 && (
        <div ref={tabs} className="seasons" role="group" aria-label="Season">
          {seasons.map((other) => {
            const has = watchedIn(other);
            return (
              <button
                key={other.seasonNumber}
                type="button"
                aria-pressed={other === season}
                aria-label={`${other.name}${marks !== null && other.aired > 0 ? `, ${has} of ${other.aired} watched` : ""}`}
                onClick={() => choose(other.seasonNumber)}
                style={{ flexGrow: Math.max(1, other.count) }}
              >
                <i style={{ width: `${other.aired > 0 ? (100 * has) / other.aired : 0}%` }} />
                <span>{seasons.length > FEW_SEASONS ? other.seasonNumber : other.name}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="eps">
        {season.count === 0 ? (
          <p>TVmaze has a record of this season, but lists no episodes for it.</p>
        ) : season.episodes ? (
          <EpisodeTiles key={season.id} showId={showId} title={title} episodes={season.episodes} watched={marks && watched} next={next} mark={mark} />
        ) : (
          <LoadedTiles key={season.id} seasonId={season.id} showId={showId} title={title} watched={marks && watched} next={next} mark={mark} />
        )}
      </div>
      <p className="season-line">
        <span>{[season.subtitle, season.summary].filter(Boolean).join(" · ")}</span>
        <Link href={season.href} className="more-link">{season.name} page</Link>
      </p>
      {note && <p className="dim mt-1">{note}</p>}
    </section>
  );
}

// The tiles of a season that didn't come with the page.
function LoadedTiles({ seasonId, ...props }: Omit<EpisodeTilesProps, "episodes"> & { seasonId: number }) {
  const [episodes, setEpisodes] = useState<EpisodeItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    const stop = new AbortController();
    fetch(`/api/seasons/${seasonId}`, { signal: stop.signal })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then(setEpisodes)
      .catch(() => !stop.signal.aborted && setFailed(true));
    return () => stop.abort();
  }, [seasonId, failed]);

  if (episodes) return <EpisodeTiles {...props} episodes={episodes} />;
  return (
    <p role="status">
      {failed ? <>The episodes couldn’t be loaded. <button type="button" onClick={() => setFailed(false)} className="more-link">Try again</button></> : "Loading episodes…"}
    </p>
  );
}
