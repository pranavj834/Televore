"use client";

import Link from "@/components/shell/Link";
import { useOptimistic, useState } from "react";
import Glow from "@/components/catalog/Glow";
import Picture from "@/components/catalog/Picture";
import { sparks } from "@/components/personal/sparks";
import { useChange, useUndoMarks } from "@/components/personal/useChange";
import Icon from "@/components/shell/Icon";
import { useLogger } from "@/components/shell/Logger";
import { useToast } from "@/components/shell/Toaster";
import { paletteOf } from "@/lib/design/colors";
import { markWatchedAction } from "@/lib/personal/actions";
import type { InProgress } from "@/lib/personal/queries";

const SHOWN = 6;
const MOST_BITS = 40; // more would be too thin to see

// One band per show in progress, in its color. One is open, the others are a
// click away. `shows` has the one they watched last first, but while episodes are
// ticked off here, the bands keep their places.
export default function ContinueWatching({ shows }: { shows: InProgress[] }) {
  const byId = new Map(shows.map((show) => [show.id, show]));
  const [places, setPlaces] = useState<number[]>([]);
  const kept = places.filter((id) => byId.has(id));
  const now = [...kept, ...shows.map(({ id }) => id).filter((id) => !kept.includes(id))].slice(0, SHOWN);
  if (now.join() !== places.join()) setPlaces(now);
  const [chosen, setChosen] = useState<number | null>(null);
  const open = chosen !== null && now.includes(chosen) ? chosen : now[0];

  return (
    <ul className="panes down settle">
      {now.map((id) => <Pane key={id} show={byId.get(id)!} isOpen={id === open} onOpen={() => setChosen(id)} />)}
    </ul>
  );
}

function Pane({ show, isOpen, onOpen }: { show: InProgress; isOpen: boolean; onOpen: () => void }) {
  const { id: showId, title, next, season, isLast, isAll } = show;
  const toast = useToast();
  const log = useLogger();
  const change = useChange();
  const undo = useUndoMarks();
  const [done, setDone] = useOptimistic(false); // until the next episode is there
  const item = { showId, seasonNumber: next.seasonNumber, episodeNumber: next.episodeNumber, rowId: next.id };

  const watch = (button: HTMLElement) => {
    sparks(button);
    change("watch", () => markWatchedAction(item), {
      now: () => setDone(true),
      done: ({ added }) =>
        isAll
          ? toast({ text: `That was the last episode of ${title}.`, action: { label: "Log it", run: () => log({ item: { showId } }) }, takeFocus: true })
          : toast({ text: `${title} ${next.code} marked as watched.`, action: undo(added), takeFocus: isLast }), // then the band is gone
    });
  };
  const mark = `Mark ${title} ${next.code} as watched`;
  const left = season.left === 1 && !season.more ? "Last of the season" : `${season.left} left in ${season.name.replace("Season", "season")}`;
  const count = season.watched.length;
  const watched = season.watched.filter(Boolean).length + (done ? 1 : 0);

  return (
    <li data-pane={showId} className={`pane cut glass-block colored on-color ${isOpen ? "on" : ""}`} style={paletteOf(show.color)}>
      <Glow src={next.imageUrl ?? show.glowUrl} blur={next.imageUrl ? 2.2 : 6} />
      <button type="button" className="spine" aria-expanded={isOpen} inert={isOpen} onClick={onOpen}>
        <b>{title}</b>
        <span>{next.code} · {next.title}</span>
      </button>
      <button type="button" className="round quick" aria-label={mark} inert={isOpen} onClick={(event) => watch(event.currentTarget)}>
        <Icon name="check" />
      </button>
      <div className="plate" inert={!isOpen}>
        <h2 className={title.length > 24 ? "long" : ""}><Link href={show.href}>{title}</Link></h2>
        <p className="ep">{season.name}, episode {next.episodeNumber}: {next.title}</p>
        {next.description && <p className="desc">{next.description}</p>}
        <div className="track">
          <div className="bits" aria-hidden="true">
            {count <= MOST_BITS ? (
              season.watched.map((isWatched, i) => <i key={i} className={isWatched || (done && i === season.at) ? "w" : i === season.at ? "now" : ""} />)
            ) : (
              <>
                <i className="w" style={{ flexGrow: watched }} />
                <i style={{ flexGrow: count - watched }} />
              </>
            )}
          </div>
          <span>{[next.runtime, left].filter(Boolean).join(" · ")}</span>
        </div>
        <div className="go">
          <button type="button" data-watch className="btn main" aria-label={mark} onClick={(event) => watch(event.currentTarget)}>
            <Icon name="check" />
            Watched
          </button>
          <button type="button" className="btn" onClick={() => log({ item })}>
            <Icon name="pen" />
            Log or rate
          </button>
        </div>
      </div>
      <Picture sources={[next.imageUrl, show.wide, show.posterUrl]} whole={show.posterUrl} still={next.imageUrl} shape="photo" label={title} sizes="(max-width: 960px) 90vw, 460px" eager className="shot" />
    </li>
  );
}
