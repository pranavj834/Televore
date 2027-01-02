"use client";

import Link from "@/components/shell/Link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import Picture from "@/components/catalog/Picture";
import { changeWithin, statusNow } from "@/components/motion/transition";
import NothingYet from "@/components/NothingYet";
import FindField from "@/components/personal/FindField";
import Score from "@/components/personal/Score";
import { plural } from "@/lib/catalog/format";
import { paletteOf } from "@/lib/design/colors";
import { cleanQuery } from "@/lib/personal/diaryPath";
import { ratingSize } from "@/lib/personal/mosaic";
import { isComplete, toHours } from "@/lib/personal/progress";
import type { LibraryShow } from "@/lib/personal/queries";
import Mosaic from "./Mosaic";
import { useFound } from "./useFound";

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

// What's chosen is kept in the address, for coming back from a show. The defaults are left out.
type Place = { typed: string; which: Which; view: View };
function parsePlace(address: string): Place {
  const params = new URLSearchParams(address);
  const [which, view] = [params.get("only") ?? "", params.get("view") ?? ""];
  return {
    typed: cleanQuery(params.get("q") ?? ""),
    which: Object.hasOwn(WHICH, which) ? (which as Which) : "all",
    view: Object.hasOwn(VIEWS, view) ? (view as View) : "rating",
  };
}
function addressOf({ typed, which, view }: Place) {
  const query = cleanQuery(typed);
  return new URLSearchParams({ ...(query && { q: query }), ...(which !== "all" && { only: which }), ...(view !== "rating" && { view }) }).toString();
}
const SETTLED_MS = 300; // before the address follows what's typed

// Every show they've watched, logged or rated: as a wall of pictures, or as covers.
export default function LibraryShows({ shows }: { shows: LibraryShow[] }) {
  const inAddress = useSearchParams().toString();
  const [place, setPlace] = useState(() => parsePlace(inAddress));
  const change = (next: Partial<Place>) => setPlace((now) => ({ ...now, ...next }));
  const { typed, which, view } = place;

  // And the other way around, if it's changed by something else: the link in the menu.
  const [seen, setSeen] = useState(inAddress);
  const [written, setWritten] = useState(inAddress);
  if (seen !== inAddress) {
    setSeen(inAddress);
    if (inAddress !== written) {
      setWritten(inAddress);
      setPlace(parsePlace(inAddress));
    }
  }
  const address = addressOf(place);
  useEffect(() => {
    if (address === written) return;
    const timer = setTimeout(() => {
      if (statusNow().going !== null) return; // they're leaving
      setWritten(address);
      window.history.replaceState(null, "", address ? `/library?${address}` : "/library");
    }, SETTLED_MS);
    return () => clearTimeout(timer);
  }, [address, written]);

  const { query, found, isClosest, busy } = useFound(shows, typed);
  const list = found.filter(WHICH[which].has);
  const showAll = () => changeWithin(() => flushSync(() => change({ which: "all" })));

  return (
    <>
      <div className="head">
        <h1 className="h1">Library</h1>
        <div className="acts">
          {(shows.length > 0 || typed !== "") && <FindField label="Search your library" value={typed} onChange={(typed) => change({ typed })} busy={busy} />}
          <div className="seg" role="group" aria-label="Which shows">
            {(Object.keys(WHICH) as Which[]).map((option) => (
              <button key={option} type="button" aria-pressed={option === which} onClick={() => changeWithin(() => flushSync(() => change({ which: option })))}>
                {WHICH[option].label} {found.filter(WHICH[option].has).length}
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="View">
            {(Object.keys(VIEWS) as View[]).map((option) => (
              <button key={option} type="button" aria-pressed={option === view} onClick={() => (option === "covers" || view === "covers" ? changeWithin(() => flushSync(() => change({ view: option }))) : change({ view: option }))}>{VIEWS[option]}</button>
            ))}
          </div>
        </div>
      </div>

      {query !== "" && list.length > 0 && (
        <p role="status" className={isClosest ? "mb-4 font-semibold wrap-anywhere" : "sr-only"}>
          {isClosest ? `Closest ${list.length === 1 ? "match" : "matches"} for “${query}” in your library:` : `${plural(list.length, "show")} found for “${query}”.`}
        </p>
      )}

      {shows.length === 0 ? (
        <NothingYet>Your library is empty. Shows you’ve watched, logged or rated appear here.</NothingYet>
      ) : query !== "" && list.length === 0 ? (
        <div className="sheet none">
          <p role="status" className="wrap-anywhere">{found.length === 0 ? `Nothing in your library for “${query}”.` : `Nothing under ${WHICH[which].label} for “${query}”.`}</p>
          <div className="acts">
            {found.length > 0 && <button type="button" onClick={showAll} className="btn main">Show all {found.length}</button>}
            <button type="button" onClick={() => change({ typed: "" })} className={found.length > 0 ? "btn" : "btn main"}>Clear the search</button>
            {found.length === 0 && <Link href={`/shows?q=${encodeURIComponent(query)}`} className="btn">Search all of Televore</Link>}
          </div>
        </div>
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
