"use client";

import { useRef, useState, useTransition } from "react";
import { plural } from "@/lib/catalog/format";
import { deleteEntryAction } from "@/lib/personal/actions";
import { formatDay, localToday, type Day } from "@/lib/personal/days";
import { isRewatch, type Entry } from "@/lib/personal/entry";
import type { CatalogItem } from "@/lib/personal/queries";
import EntryForm, { draftOf, newDraft, type Draft } from "./EntryForm";
import { save } from "./save";
import Stars from "./Stars";

const QUIET = "font-semibold underline-offset-2 hover:text-pop hover:underline";
const FEW = 3; // shown at first

// An unfinished form, kept until this tab leaves the site, in case the page
// takes the form away: for example if the database is briefly unavailable, or
// the session ends. `of` says whose it is, and where. Never sent anywhere.
let unfinished: { of: string; draft: Draft } | null = null;

// Someone's own entries about a show, season or episode, and adding more.
export default function Entries({ item, title, path, owner, entries, available, aired, unwatched, airDays }: {
  item: CatalogItem;
  title: string;
  path: string;
  owner: string;
  entries: Entry[];
  available: boolean; // it's out
  aired: number; // how many episodes
  unwatched: boolean; // there's something left to mark as watched
  airDays: (Day | null)[];
}) {
  const of = `${owner} ${path}`;
  const [form, setForm] = useState<Draft | null>(() => (unfinished?.of === of ? unfinished.draft : null));
  const [all, setAll] = useState(false);
  const [news, setNews] = useState("");
  const log = useRef<HTMLButtonElement>(null);

  const open = (draft: Draft) => {
    setNews("");
    setForm(draft);
  };

  return (
    <>
      {available && (
        <button
          ref={log}
          type="button"
          data-log
          onClick={() => open(newDraft({ finishedOn: localToday() }))}
          className="w-full rounded-full bg-ink px-5 py-2.5 font-semibold text-paper transition-colors hover:bg-pop"
        >
          Log it
        </button>
      )}
      <p role="status" className="sr-only">{news}</p>

      {entries.length > 0 && (
        <ul aria-label="Your entries" className="divide-y divide-line border-t border-line">
          {(all ? entries : entries.slice(0, FEW)).map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              rewatch={isRewatch(entry, entries)}
              onEdit={() => open(draftOf(entry))}
              onDeleted={() => {
                setNews("Deleted.");
                log.current?.focus(); // the row, and its buttons, are gone
              }}
            />
          ))}
        </ul>
      )}
      {entries.length > FEW && (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={QUIET}>
          {all ? "Show fewer" : `Show all ${plural(entries.length, "entry", "entries")}`}
        </button>
      )}

      {form && (
        <EntryForm
          key={form.requestId}
          item={item}
          title={title}
          path={path}
          initial={form}
          entries={entries}
          aired={aired}
          unwatched={unwatched}
          airDays={airDays}
          onChange={(draft) => (unfinished = { of, draft })}
          onClose={(saved) => {
            unfinished = null;
            setForm(null);
            if (saved) setNews("Saved.");
            // What was clicked can be gone by now.
            requestAnimationFrame(() => document.activeElement === document.body && log.current?.focus());
          }}
        />
      )}
    </>
  );
}

function EntryRow({ entry, rewatch, onEdit, onDeleted }: { entry: Entry; rewatch: boolean; onEdit: () => void; onDeleted: () => void }) {
  const [, start] = useTransition();
  const deleting = useRef(false);
  const remove = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [whole, setWhole] = useState(false);
  const { isViewing, finishedOn, rating, review } = entry;
  const long = review !== null && (review.length > 240 || review.split("\n").length > 6);
  const which = finishedOn ? ` entry from ${formatDay(finishedOn)}` : isViewing ? " undated entry" : " rating or review";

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
    <li data-entry={entry.id} className="space-y-1.5 py-3">
      {isViewing && (
        <p className="font-medium text-ink">
          {finishedOn ? formatDay(finishedOn) : "No date"}
          {rewatch && <span className="font-normal text-ink-soft"> · Rewatch</span>}
        </p>
      )}
      {rating !== null && <Stars rating={rating} />}
      {review !== null && (
        <p className={`wrap-anywhere whitespace-pre-line text-ink ${long && !whole ? "line-clamp-6" : ""}`}>{review}</p>
      )}
      <p className="flex gap-4 text-ink-soft">
        {long && (
          <button type="button" aria-expanded={whole} onClick={() => setWhole(!whole)} className={QUIET}>
            {whole ? "Less" : "More"}
          </button>
        )}
        <button type="button" onClick={onEdit} className={QUIET}>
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
    </li>
  );
}
