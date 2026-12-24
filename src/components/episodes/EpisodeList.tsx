"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Artwork from "@/components/catalog/Artwork";
import EpisodeTick from "@/components/personal/EpisodeTick";
import type { EpisodeItem } from "@/lib/catalog/episodeItems";
import EpisodePreview, { type SpoilerOptions } from "./EpisodePreview";
import { placePreview, type Placement } from "./placePreview";

// How long the pointer must rest on an episode before its preview appears, so
// that previews don't flash up while the mouse passes over the list.
const HOVER_DELAY_MS = 450;
// Moving straight to the next episode keeps a preview open: this is how long
// the pointer may be between rows.
const CLOSE_DELAY_MS = 120;

// "hover": opened by resting the mouse on the episode; disappears when it moves
// away. "button": opened with the preview button, for keyboard and touch
// users; stays until closed with the button, Escape or a tap elsewhere.
type Open = { key: string; via: "hover" | "button" };

// Which episodes someone has watched (their keys). Without it, there are no ticks.
export type Marks = { showId: number; watched: string[] };

// A list of episodes, each linking to its page, with previews.
export default function EpisodeList({
  episodes,
  currentKey,
  withStills = false,
  spoilers,
  marks,
}: {
  episodes: EpisodeItem[];
  currentKey?: string;
  withStills?: boolean;
  spoilers?: SpoilerOptions;
  marks?: Marks;
}) {
  const [tickProblem, setTickProblem] = useState<{ key: string; message: string } | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const openRef = useRef<Open | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const listRef = useRef<HTMLOListElement>(null);

  const show = useCallback((next: Open | null) => {
    clearTimeout(timer.current);
    openRef.current = next;
    setOpen(next);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  // A preview opened with its button closes with Escape or a tap elsewhere.
  useEffect(() => {
    if (open === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const button = listRef.current?.querySelector<HTMLButtonElement>(
        `[data-preview-button="${open.key}"]`,
      );
      show(null);
      if (open.via === "button") button?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      const row = listRef.current?.querySelector(`[data-episode="${open.key}"]`);
      const preview = document.getElementById(`preview-${open.key}`);
      if (open.via === "button" && !row?.contains(target) && !preview?.contains(target)) show(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, show]);

  const onEnter = (event: React.PointerEvent, key: string) => {
    // Touch has no hover: a tap opens the episode instead.
    if (event.pointerType === "touch" || openRef.current?.via === "button") return;
    clearTimeout(timer.current);
    if (openRef.current?.key === key) return;
    // Already showing a preview: switch at once, as the visitor is browsing.
    const delay = openRef.current ? 0 : HOVER_DELAY_MS;
    timer.current = setTimeout(() => show({ key, via: "hover" }), delay);
  };

  const onLeave = () => {
    if (openRef.current?.via === "button") return;
    clearTimeout(timer.current);
    if (openRef.current) timer.current = setTimeout(() => show(null), CLOSE_DELAY_MS);
  };

  return (
    <ol ref={listRef} className="divide-y divide-line/80">
      {episodes.map((episode) => {
        const isOpen = open?.key === episode.key;
        const isCurrent = episode.key === currentKey;
        const previewId = `preview-${episode.key}`;
        const details = [
          episode.airDate && `${episode.upcoming ? "Airs" : ""} ${episode.airDate}`.trim(),
          episode.runtime,
        ].filter(Boolean);

        return (
          <li
            key={episode.key}
            data-episode={episode.key}
            onPointerEnter={(event) => onEnter(event, episode.key)}
            onPointerLeave={onLeave}
            className="group flex flex-wrap items-center gap-x-1"
          >
            <Link
              href={episode.href}
              aria-current={isCurrent ? "page" : undefined}
              className={`flex w-0 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-3 sm:gap-4 sm:px-3 transition-colors hover:bg-paper-deep aria-[current=page]:bg-pop-soft ${
                withStills ? "py-3" : "py-2.5"
              }`}
            >
              {withStills && (
                <Artwork
                  src={episode.imageUrl}
                  alt=""
                  label={episode.code}
                  shape="still"
                  sizes="128px"
                  className={`shrink-0 rounded-lg sm:w-32 ${marks ? "w-18" : "w-24"}`} // smaller beside a tick
                />
              )}
              <span
                aria-hidden="true"
                // Beside a still on a phone, the number moves in front of the
                // title to leave the title more room.
                className={`w-7 shrink-0 text-right font-display text-xl text-pop italic tabular-nums ${
                  withStills ? "hidden sm:block" : ""
                }`}
              >
                {episode.episodeNumber}
              </span>
              <span className="min-w-0 flex-1">
                <span className="sr-only">Episode {episode.episodeNumber}: </span>
                <span className="block truncate font-medium group-hover:text-pop">
                  {withStills && (
                    <span aria-hidden="true" className="mr-1.5 font-display text-pop italic sm:hidden">
                      {episode.episodeNumber}
                    </span>
                  )}
                  {episode.title}
                </span>
                {details.length > 0 && (
                  <span className="block text-sm text-ink-soft">{details.join(" · ")}</span>
                )}
              </span>
            </Link>

            <button
              type="button"
              data-preview-button={episode.key}
              aria-expanded={isOpen && open.via === "button"}
              aria-controls={isOpen ? previewId : undefined}
              aria-label={`Preview episode ${episode.episodeNumber}, ${episode.title}`}
              onClick={() =>
                show(isOpen && open.via === "button" ? null : { key: episode.key, via: "button" })
              }
              className="grid size-9 shrink-0 place-items-center rounded-full text-ink-soft transition hover:bg-paper-deep hover:text-ink aria-expanded:bg-ink aria-expanded:text-paper"
            >
              <EyeIcon />
            </button>

            {marks &&
              (episode.upcoming ? (
                <span className="size-9 shrink-0" /> // keeps the row in line with the others
              ) : (
                <EpisodeTick
                  showId={marks.showId}
                  episode={episode}
                  watched={marks.watched.includes(episode.key)}
                  onProblem={(message) => setTickProblem(message === null ? null : { key: episode.key, message })}
                />
              ))}
            {tickProblem?.key === episode.key && (
              <p role="alert" className="w-full px-3 pb-3 text-sm text-pop">
                {tickProblem.message}
              </p>
            )}

            {isOpen && (
              <FloatingPreview
                id={previewId}
                anchorKey={episode.key}
                listRef={listRef}
                interactive={open.via === "button"}
              >
                <EpisodePreview
                  episode={episode}
                  spoilers={spoilers}
                  footer={
                    open.via === "button" ? (
                      <div className="flex flex-wrap gap-2 pt-2">
                        {!isCurrent && (
                          <Link
                            href={episode.href}
                            className="rounded-full bg-paper px-4 py-1.5 text-sm font-semibold text-ink hover:bg-sun"
                          >
                            Open episode
                          </Link>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            show(null);
                            listRef.current
                              ?.querySelector<HTMLButtonElement>(`[data-preview-button="${episode.key}"]`)
                              ?.focus();
                          }}
                          className="rounded-full px-4 py-1.5 text-sm font-semibold text-paper ring-1 ring-paper/40 hover:bg-paper/10"
                        >
                          Close
                        </button>
                      </div>
                    ) : undefined
                  }
                />
              </FloatingPreview>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// Places the preview next to its episode on screen, without moving anything
// else on the page, and keeps it there while the page scrolls. It is drawn at
// the end of the page, outside the list, so that nothing in the list (such as
// an animation or a box that hides overflowing content) can move or cut it.
// A preview opened with its button takes the keyboard focus, so it is found
// at once with a keyboard or screen reader; closing it returns the focus.
function FloatingPreview({
  id,
  anchorKey,
  listRef,
  interactive,
  children,
}: {
  id: string;
  anchorKey: string;
  listRef: React.RefObject<HTMLOListElement | null>;
  interactive: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);

  useEffect(() => {
    if (interactive) ref.current?.focus();
  }, [interactive]);

  useLayoutEffect(() => {
    let frame = 0;
    const update = () => {
      const anchor = listRef.current?.querySelector(`[data-episode="${anchorKey}"]`);
      const preview = ref.current;
      if (!anchor || !preview) return;
      setPlacement(
        placePreview(
          anchor.getBoundingClientRect(),
          { width: preview.offsetWidth, height: preview.offsetHeight },
          { width: document.documentElement.clientWidth, height: window.innerHeight },
        ),
      );
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    const resize = new ResizeObserver(schedule);
    if (ref.current) resize.observe(ref.current);
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [anchorKey, listRef]);

  return createPortal(
    <div
      id={id}
      ref={ref}
      tabIndex={interactive ? -1 : undefined}
      // A hover preview repeats what the preview button offers, so screen
      // readers skip it; one opened with the button is announced as a region.
      role={interactive ? "region" : undefined}
      aria-label={interactive ? "Episode preview" : undefined}
      aria-hidden={interactive ? undefined : true}
      data-side={placement?.side}
      className={`episode-preview outline-none ${interactive ? "" : "pointer-events-none"}`}
      style={{
        left: placement?.left ?? 0,
        top: placement?.top ?? 0,
        visibility: placement ? "visible" : "hidden",
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

function EyeIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
