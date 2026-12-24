"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatDay, formatMonth } from "@/lib/personal/days";
import type { Diary, DiaryEntry, DiaryItem } from "@/lib/personal/queries";
import EntryActions from "./EntryActions";
import EntryForm, { draftOf, type Draft } from "./EntryForm";
import Review from "./Review";
import Stars from "./Stars";
import { forget, recall, remember } from "./unfinished";

const nameOf = ({ title, detail }: DiaryEntry) => (detail ? `${title}, ${detail}` : title);
const pathOf = (page: number) => (page === 1 ? "/diary" : `/diary?page=${page}`);

// What's being edited, as it was when the form was opened: by the time the form
// is brought back, the entry can be on another page.
type Editing = { entry: DiaryEntry; about: DiaryItem; draft: Draft };

// Under a heading for each month. They're in order already.
export default function DiaryEntries({ owner, entries, items, page, pages }: Diary) {
  const of = `${owner} diary`;
  const [editing, setEditing] = useState<Editing | null>(() => recall<Editing>(of));
  const [news, setNews] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState<{ id: number } | null>(null); // whose form was closed last

  // Once the new list is there: the entry can have moved to another month, or
  // page, and what had the focus is gone with its old place.
  useEffect(() => {
    if (!closed || document.activeElement !== document.body) return;
    const edit = list.current?.querySelector<HTMLElement>(`[data-entry="${closed.id}"] [data-edit]`);
    (edit ?? list.current)?.focus({ preventScroll: true });
  }, [closed]);

  const months: { name: string; its: DiaryEntry[] }[] = [];
  for (const entry of entries) {
    const name = entry.finishedOn ? formatMonth(entry.finishedOn) : "No date";
    if (months.at(-1)?.name !== name) months.push({ name, its: [] });
    months.at(-1)!.its.push(entry);
  }

  return (
    <div ref={list} tabIndex={-1} className="focus:outline-none">
      <p role="status" className="sr-only">{news}</p>
      {months.map(({ name, its }) => (
        <section key={name} aria-label={name} className="mt-10">
          <h2 className="font-display text-2xl font-semibold">{name}</h2>
          <ol className="mt-3 divide-y divide-line border-y border-line">
            {its.map((entry) => (
              <Row
                key={entry.id}
                entry={entry}
                onEdit={() => {
                  setNews("");
                  setEditing({ entry, about: items[entry.about], draft: draftOf(entry) });
                }}
                onDeleted={() => {
                  setNews("Deleted.");
                  list.current?.focus({ preventScroll: true }); // the row, and its buttons, are gone
                }}
              />
            ))}
          </ol>
        </section>
      ))}
      {pages > 1 && (
        <nav aria-label="Diary pages" className="mt-8 flex items-center justify-between gap-4 font-semibold">
          <span className="flex-1">{page > 1 && <PageLink page={page - 1}>← Newer</PageLink>}</span>
          <span className="text-sm font-normal text-ink-soft">{page} of {pages}</span>
          <span className="flex-1 text-right">{page < pages && <PageLink page={page + 1}>Older →</PageLink>}</span>
        </nav>
      )}

      {editing && (
        <EntryForm
          key={editing.draft.requestId}
          item={editing.about.item}
          title={nameOf(editing.entry)}
          path={pathOf(page)}
          initial={editing.draft}
          entries={editing.about.viewings}
          aired={editing.about.aired}
          unwatched={editing.about.unwatched}
          airDays={[editing.about.firstAired]}
          onChange={(draft) => remember<Editing>(of, { ...editing, draft })}
          onClose={(saved) => {
            forget();
            setEditing(null);
            if (saved) setNews("Saved.");
            setClosed({ id: editing.entry.id });
          }}
        />
      )}
    </div>
  );
}

const PageLink = ({ page, children }: { page: number; children: ReactNode }) => (
  <Link href={pathOf(page)} className="hover:text-pop hover:underline">{children}</Link>
);

function Row({ entry, onEdit, onDeleted }: { entry: DiaryEntry; onEdit: () => void; onDeleted: () => void }) {
  const { title, detail, href, isViewing, finishedOn, rewatch, rating, review } = entry;
  // An undated viewing without anything else still says what it is.
  const facts = [finishedOn && formatDay(finishedOn), isViewing && !finishedOn && !rewatch && "Watched", rewatch && "Rewatch"].filter(Boolean);
  return (
    <li data-entry={entry.id} className="space-y-2 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <Link href={href} className="min-w-0 font-semibold wrap-anywhere hover:text-pop hover:underline">
          {title}
          {detail && <span className="block text-sm font-normal text-ink-soft">{detail}</span>}
        </Link>
        {facts.length > 0 && <span className="text-sm text-ink-soft">{facts.join(" · ")}</span>}
      </div>
      {rating !== null && <Stars rating={rating} />}
      {review !== null && <Review text={review} />}
      <div className="text-sm">
        <EntryActions entry={entry} about={nameOf(entry)} onEdit={onEdit} onDeleted={onDeleted} />
      </div>
    </li>
  );
}
