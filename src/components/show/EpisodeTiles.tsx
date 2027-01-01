"use client";

import Link from "@/components/shell/Link";
import { useState } from "react";
import Picture from "@/components/catalog/Picture";
import Icon from "@/components/shell/Icon";
import { useLogger } from "@/components/shell/Logger";
import type { EpisodeItem } from "@/lib/catalog/episodeItems";
import { useMarkEpisodes } from "./useMarkEpisodes";

export type Marking = { keys: string[]; watched: boolean };

// The keys of the watched episodes, after marking or unmarking some.
export const withMarking = (now: Set<string>, { keys, watched }: Marking) =>
  watched ? new Set([...now, ...keys]) : new Set([...now].filter((key) => !keys.includes(key)));

export type EpisodeTilesProps = {
  showId: number;
  title: string; // of the show
  episodes: EpisodeItem[];
  watched: Set<string> | null; // null for visitors
  next: string | null; // the key of the episode that's up next
  mark: (marking: Marking) => void; // shows it at once
  current?: string; // the key of the episode whose page this is
};

// A tile for each episode. One is opened, and says more in the row under its own. On
// an episode's page that's only another one, once chosen: the page says it all already.
export default function EpisodeTiles({ showId, title, episodes, watched, next, mark, current }: EpisodeTilesProps) {
  const log = useLogger();
  const { itemOf, watch, unwatch, watchUpTo } = useMarkEpisodes(showId, mark);
  // The one that's opened: until one is chosen, what's up next.
  const [chosen, setChosen] = useState<string | null>(null);
  const open = episodes.find(({ key }) => key === chosen) ?? (current ? undefined : (episodes.find(({ key }) => key === next) ?? episodes[0]));

  const watchHere = (episode: EpisodeItem, button: HTMLElement) => {
    if (episode === open && !current) setChosen(null); // goes on to the next one
    watch(episode, button);
  };

  return (
    <ul>
      {episodes.flatMap((episode) => {
        const { key, episodeNumber, imageUrl, upcoming } = episode;
        const isWatched = watched?.has(key) ?? false;
        const isOpen = episode === open;
        const tile = (
          <li key={key} data-episode={key} className={`tile ${isWatched ? "w" : ""} ${isOpen ? "on" : ""}`}>
            {key === current ? (
              <Link href={episode.href} className="open" aria-current="page" onClick={() => setChosen(null)}>
                <TileFace episode={episode} isWatched={isWatched} />
              </Link>
            ) : (
              <button type="button" className="open" aria-expanded={isOpen} onClick={() => setChosen(current && isOpen ? null : key)}>
                <TileFace episode={episode} isWatched={isWatched} />
              </button>
            )}
            {watched !== null && <Tick episode={episode} isWatched={isWatched} onWatch={watchHere} onUnwatch={unwatch} />}
          </li>
        );
        if (!isOpen) return [tile];
        return [
          tile,
          <li key="about" className="about-ep">
            {imageUrl && <Picture key={imageUrl} sources={[imageUrl]} still={imageUrl} shape="photo" label={title} sizes="(max-width: 760px) 90vw, 450px" />}
            <div className="in">
              <h3><Link href={episode.href}>{episodeNumber}. {episode.title}</Link></h3>
              <p className="meta">
                {[watched !== null && key === next && "Up next", episode.airDate ? (upcoming ? `Airs ${episode.airDate}` : episode.airDate) : "No date listed", episode.runtime, episode.rating && `${episode.rating} on TVmaze`].filter(Boolean).join(" · ")}
              </p>
              {episode.description && <p className="desc">{episode.description}</p>}
              <div className="acts">
                {watched !== null && !upcoming && (
                  <>
                    {!isWatched && <button type="button" className="btn main" onClick={(event) => watchHere(episode, event.currentTarget)}><Icon name="check" />Watched</button>}
                    <button type="button" className="btn" onClick={() => log({ item: itemOf(episode) })}><Icon name="pen" />Log or rate</button>
                    {!isWatched && (
                      <button
                        type="button"
                        className="btn"
                        onClick={(event) => {
                          if (!current) setChosen(null);
                          watchUpTo(episode, episodes, event.currentTarget);
                        }}
                      >
                        Watched up to here
                      </button>
                    )}
                  </>
                )}
                <Link href={episode.href} className="btn">Episode page</Link>
              </div>
            </div>
          </li>,
        ];
      })}
    </ul>
  );
}

// What a tile shows: its number and title, and its picture only once it's watched,
// so that nothing is given away.
function TileFace({ episode: { episodeNumber, imageUrl, title }, isWatched }: { episode: EpisodeItem; isWatched: boolean }) {
  const picture = isWatched ? imageUrl : null;
  return (
    <>
      <span className="frame">
        {picture && <Picture sources={[picture]} still={picture} shape="photo" label="" sizes="(max-width: 760px) 128px, 300px" />}
        <span aria-hidden="true" className={`no ${picture ? "chip" : ""}`}>{episodeNumber}</span>
      </span>
      <span className="name">
        <span className="sr-only">Episode {episodeNumber}: </span>
        <span>{title}</span>
      </span>
    </>
  );
}

// The tick on a tile. There's none on what isn't out yet.
function Tick({ episode, isWatched, onWatch, onUnwatch }: {
  episode: EpisodeItem;
  isWatched: boolean;
  onWatch: (episode: EpisodeItem, button: HTMLElement) => void;
  onUnwatch: (episode: EpisodeItem) => void;
}) {
  if (episode.upcoming) return null;
  return (
    <button type="button" className="round" aria-pressed={isWatched} aria-label={`Watched episode ${episode.episodeNumber}, ${episode.title}`} onClick={(event) => (isWatched ? onUnwatch(episode) : onWatch(episode, event.currentTarget))}>
      <Icon name="check" />
    </button>
  );
}
