"use client";

import Link from "@/components/shell/Link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Picture from "@/components/catalog/Picture";
import { useToast } from "@/components/shell/Toaster";
import { formatDay } from "@/lib/personal/days";
import type { DiaryEntry, DiaryItem } from "@/lib/personal/queries";
import EntryActions from "./EntryActions";
import EntryForm, { draftOf, type Draft } from "./EntryForm";
import Review from "./Review";
import Score from "./Score";
import { forget, recall, remember } from "./unfinished";

const nameOf = ({ title, detail }: DiaryEntry) => (detail ? `${title}, ${detail}` : title);
export const entryId = (id: number) => `entry-${id}`;

// What's being edited, as it was when the form was opened: by the time the form
// is brought back, the entry can be in another month.
type Editing = { entry: DiaryEntry; about: DiaryItem; draft: Draft };

// On whose page the entries are, which then goes without saying. In the Diary, none.
type PageOf = "show" | "season" | "episode";

// Lists of entries that can be edited and deleted, in the Diary and on a show's
// page. `children` gets what makes a row of an entry. `of` says whose and which
// list this is, and `path` is its address.
export function EntryLists({ of, path, items, onPageOf, deep = [], children }: {
  of: string;
  path: string;
  items: Record<string, DiaryItem>;
  onPageOf?: PageOf;
  deep?: number[]; // the entries whose long reviews are open from the start
  children: (row: (entry: DiaryEntry) => ReactNode) => ReactNode;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState<Editing | null>(() => recall<Editing>(of));
  const lists = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState<{ id: number } | null>(null); // whose form was closed last

  // Once the new list is there: the entry can have moved, and what had the focus
  // is gone with its old place.
  useEffect(() => {
    if (!closed || document.activeElement !== document.body) return;
    const edit = lists.current?.querySelector<HTMLElement>(`[data-entry="${closed.id}"] [data-edit]`);
    (edit ?? lists.current)?.focus({ preventScroll: true });
  }, [closed]);

  return (
    <div ref={lists} tabIndex={-1} className="contents">
      {children((entry) => (
        <Row
          key={entry.id}
          entry={entry}
          onPageOf={onPageOf}
          isOpen={deep.includes(entry.id)}
          onEdit={() => setEditing({ entry, about: items[entry.about], draft: draftOf(entry) })}
          onDeleted={() => toast({ text: "Entry deleted.", takeFocus: true })}
        />
      ))}
      {editing && (
        <EntryForm
          key={editing.draft.requestId}
          item={editing.about.item}
          title={nameOf(editing.entry)}
          path={path}
          initial={editing.draft}
          entries={editing.about.viewings}
          aired={editing.about.aired}
          unwatched={editing.about.unwatched}
          airDays={[editing.about.firstAired]}
          artwork={<Picture sources={[editing.entry.poster]} shape="tall" label={editing.entry.title} sizes="46px" className="w-11.5 flex-none rounded-lg" />}
          onChange={(draft) => remember<Editing>(of, { ...editing, draft })}
          onClose={(saved) => {
            forget();
            setEditing(null);
            if (saved) toast({ text: "Entry updated." });
            setClosed({ id: editing.entry.id });
          }}
        />
      )}
    </div>
  );
}

function Row({ entry, onPageOf, isOpen, onEdit, onDeleted }: { entry: DiaryEntry; onPageOf?: PageOf; isOpen: boolean; onEdit: () => void; onDeleted: () => void }) {
  const { title, detail, href, poster, isViewing, finishedOn, rewatch, rating, review } = entry;
  // One without a date still says what it is.
  const when = finishedOn ? formatDay(finishedOn) : isViewing ? "No date" : "Not logged as watched";
  const opinion = (
    <>
      <Score rating={rating} />
      {review !== null && <Review key={String(isOpen)} text={review} isOpen={isOpen} />}
    </>
  );
  const actions = <EntryActions entry={entry} about={nameOf(entry)} onEdit={onEdit} onDeleted={onDeleted} />;
  if (onPageOf === "episode") {
    return (
      <li id={entryId(entry.id)} data-entry={entry.id} className="entry bare">
        <div className="min-w-0">
          <h3 className="h3">{when}{rewatch && " · Rewatch"}</h3>
          {opinion}
        </div>
        {actions}
      </li>
    );
  }
  const isSeason = entry.about.split(" ")[2] === "null";
  const what = detail === null ? "Whole show" : onPageOf === "season" && isSeason ? "Whole season" : detail;
  return (
    <li id={entryId(entry.id)} data-entry={entry.id} className="entry">
      <Link href={href} tabIndex={-1} aria-hidden="true">
        <Picture sources={[poster]} shape="tall" label={title} sizes="62px" />
      </Link>
      <div className="min-w-0">
        <h3 className="h3 wrap-anywhere"><Link href={href}>{onPageOf ? what : title}</Link></h3>
        <p className="dim wrap-anywhere">{[!onPageOf && what, when, rewatch && "Rewatch"].filter(Boolean).join(" · ")}</p>
        {opinion}
      </div>
      {actions}
    </li>
  );
}
