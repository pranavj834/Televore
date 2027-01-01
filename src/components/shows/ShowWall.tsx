"use client";

import Link from "@/components/shell/Link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import Glow from "@/components/catalog/Glow";
import PageColors from "@/components/catalog/PageColors";
import Picture from "@/components/catalog/Picture";
import WatchlistButton from "@/components/personal/WatchlistButton";
import { plural } from "@/lib/catalog/format";
import { blockOf, paletteOf, type Color } from "@/lib/design/colors";

export type WallShow = {
  id: number;
  title: string;
  href: string;
  posterUrl: string | null;
  glowUrl: string | null;
  wide: string | null;
  color: Color;
  origin: string; // "2008–2013 · AMC"
  genres: string;
  description: string | null;
  size: string; // "5 seasons · 62 episodes"
  rating: string | null; // TVmaze's
  watched: number; // by whoever is signed in
  aired: number;
  reason?: string; // why it was found
};

const REST_MS = 130;

// Posters on the right, and on the left everything about the one the mouse rests
// on, which also colors the page. Passing over others on the way there doesn't.
// `saved` are the ones on the Watchlist; null if there's none to show.
export default function ShowWall({ shows, saved }: { shows: WallShow[]; saved: number[] | null }) {
  const [shownId, setShownId] = useState(shows[0].id);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(rest.current), []);
  const shown = shows.find(({ id }) => id === shownId) ?? shows[0];

  return (
    <div className="browse">
      <PageColors color={shown.color} page="shows" />
      <aside className="peek glass-block colored on-color settle" aria-label="Preview" data-show={shown.id} style={paletteOf(shown.color)}>
        <Preview key={shown.id} show={shown} saved={saved?.includes(shown.id)} />
      </aside>
      <ul className="wall" aria-label="Shows">
        {shows.map((show, i) => (
          <li
            key={show.id}
            data-show={show.id}
            className={show === shown ? "on" : ""}
            style={{ "--melt": blockOf(show.color) } as CSSProperties}
            onPointerEnter={(event) => {
              if (event.pointerType !== "mouse") return;
              clearTimeout(rest.current);
              rest.current = setTimeout(() => setShownId(show.id), REST_MS);
            }}
            onPointerLeave={() => clearTimeout(rest.current)}
            onFocus={(event) => event.target.matches(":focus-visible") && setShownId(show.id)}
          >
            <Link href={show.href}>
              <Picture sources={[show.posterUrl]} shape="tall" label={show.title} sizes="(max-width: 760px) 46vw, 190px" eager={i < 12} />
              <b title={show.title}>{show.title}</b>
              {show.reason && <span className="why">{show.reason}</span>}
            </Link>
            {saved && <WatchlistButton compact showId={show.id} title={show.title} saved={saved.includes(show.id)} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Preview({ show, saved }: { show: WallShow; saved?: boolean }) {
  const { id, title, href, posterUrl, glowUrl, wide, origin, genres, description, size, rating, watched, aired } = show;
  return (
    <>
      <Glow src={glowUrl} />
      <Picture sources={[wide, posterUrl]} whole={posterUrl} shape="photo" label={title} sizes="400px" eager />
      <div className="in cut-top">
        <h2 className={title.length > 22 ? "long" : ""}>{title}</h2>
        <p className="meta">{origin}{genres && <><br />{genres}</>}</p>
        {description && <p className="desc">{description}</p>}
        <p className="meta">{[size, rating && `${rating} on TVmaze`].filter(Boolean).join(" · ")}</p>
        {watched > 0 && <p className="meta">{watched === aired ? `You’ve watched all ${plural(aired, "episode")} that are out` : `You’ve watched ${watched} of ${aired}`}</p>}
        <div className="acts">
          <Link href={href} className="btn main">Open</Link>
          {saved !== undefined && <WatchlistButton inList showId={id} title={title} saved={saved} />}
        </div>
      </div>
    </>
  );
}
