"use client";

import Link from "@/components/shell/Link";
import { useState } from "react";
import { flushSync } from "react-dom";
import Picture from "@/components/catalog/Picture";
import { changeWithin } from "@/components/motion/transition";
import NothingYet from "@/components/NothingYet";
import Score from "@/components/personal/Score";
import { plural } from "@/lib/catalog/format";
import { paletteOf } from "@/lib/design/colors";
import { ratingSize } from "@/lib/personal/mosaic";
import { isComplete, toHours } from "@/lib/personal/progress";
import type { LibraryShow } from "@/lib/personal/queries";
import Mosaic from "./Mosaic";

const WHICH = {
  all: { label: "All", has: () => true },
  watching: { label: "Watching", has: ({ status }: LibraryShow) => status === "WATCHING" },
  dropped: { label: "Dropped", has: ({ status }: LibraryShow) => status === "DROPPED" },
  finished: { label: "Finished", has: ({ status }: LibraryShow) => status === "FINISHED" },
};
const VIEWS = { rating: "By rating", time: "By time spent", covers: "Covers" };
type Which = keyof typeof WHICH;
type View = keyof typeof VIEWS;

// "Listed": where TVmaze's list has holes, there's no telling whether that's everything.
function progressWords({ progress, gaps }: LibraryShow) {
  const { watched, aired } = progress;
  if (isComplete(progress)) return gaps ? "All listed watched" : "Finished";
  if (watched === 0) return "Not started";
  const [count, ...unit] = plural(aired, gaps ? "listed episode" : "episode").split(" ");
  return <>{watched} of {count}<span className="unit"> {unit.join(" ")}</span></>;
}
const sizeByRating = (show: LibraryShow) => ratingSize(show.rating);
const sizeByTime = (show: LibraryShow) => show.minutes;
const ratingWords = (show: LibraryShow) => (show.rating === null ? progressWords(show) : <Score rating={show.rating} />);
const timeWords = (show: LibraryShow) => (show.minutes > 0 ? plural(toHours(show.minutes), "hour") : progressWords(show));
const byRating = (a: LibraryShow, b: LibraryShow) => Number(b.rating ?? -1) - Number(a.rating ?? -1);

// Every show they've watched, logged or rated: as a wall of pictures, or as covers.
export default function LibraryShows({ shows }: { shows: LibraryShow[] }) {
  const [which, setWhich] = useState<Which>("all");
  const [view, setView] = useState<View>("rating");
  const list = shows.filter(WHICH[which].has);

  return (
    <>
      <div className="head">
        <h1 className="h1">Library</h1>
        <div className="acts">
          <div className="seg" role="group" aria-label="Which shows">
            {(Object.keys(WHICH) as Which[]).map((option) => (
              <button key={option} type="button" aria-pressed={option === which} onClick={() => changeWithin(() => flushSync(() => setWhich(option)))}>
                {WHICH[option].label} {shows.filter(WHICH[option].has).length}
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="View">
            {(Object.keys(VIEWS) as View[]).map((option) => (
              <button key={option} type="button" aria-pressed={option === view} onClick={() => (option === "covers" || view === "covers" ? changeWithin(() => flushSync(() => setView(option))) : setView(option))}>{VIEWS[option]}</button>
            ))}
          </div>
        </div>
      </div>

      {shows.length === 0 ? (
        <NothingYet>Your library is empty. Shows you’ve watched, logged or rated appear here.</NothingYet>
      ) : list.length === 0 ? (
        <NothingYet browse={false}>No shows here right now.</NothingYet>
      ) : view === "covers" ? (
        <ul className="wall wide settle">
          {[...list].sort(byRating).map((show) => (
            <li key={show.id} data-show={show.id} style={paletteOf(show.color)}>
              <Link href={show.href}>
                <Picture sources={[show.posterUrl]} shape="tall" label={show.title} sizes="(max-width: 760px) 46vw, 240px" />
                <b>{show.title}</b>
                <span className="dim block">{show.status === "DROPPED" && "Dropped · "}{progressWords(show)}</span>
              </Link>
              <Score rating={show.rating} />
            </li>
          ))}
        </ul>
      ) : (
        // Where all are dropped, how far they got says more than the rating, which the size shows.
        <Mosaic shows={list} sizeOf={view === "time" ? sizeByTime : sizeByRating} words={view === "time" ? timeWords : which === "dropped" ? progressWords : ratingWords} />
      )}
    </>
  );
}
