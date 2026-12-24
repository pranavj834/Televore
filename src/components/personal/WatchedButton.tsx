"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";
import { plural } from "@/lib/catalog/format";
import { markWatchedAction, undoMarkWatchedAction, unmarkWatchedAction } from "@/lib/personal/actions";
import type { CatalogItem } from "@/lib/personal/queries";
import CheckIcon from "./CheckIcon";
import { save } from "./save";

const QUIET = "font-semibold text-pop underline underline-offset-2";

// Marks a show, season or episode as watched, or unmarks it. For a season or
// show, marking can be undone and unmarking asks first, since both change many
// episodes at once.
export default function WatchedButton({ item, watched, episodes }: { item: CatalogItem; watched: boolean; episodes: number }) {
  const single = item.episodeNumber !== undefined;
  const [shown, setShown] = useOptimistic(watched);
  const [, start] = useTransition();
  const saving = useRef(false); // set at once, so a double click can't save twice
  const [touched, setTouched] = useState(false); // animates the tick only after a click
  const [asking, setAsking] = useState(false);
  const [added, setAdded] = useState<number[]>([]); // what "Undo" would take back
  const [message, setMessage] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  function change(run: () => Promise<string | null>, optimistic: boolean) {
    if (saving.current) return;
    saving.current = true;
    setTouched(true);
    setAsking(false);
    setAdded([]);
    setMessage(null);
    button.current?.focus(); // what was clicked may disappear
    start(async () => {
      setShown(optimistic);
      const problem = await run();
      saving.current = false;
      start(() => setMessage(problem));
    });
  }

  const mark = () =>
    change(async () => {
      const answer = await save(() => markWatchedAction(item));
      if (!answer.ok) return answer.message;
      if (!single) start(() => setAdded(answer.added));
      return null;
    }, true);

  const unmark = () =>
    change(async () => {
      const answer = await save(() => unmarkWatchedAction(item));
      if (!answer.ok) return answer.message;
      if (answer.kept === 0) return null;
      return single
        ? "Still watched: it has entries of its own."
        : `${plural(answer.kept, "episode")} with entries stayed watched.`;
    }, false);

  const undo = () =>
    change(async () => {
      const answer = await save(() => undoMarkWatchedAction(added));
      return answer.ok ? null : answer.message;
    }, false);

  return (
    <div>
      <button
        ref={button}
        type="button"
        data-watched={shown}
        aria-expanded={shown && !single ? asking : undefined}
        onClick={() => (!shown ? mark() : single ? unmark() : !saving.current && setAsking(!asking))}
        className="flex w-full items-center justify-center gap-2 rounded-full border-2 border-ink px-5 py-2.5 font-semibold transition-colors hover:bg-paper-deep data-[watched=true]:border-pop data-[watched=true]:bg-pop data-[watched=true]:text-paper"
      >
        {shown && <CheckIcon className={touched ? "tick-in size-5" : "size-5"} />}
        {shown ? "Watched" : "Mark as watched"}
      </button>

      {asking && (
        <p className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
          Unmark {plural(episodes, "episode")}?
          <span className="flex gap-4">
            <button type="button" onClick={unmark} className={QUIET}>Unmark</button>
            <button
              type="button"
              onClick={() => {
                setAsking(false);
                button.current?.focus();
              }}
              className="font-semibold underline-offset-2 hover:underline"
            >
              Keep
            </button>
          </span>
        </p>
      )}

      <div role="status" className="text-sm">
        {added.length > 0 && (
          <p className="mt-3 flex justify-between gap-4">
            Marked {plural(added.length, "episode")}.
            <button type="button" onClick={undo} className={QUIET}>Undo</button>
          </p>
        )}
        {message && <p className="mt-3">{message}</p>}
      </div>
    </div>
  );
}
