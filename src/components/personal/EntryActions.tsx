"use client";

import { useRef, useState, useTransition } from "react";
import Icon from "@/components/shell/Icon";
import { deleteEntryAction } from "@/lib/personal/actions";
import { formatDay } from "@/lib/personal/days";
import type { Entry } from "@/lib/personal/entry";
import { save } from "./save";

// Edit, and Delete, which asks first. For a row with class "entry". `about` names
// what the entry is about to screen readers.
export default function EntryActions({ entry, about, onEdit, onDeleted }: {
  entry: Entry;
  about: string;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const [busy, start] = useTransition();
  const deleting = useRef(false); // set at once, so a double click can't send twice
  const remove = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { isViewing, finishedOn } = entry;
  const which = `${finishedOn ? ` entry from ${formatDay(finishedOn)}` : isViewing ? " undated entry" : " rating or review"}, ${about}`;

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

  const keep = () => {
    setAsking(false);
    requestAnimationFrame(() => remove.current?.focus());
  };

  return (
    <>
      <div className="acts">
        <button type="button" data-edit onClick={onEdit} aria-label={`Edit${which}`} className="icon-btn"><Icon name="pen" /></button>
        <button ref={remove} type="button" onClick={() => setAsking(true)} aria-label={`Delete${which}`} className="icon-btn"><Icon name="bin" /></button>
      </div>
      {asking && (
        <p className="below flex flex-wrap items-center gap-2 font-semibold">
          <span className="mr-2">Delete it?</span>
          <button type="button" autoFocus onClick={doDelete} aria-disabled={busy} className="btn main">{busy ? "Deleting…" : "Delete"}</button>
          <button type="button" onClick={keep} className="btn">Keep</button>
        </p>
      )}
      {problem && <p role="alert" className="problem below">{problem}</p>}
    </>
  );
}
