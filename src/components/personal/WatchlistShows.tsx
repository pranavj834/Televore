"use client";

import Link from "@/components/shell/Link";
import { useEffect, useOptimistic, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Glow from "@/components/catalog/Glow";
import Picture from "@/components/catalog/Picture";
import { changeWithin } from "@/components/motion/transition";
import Icon from "@/components/shell/Icon";
import { useToast } from "@/components/shell/Toaster";
import { plural } from "@/lib/catalog/format";
import { paletteOf } from "@/lib/design/colors";
import { markWatchedAction, setWatchlistedAction } from "@/lib/personal/actions";
import { isComplete, toHours } from "@/lib/personal/progress";
import type { WatchlistShow } from "@/lib/personal/queries";
import NothingYet from "@/components/NothingYet";
import { sparks } from "./sparks";
import { useChange, useUndoMarks } from "./useChange";

// How long what's left of a show takes, in hours.
const LENGTHS = {
  any: { label: "Any length", fits: () => true },
  short: { label: "Under 15 hours", fits: (hours: number) => hours < 15 },
  middle: { label: "15 to 35 hours", fits: (hours: number) => hours >= 15 && hours <= 35 },
  long: { label: "Over 35 hours", fits: (hours: number) => hours > 35 },
};
type Length = keyof typeof LENGTHS;

// Nothing to watch of it, and not because it isn't out yet.
const isFinished = (show: WatchlistShow) => isComplete(show.progress);
const hoursOf = (show: WatchlistShow) => (show.minutesLeft === null || show.progress.aired === 0 ? null : toHours(show.minutesLeft));

// The shows on the Watchlist: one wide stripe for each, in its color. Removing one
// takes it away at once, and can be undone.
export default function WatchlistShows({ shows }: { shows: WatchlistShow[] }) {
  const toast = useToast();
  const change = useChange();
  const undo = useUndoMarks();
  const [shown, hide] = useOptimistic(shows, (list, id: number) => list.filter((show) => show.id !== id));
  const [length, setLength] = useState<Length>("any");

  const open = shown.filter((show) => !isFinished(show));
  const finished = shown.filter(isFinished);
  const list = open.filter((show) => {
    const hours = hoursOf(show);
    return length === "any" || (hours !== null && LENGTHS[length].fits(hours));
  });

  // What had the focus, "Undo", is gone then: go on from the show that came back.
  const page = useRef<HTMLDivElement>(null);
  const [restored, setRestored] = useState<{ id: number } | null>(null);
  useEffect(() => {
    if (!restored || document.activeElement !== document.body) return;
    page.current?.querySelector<HTMLElement>(`[data-remove="${restored.id}"]`)?.focus({ preventScroll: true });
  }, [restored]);

  const restore = (show: WatchlistShow, addedAt: string) =>
    void change(show.id, () => setWatchlistedAction({ showId: show.id, saved: true, addedAt }), {
      done: () => setRestored({ id: show.id }),
      again: () => restore(show, addedAt),
    });
  const remove = (show: WatchlistShow) =>
    change(show.id, () => setWatchlistedAction({ showId: show.id, saved: false }), {
      now: () => hide(show.id),
      // If it was already gone, e.g. as an earlier answer got lost: as this page had it.
      done: ({ addedAt }) => toast({ text: `Removed ${show.title}.`, action: { label: "Undo", run: () => restore(show, addedAt ?? show.addedAt) }, takeFocus: true }),
    });
  const watch = (show: WatchlistShow, button: HTMLElement) => {
    const { id: rowId, seasonNumber, episodeNumber, code } = show.next!;
    sparks(button);
    change(`watch ${show.id}`, () => markWatchedAction({ showId: show.id, seasonNumber, episodeNumber, rowId }), {
      done: ({ added }) => toast({ text: `${show.title} ${code} marked as watched.`, action: undo(added), takeFocus: show.progress.aired - show.progress.watched === 1 }),
    });
  };

  return (
    <div ref={page} className="contents">
      <div className="head">
        <h1 className="h1">Watchlist</h1>
        {open.length > 0 && (
          <div className="seg" role="group" aria-label="Length">
            {(Object.keys(LENGTHS) as Length[]).map((option) => (
              <button key={option} type="button" aria-pressed={option === length} onClick={() => changeWithin(() => flushSync(() => setLength(option)))}>{LENGTHS[option].label}</button>
            ))}
          </div>
        )}
      </div>

      {shown.length === 0 && <NothingYet>Your watchlist is empty. Shows you save appear here.</NothingYet>}
      {list.length > 0 && (
        <ul className="stripes settle">
          {list.map((show, i) => <Stripe key={show.id} show={show} eager={i < 5} onWatched={(button) => watch(show, button)} onRemove={() => remove(show)} />)}
        </ul>
      )}
      {list.length === 0 && open.length > 0 && (
        <div className="sheet none">
          <p>Nothing of that length on your watchlist.</p>
          <button type="button" className="btn main" onClick={() => changeWithin(() => flushSync(() => setLength("any")))}>Show any length</button>
        </div>
      )}

      {finished.length > 0 && length === "any" && (
        <section className="over" aria-labelledby="finished-heading">
          <h2 id="finished-heading" className="h2">Already finished</h2>
          <ul>
            {finished.map((show) => (
              <li key={show.id} data-show={show.id} style={paletteOf(show.color)}>
                <Link href={show.href}>
                  <Picture sources={[show.posterUrl]} shape="tall" label={show.title} sizes="44px" />
                  <b className="wrap-anywhere">{show.title}</b>
                </Link>
                <RemoveButton show={show} onRemove={() => remove(show)} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const RemoveButton = ({ show, onRemove }: { show: WatchlistShow; onRemove: () => void }) => (
  <button type="button" data-remove={show.id} onClick={onRemove} aria-label={`Remove ${show.title} from your watchlist`} className="icon-btn">
    <Icon name="x" />
  </button>
);

function Stripe({ show, eager, onWatched, onRemove }: { show: WatchlistShow; eager: boolean; onWatched: (button: HTMLElement) => void; onRemove: () => void }) {
  const { progress: { aired, watched }, next } = show;
  const left = watched > 0 ? " left" : "";
  const hours = hoursOf(show);
  return (
    <li data-show={show.id} className="stripe glass-block colored on-color" style={paletteOf(show.color)}>
      <Glow src={show.glowUrl} />
      <Link className="thumb" href={show.href} tabIndex={-1} aria-hidden="true">
        <Picture sources={[show.wide, show.posterUrl]} whole={show.posterUrl} shape="photo" label={show.title} sizes="(max-width: 760px) 92px, 284px" eager={eager} />
      </Link>
      <div className="nm">
        <h2 className={show.title.length > 22 ? "long" : ""}><Link href={show.href}>{show.title}</Link></h2>
        <p>{[show.years, show.genres.join(", ")].filter(Boolean).join(" · ")}</p>
        {show.description && <p className="desc">{show.description}</p>}
      </div>
      <p className="hrs">
        {aired === 0 ? (
          "Not out yet"
        ) : (
          <>
            {hours !== null && <><b>{hours.toLocaleString("en-US")}</b> {hours === 1 ? "hour" : "hours"}{left}</>}
            <span>{plural(aired - watched, "episode")}{left}</span>
          </>
        )}
      </p>
      <div className="acts">
        {next && (
          <button type="button" data-watch onClick={(event) => onWatched(event.currentTarget)} aria-label={`Mark ${show.title} ${next.code} as watched`} className="btn main">
            <Icon name="check" />
            Watched {next.code}
          </button>
        )}
        <RemoveButton show={show} onRemove={onRemove} />
      </div>
    </li>
  );
}
