"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import EpisodeList, { type Marks } from "@/components/episodes/EpisodeList";
import type { EpisodeItem } from "@/lib/catalog/episodeItems";
import { isYear } from "@/lib/catalog/format";
import SeasonEpisodes from "./SeasonEpisodes";

export type SeasonItem = {
  id: number;
  seasonNumber: number;
  name: string;
  subtitle: string | null;
  summary: string; // "10 episodes · 2008", or "No episodes listed"
  progress?: string; // "3 watched"
  href: string;
  count: number; // of episodes
  episodes: EpisodeItem[] | null; // null: too many in the show, so loaded when it's opened
};

const storageKey = (showId: number) => `afterwatch:open-seasons:${showId}`;

// The show's seasons, each of which can be opened to list its episodes without
// leaving the page. Which seasons are open is remembered for the browser tab,
// so coming back from an episode finds the list as it was left.
export default function SeasonList({ showId, seasons, marks, note }: {
  showId: number;
  seasons: SeasonItem[];
  marks?: Marks;
  note?: string; // about what's missing from the list
}) {
  // A show with a single season starts with it open.
  const [openSeasons, setOpenSeasons] = useState<number[]>(
    seasons.length === 1 ? [seasons[0].seasonNumber] : [],
  );

  // After the first render, so the page matches what the server sent:
  // open the season named in the address (#season-3), or the ones left open.
  useEffect(() => {
    const fromAddress = Number(window.location.hash.match(/^#season-([0-9]+)$/)?.[1]);
    let restored: number[] = [];
    try {
      restored = JSON.parse(sessionStorage.getItem(storageKey(showId)) ?? "[]");
    } catch {
      // Storage can be unavailable or hold something unexpected: start closed.
    }
    const known = new Set(seasons.map((season) => season.seasonNumber));
    const open = new Set(restored.filter((number) => known.has(number)));
    if (known.has(fromAddress)) open.add(fromAddress);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads browser-only state once
    if (open.size > 0) setOpenSeasons([...open]);
  }, [showId, seasons]);

  const update = (next: number[]) => {
    setOpenSeasons(next);
    try {
      sessionStorage.setItem(storageKey(showId), JSON.stringify(next));
    } catch {
      // Not remembered, which is fine.
    }
  };
  const toggle = (seasonNumber: number) =>
    update(
      openSeasons.includes(seasonNumber)
        ? openSeasons.filter((number) => number !== seasonNumber)
        : [...openSeasons, seasonNumber],
    );
  const withEpisodes = seasons.filter((season) => season.count > 0);
  const allOpen = withEpisodes.every((season) => openSeasons.includes(season.seasonNumber));

  return (
    <section aria-labelledby="seasons-heading">
      <div className="mb-3 flex items-end justify-between gap-4">
        <h2 id="seasons-heading" className="font-display text-3xl font-semibold">
          Seasons
        </h2>
        {withEpisodes.length > 1 && withEpisodes.every((season) => season.episodes) && (
          <button
            type="button"
            onClick={() => update(allOpen ? [] : withEpisodes.map((season) => season.seasonNumber))}
            className="text-sm font-medium text-pop underline-offset-4 hover:underline"
          >
            {allOpen ? "Close all" : "Open all"}
          </button>
        )}
      </div>

      {note && <p className="mb-3 text-sm text-ink-soft italic">{note}</p>}

      <ul className="space-y-3">
        {seasons.map((season, index) => {
          const isOpen = openSeasons.includes(season.seasonNumber);
          const panelId = `season-${season.seasonNumber}-episodes`;
          return (
            <li
              key={season.seasonNumber}
              id={`season-${season.seasonNumber}`}
              className="rise rounded-3xl bg-white/70 shadow-[0_1px_0_0] shadow-line ring-1 ring-line/70"
              style={{ "--i": Math.min(index, 8) + 2 } as React.CSSProperties}
            >
              <div className="flex items-center gap-2 p-2 pr-3">
                <h3 className="min-w-0 flex-1">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => toggle(season.seasonNumber)}
                    className="flex w-full items-center gap-4 rounded-2xl px-3 py-2 text-left transition-colors hover:bg-paper-deep"
                  >
                    <span
                      aria-hidden="true"
                      className="font-display text-4xl leading-none text-pop italic tabular-nums"
                    >
                      {season.seasonNumber}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-display text-xl font-semibold">
                        {isYear(season.seasonNumber) ? (
                          // Beside the large year, which screen readers skip.
                          <>
                            <span className="sr-only">{season.name}</span>
                            <span aria-hidden="true">Season</span>
                          </>
                        ) : (
                          season.name
                        )}
                        {season.subtitle && (
                          <span className="font-normal text-ink-soft italic"> · {season.subtitle}</span>
                        )}
                      </span>
                      <span className="block text-sm text-ink-soft">
                        {season.summary}
                        {season.progress && <span className="font-medium text-pop"> · {season.progress}</span>}
                      </span>
                    </span>
                    <svg aria-hidden="true" viewBox="0 0 20 20" className="season-chevron size-5 shrink-0 text-ink-soft" fill="currentColor">
                      <path d="M5.2 7.2a1 1 0 0 1 1.4 0L10 10.6l3.4-3.4a1 1 0 1 1 1.4 1.4l-4.1 4.1a1 1 0 0 1-1.4 0L5.2 8.6a1 1 0 0 1 0-1.4Z" />
                    </svg>
                  </button>
                </h3>
                <Link
                  href={season.href}
                  className="shrink-0 rounded-full border border-line px-3 py-1.5 text-sm font-medium transition-colors hover:border-ink hover:bg-ink hover:text-paper"
                >
                  <span className="sr-only">{season.name}: </span>
                  <span className="hidden sm:inline">Season page</span>
                  <span className="sm:hidden">Page</span>
                  <span aria-hidden="true"> →</span>
                </Link>
              </div>

              <div id={panelId} className="season-panel" data-open={isOpen} inert={!isOpen}>
                {/* "relative" also clips hidden labels for screen readers, which are
                    positioned and would otherwise make the page longer. */}
                <div className="relative min-h-0 overflow-hidden">
                  <div className="px-2 pb-3">
                    {season.count > 0 ? (
                      season.episodes ? (
                        <EpisodeList episodes={season.episodes} marks={marks} />
                      ) : (
                        <SeasonEpisodes seasonId={season.id} isOpen={isOpen} marks={marks} />
                      )
                    ) : (
                      <p className="px-3 py-2 text-ink-soft italic">
                        TVmaze has a record of this season, but lists no episodes for it.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
