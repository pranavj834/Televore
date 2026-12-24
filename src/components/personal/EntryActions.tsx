"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { deleteEntryAction } from "@/lib/personal/actions";
import { formatDay } from "@/lib/personal/days";
import type { Entry } from "@/lib/personal/entry";
import { save } from "./save";

export const QUIET = "font-semibold underline-offset-2 hover:text-pop hover:underline";

// Edit, and Delete, which asks first. `about` names what the entry is about to
// screen readers, where that isn't clear from the page.
export default function EntryActions({ entry, about = "", onEdit, onDeleted, children }: {
  entry: Entry;
  about?: string;
  onEdit: () => void;
  onDeleted: () => void;
  children?: ReactNode; // more buttons, before these
}) {
  const [, start] = useTransition();
  const deleting = useRef(false);
  const remove = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { isViewing, finishedOn } = entry;
  const which = `${finishedOn ? ` entry from ${formatDay(finishedOn)}` : isViewing ? " undated entry" : " rating or review"}${about && `, ${about}`}`;

  const doDelete = () => {
    if (deleting.current) return;
    deleting.current = true;
    setProblem(null);
    start(async () => {
      const answer = await save(() => deleteEntryAction(entry.id));
      deleting.current = false;
      start(() => {
        setAsking(false);
        if (answer.ok) onDeleted();
        else setProblem(answer.message);
      });
    });
  };

  return (
    <>
      <p className="flex gap-4 text-ink-soft">
        {children}
        <button type="button" data-edit onClick={onEdit} className={QUIET}>
          Edit<span className="sr-only">{which}</span>
        </button>
        {asking ? (
          <span className="flex gap-4">
            Delete it?
            <button type="button" autoFocus onClick={doDelete} className="font-semibold text-pop underline underline-offset-2">Delete</button>
            <button
              type="button"
              onClick={() => {
                setAsking(false);
                requestAnimationFrame(() => remove.current?.focus());
              }}
              className={QUIET}
            >
              Keep
            </button>
          </span>
        ) : (
          <button ref={remove} type="button" onClick={() => setAsking(true)} className={QUIET}>
            Delete<span className="sr-only">{which}</span>
          </button>
        )}
      </p>
      {problem && <p role="alert" className="text-pop">{problem}</p>}
    </>
  );
}
