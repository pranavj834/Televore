"use client";

import { useOptimistic, useRef, useState } from "react";
import { useChange, useUndoMarks } from "@/components/personal/useChange";
import { sparks } from "@/components/personal/sparks";
import Icon from "@/components/shell/Icon";
import { useToast } from "@/components/shell/Toaster";
import { plural } from "@/lib/catalog/format";
import { markWatchedAction, unmarkWatchedAction } from "@/lib/personal/actions";
import type { CatalogItem } from "@/lib/personal/queries";

// Marks a season or a whole show as watched, or unmarks it. Marking can be undone
// and unmarking asks first, since both change many episodes at once. `onChange`
// shows it in the page around it.
export default function MarkMany({ item, name, watched, episodes, main = false, onChange }: {
  item: CatalogItem;
  name: string; // "season 2"
  watched: boolean;
  episodes: number;
  main?: boolean;
  onChange?: (watched: boolean) => void;
}) {
  const toast = useToast();
  const change = useChange();
  const undo = useUndoMarks();
  const [shown, setShown] = useOptimistic(watched);
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const title = name[0].toUpperCase() + name.slice(1);
  const show = (next: boolean) => {
    setShown(next);
    onChange?.(next);
  };

  const mark = () => {
    sparks(button.current!);
    change("mark", () => markWatchedAction(item), {
      now: () => show(true),
      done: ({ added }) => toast({ text: `${title} marked as watched.`, action: added.length > 0 ? undo(added) : undefined }),
    });
  };
  const unmark = () => {
    const started = change("mark", () => unmarkWatchedAction(item), {
      now: () => show(false),
      done: ({ kept }) => toast({ text: kept > 0 ? `${plural(kept, "logged episode")} stayed watched.` : `${title} marked as not watched.` }),
    });
    if (!started) return; // still marking them: the question stays
    setAsking(false);
    button.current?.focus(); // what was clicked disappears
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        data-mark={item.seasonNumber === undefined ? "show" : "season"}
        aria-pressed={shown}
        aria-expanded={shown ? asking : undefined}
        onClick={() => (shown ? setAsking(!asking) : mark())}
        className={main ? "btn main" : "btn"}
      >
        {(shown || main) && <Icon name="check" />}
        {shown ? `${title} watched` : `Mark ${name} as watched`}
      </button>
      {asking && (
        <span className="acts font-semibold">
          Unmark {plural(episodes, "episode")}?
          <button type="button" onClick={unmark} className="btn">Unmark</button>
          <button
            type="button"
            onClick={() => {
              setAsking(false);
              button.current?.focus();
            }}
            className="btn"
          >
            Keep
          </button>
        </span>
      )}
    </>
  );
}
