"use client";

import Link from "next/link";
import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import Artwork from "@/components/catalog/Artwork";
import { setWatchlistedAction } from "@/lib/personal/actions";
import type { WatchlistShow } from "@/lib/personal/queries";
import { NothingYet } from "./PersonalPage";
import { save } from "./save";

const removeId = (showId: number) => `remove-${showId}`;

// What happened to one show: removed, or not saved. `addedAt` is when it had been
// added, if it's gone and "Undo" can bring it back.
type Notice = { show: WatchlistShow; addedAt?: string; problem?: string };

// The shows on the Watchlist. Removing one takes it away at once, and can be undone.
export default function WatchlistShows({ shows }: { shows: WatchlistShow[] }) {
  const [shown, hide] = useOptimistic(shows, (list, id: number) => list.filter((show) => show.id !== id));
  const [, start] = useTransition();
  const saving = useRef(new Set<number>()); // so a double click can't save twice
  const [notice, setNotice] = useState<Notice | null>(null); // about the last change
  const [restored, setRestored] = useState<number | null>(null);

  // "Undo" disappears when it's used: the keyboard goes on from the show.
  useEffect(() => {
    if (restored !== null) document.getElementById(removeId(restored))?.focus();
  }, [restored]);

  const remove = (show: WatchlistShow) => change(show);
  const restore = (show: WatchlistShow, addedAt: string) => change(show, addedAt);
  const change = (show: WatchlistShow, addedAt?: string) => {
    const saved = addedAt !== undefined;
    if (saving.current.has(show.id)) return;
    saving.current.add(show.id);
    setRestored(null);
    if (!saved) setNotice(null);
    start(async () => {
      if (!saved) hide(show.id);
      const answer = await save(() => setWatchlistedAction({ showId: show.id, saved, addedAt }));
      saving.current.delete(show.id);
      start(() => {
        if (!answer.ok) return setNotice({ show, addedAt, problem: answer.message });
        // If it was already gone, e.g. as an earlier answer got lost: as this page had it.
        if (!saved) return setNotice({ show, addedAt: answer.addedAt ?? show.addedAt });
        setNotice((now) => (now?.show.id === show.id ? null : now)); // not one about another show
        setRestored(show.id);
      });
    });
  };

  return (
    <>
      {shown.length === 0 ? (
        <NothingYet>Your watchlist is empty. Shows you save appear here.</NothingYet>
      ) : (
        <ul className="mt-8 grid grid-cols-2 gap-6 pb-16 sm:grid-cols-3 md:grid-cols-4">
          {shown.map((show) => (
            <li key={show.id}>
              <Link href={show.href} className="group block">
                <Artwork src={show.posterUrl} alt="" label={show.title} shape="poster" sizes="(min-width: 768px) 14rem, 45vw" className="rounded-2xl" />
                <span className="mt-2 block font-semibold wrap-anywhere group-hover:text-pop group-hover:underline">{show.title}</span>
              </Link>
              <button
                id={removeId(show.id)}
                type="button"
                onClick={() => remove(show)}
                className="py-2.5 pr-4 text-sm text-ink-soft underline-offset-2 hover:text-pop hover:underline"
              >
                Remove<span className="sr-only"> {show.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* In view wherever the page is scrolled to. */}
      <div role="status" className="pointer-events-none fixed inset-x-4 bottom-4 z-30 flex justify-center">
        {notice && (
          <p className="pointer-events-auto flex max-w-md items-center gap-4 rounded-2xl bg-ink px-5 py-3 text-sm text-paper shadow-lg shadow-ink/20">
            <span className="min-w-0 wrap-anywhere">{notice.problem ? `${notice.show.title}: ${notice.problem}` : `Removed ${notice.show.title}.`}</span>
            {notice.addedAt && ( // also when undoing failed, to try again
              <button key={notice.show.id} type="button" autoFocus onClick={() => restore(notice.show, notice.addedAt!)} className="-my-2 -mr-2 p-2 font-semibold underline underline-offset-2">
                Undo
              </button>
            )}
          </p>
        )}
      </div>
    </>
  );
}
