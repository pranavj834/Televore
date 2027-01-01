"use client";

import Link from "@/components/shell/Link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Glow from "@/components/catalog/Glow";
import Picture from "@/components/catalog/Picture";
import Icon from "@/components/shell/Icon";
import { paletteOf } from "@/lib/design/colors";
import { chooseWide, planWall, TALL, WIDE } from "@/lib/personal/mosaic";
import type { LibraryShow } from "@/lib/personal/queries";

type Piece = { show: LibraryShow; row: number; isWide: boolean; left: number; width: number; height: number; font: number; pad: number };

let pen: CanvasRenderingContext2D | null = null;
function widthOf(text: string, font: number) {
  pen ??= document.createElement("canvas").getContext("2d")!;
  pen.font = `750 ${font}px ${getComputedStyle(document.body).fontFamily}`;
  return pen.measureText(text).width;
}

// A wall of whole pictures. The larger `sizeOf` says, the taller a show's row; `words`
// is what stands below its name. Everything glides to its new place when they change.
export default function Mosaic({ shows, sizeOf, words }: { shows: LibraryShow[]; sizeOf: (show: LibraryShow) => number; words: (show: LibraryShow) => React.ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [full, setFull] = useState(0);
  const [strips, setStrips] = useState<number[]>([]); // how high the words of each row are

  useLayoutEffect(() => {
    const measure = () => setFull(frame.current!.clientWidth);
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(frame.current!);
    return () => watcher.disconnect();
  }, []);

  const { width, rows, pieces } = useMemo(() => {
    if (full === 0) return { width: 0, rows: [], pieces: [] };
    const sorted = shows.map((show) => ({ show, size: sizeOf(show) })).sort((a, b) => b.size - a.size);
    const { width, rows } = planWall(sorted.map(({ size }) => size), full);
    const pieces: Piece[] = [];
    let from = 0;
    rows.forEach(({ count, wide, height }, row) => {
      const its = sorted.slice(from, (from += count)).map(({ show }) => show);
      const isLarge = height > 235 && width > 600;
      const font = isLarge ? 21 : width > 600 ? 17 : 15.5;
      const pad = isLarge ? 16 : width > 600 ? 13 : 10;
      // Names too long for a poster's width get a wide place if they can.
      const wides = chooseWide(its, wide, row % 2 === 1, ({ title }) => widthOf(title, font) > 1.6 * (height * TALL - 2 * pad), (show) => show.wide !== null);
      let left = 0;
      for (const show of its) {
        const isWide = wides.has(show);
        const own = height * (isWide ? WIDE : TALL);
        pieces.push({ show, row, isWide, left, width: own, height, font, pad });
        left += own;
      }
    });
    return { width, rows, pieces };
  }, [shows, sizeOf, full]);

  // The words decide how high the strip of color under a row is: measured before
  // the page is painted, and again once the font is there.
  useLayoutEffect(() => {
    const measure = () => {
      const heights = rows.map(() => 0);
      list.current!.querySelectorAll<HTMLElement>("[data-row]").forEach((element) => {
        const row = Number(element.dataset.row);
        heights[row] = Math.max(heights[row] ?? 0, element.offsetHeight);
      });
      setStrips((before) => (before.join() === heights.join() ? before : heights));
    };
    measure();
    let current = true;
    void document.fonts.ready.then(() => current && measure());
    return () => void (current = false);
  }, [rows, pieces, words]);

  const tops = rows.map((_, row) => rows.slice(0, row).reduce((sum, { height }, i) => sum + height + (strips[i] ?? 0), 0));
  const height = rows.reduce((sum, row, i) => sum + row.height + (strips[i] ?? 0), 0);

  // The first time, everything is in its place at once.
  const [glides, setGlides] = useState(false);
  useEffect(() => {
    if (full > 0) requestAnimationFrame(() => setGlides(true));
  }, [full]);

  // In the order of the shows, so that a piece stays the same element when it moves.
  const placeOf = new Map(pieces.map((piece) => [piece.show.id, piece]));
  const ordered = [...pieces].sort((a, b) => a.show.id - b.show.id);
  return (
    <div ref={frame} className="settle min-h-[60vh]">
      <ul ref={list} className="mosaic" data-still={!glides || undefined} style={{ width: width || undefined, height }}>
        {(full === 0 ? [] : ordered).map(({ show }) => {
          const { row, isWide, left, width: own, height: high, font, pad } = placeOf.get(show.id)!;
          const style = {
            ...paletteOf(show.color),
            "--w": `${own}px`, "--ph": `${high}px`, "--font": `${font}px`, "--pad": `${pad}px`,
            left, top: tops[row], width: own + 0.5, height: high + (strips[row] ?? 0) + 0.5,
          } as CSSProperties;
          return (
            <li key={show.id} data-show={show.id} className="glass-block colored" style={style}>
              <Glow src={show.glowUrl} />
              <Link href={show.href}>
                <Picture sources={isWide ? [show.wide, show.posterUrl] : [show.posterUrl, show.wide]} whole={isWide ? show.posterUrl : null} shape={isWide ? "photo" : "tall"} label={show.title} sizes={`${Math.ceil(own)}px`} eager={row < 2} />
                {show.status === "DROPPED" && (
                  <span className="chip state" title="Dropped">
                    <Icon name="stop" filled />
                    <span className="sr-only">Dropped: </span>
                  </span>
                )}
                <span className="words" data-row={row}>
                  <b>{show.title}</b>
                  <span>{words(show)}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
