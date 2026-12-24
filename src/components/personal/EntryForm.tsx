"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { FormAlert } from "@/components/auth/fields";
import { signInPath } from "@/lib/auth/rules";
import { plural } from "@/lib/catalog/format";
import { addEntryAction, editEntryAction } from "@/lib/personal/actions";
import { localToday, rangeFor, type Day } from "@/lib/personal/days";
import { cleanReview, hasEarlierViewing, REVIEW_LENGTH, reviewLength, type Dated, type Entry } from "@/lib/personal/entry";
import type { CatalogItem } from "@/lib/personal/queries";
import { parseRating } from "@/lib/personal/rating";
import DateField from "./DateField";
import RatingField from "./RatingField";
import { save } from "./save";

// What's in the form. `entry` is the one being edited, if any. `requestId`
// belongs to the form, so sending it twice doesn't add two entries.
export type Draft = {
  entry: Entry | null;
  requestId: string;
  isViewing: boolean;
  finishedOn: Day | null; // kept while it isn't a viewing, in case it becomes one again
  saidRewatch: boolean;
  markWatched: boolean;
  rating: string; // as typed
  review: string;
};

export const newDraft = (values: Partial<Draft> = {}): Draft => ({
  entry: null, requestId: crypto.randomUUID(), isViewing: true, finishedOn: null, saidRewatch: false, markWatched: false,
  rating: "", review: "", ...values,
});
export const draftOf = (entry: Entry): Draft =>
  newDraft({ entry, isViewing: entry.isViewing, finishedOn: entry.finishedOn, saidRewatch: entry.saidRewatch, rating: entry.rating ?? "", review: entry.review ?? "" });

// The form for an entry: in the middle of the screen, or at the bottom of a
// phone's. Whatever goes wrong, it stays open with everything still in it.
export default function EntryForm({ item, title, path, initial, entries, aired, unwatched, airDays, onChange, onClose }: {
  item: CatalogItem;
  title: string;
  path: string;
  initial: Draft;
  entries: Dated[]; // all those about the same item
  aired: number;
  unwatched: boolean;
  airDays: (Day | null)[];
  onChange: (draft: Draft) => void;
  onClose: (saved: boolean) => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const done = useRef(false); // closed by us
  const pressedOutside = useRef(false);
  const saving = useRef(false); // set at once, so a double click can't save twice
  const [busy, start] = useTransition();
  const [draft, setDraft] = useState(initial);
  const [today] = useState(() => localToday());
  const [problem, setProblem] = useState<{ message: string; signedOut?: boolean } | null>(null);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
    return () => element.close();
  }, []);

  const set = (values: Partial<Draft>) => {
    const next = { ...draft, ...values };
    setDraft(next);
    onChange(next);
    setProblem(null);
    setAsking(false);
  };

  function close(saved: boolean) {
    done.current = true;
    dialog.current?.close(); // gives the focus back to where it was
    onClose(saved);
  }
  // Asks only if something written would be lost.
  function cancel() {
    if (saving.current) return;
    if (cleanReview(draft.review) !== (draft.entry?.review ?? null)) setAsking(true);
    else close(false);
  }

  const single = item.episodeNumber !== undefined;
  const { isViewing } = draft;
  const finishedOn = isViewing ? draft.finishedOn : null;
  // A viewing after another one is a rewatch, whatever they say.
  const surelyRewatch = hasEarlierViewing({ id: draft.entry?.id ?? Infinity, finishedOn }, entries);
  // Not where the entry already says what was watched: an episode's viewing, or
  // a date to go by.
  const canMark = unwatched && (!isViewing || (!single && finishedOn === null));
  const review = cleanReview(draft.review);
  const excess = reviewLength(review ?? "") - REVIEW_LENGTH;
  const rating = parseRating(draft.rating);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving.current) return;
    setAsking(false);
    if (!rating.ok) return dialog.current?.querySelector<HTMLInputElement>("input[name=rating]")?.focus();
    if (excess > 0) return dialog.current?.querySelector("textarea")?.focus();
    if (!isViewing && rating.rating === null && !review) return setProblem({ message: "Add a rating or a review." });

    saving.current = true;
    setProblem(null);
    const { entry, requestId } = draft;
    const content = {
      isViewing, finishedOn, isRewatch: isViewing && draft.saidRewatch, markWatched: canMark && draft.markWatched,
      rating: draft.rating, review: draft.review,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    start(async () => {
      const answer = await save(() =>
        entry ? editEntryAction({ id: entry.id, version: entry.version, content }) : addEntryAction({ item, requestId, content }),
      );
      saving.current = false;
      start(() => (answer.ok ? close(true) : setProblem(answer)));
    });
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        cancel();
      }}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
      // Browsers can insist on closing it, such as with a phone's back gesture.
      onClose={() => {
        if (done.current || !dialog.current?.isConnected || dialog.current.open) return;
        dialog.current.showModal();
        cancel();
      }}
      // A click outside, but not one that began by selecting text inside.
      onPointerDown={(event) => (pressedOutside.current = event.target === dialog.current)}
      onClick={(event) => pressedOutside.current && event.target === dialog.current && cancel()}
      className="entry-form mx-auto mt-auto mb-0 max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-3xl bg-paper text-ink shadow-2xl sm:m-auto sm:w-md sm:rounded-3xl"
    >
      <form onSubmit={submit} noValidate className="space-y-5 p-6">
        <div>
          <p className="eyebrow">{draft.entry ? "Edit entry" : "New entry"}</p>
          <h2 id={`${id}-title`} className="mt-1 font-display text-2xl leading-tight font-semibold wrap-anywhere">{title}</h2>
        </div>

        <div className="space-y-4">
          <div role="radiogroup" aria-label="What to save" className="grid grid-cols-2 rounded-full border border-line bg-white p-1 text-center text-sm font-semibold">
            {[true, false].map((viewing) => (
              <label key={String(viewing)} className="cursor-pointer rounded-full px-2 py-1.5 transition-colors hover:text-pop has-checked:bg-ink has-checked:text-paper has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-pop">
                <input
                  type="radio"
                  name="kind"
                  value={viewing ? "viewing" : "opinion"}
                  checked={isViewing === viewing}
                  onChange={() => set({ isViewing: viewing })}
                  className="sr-only"
                />
                {viewing ? "I watched it" : "Just rate or review"}
              </label>
            ))}
          </div>
          {isViewing && (
            <>
              <DateField value={finishedOn} range={rangeFor(airDays, today)} onChange={(day) => set({ finishedOn: day })} />
              <Checkbox name="rewatch" checked={surelyRewatch || draft.saidRewatch} disabled={surelyRewatch} onChange={(saidRewatch) => set({ saidRewatch })}>
                Rewatch
              </Checkbox>
            </>
          )}
          {canMark && (
            <Checkbox name="mark" checked={draft.markWatched} onChange={(markWatched) => set({ markWatched })}>
              {single ? "Mark as watched" : `Mark ${aired === 1 ? "the aired episode" : `all ${plural(aired, "aired episode")}`} as watched`}
            </Checkbox>
          )}
        </div>

        <RatingField value={draft.rating} onChange={(typed) => set({ rating: typed })} />

        <div>
          <label htmlFor={`${id}-review`} className="text-sm font-semibold">Review</label>
          <textarea
            id={`${id}-review`}
            name="review"
            rows={4}
            value={draft.review}
            onChange={(event) => set({ review: event.target.value })}
            placeholder="Spoilers welcome. It’s just you here."
            aria-invalid={excess > 0 || undefined}
            aria-describedby={`${id}-length`}
            className="mt-1.5 block field-sizing-content max-h-72 min-h-28 w-full rounded-xl border border-line bg-white px-4 py-2.5 placeholder:text-ink-soft/70 hover:border-ink-soft/60 focus:border-ink focus:outline-2 focus:outline-offset-2 focus:outline-pop aria-invalid:border-pop"
          />
          <p id={`${id}-length`} role="status" className="text-sm font-medium text-pop">
            {excess > 0 && `${plural(excess, "character")} too long.`}
          </p>
        </div>

        {problem && (
          <FormAlert>
            {problem.message}
            {problem.signedOut && (
              <>
                {" "}
                {/* In another tab: this one keeps what was written. */}
                <a href={signInPath(path)} target="_blank" className="font-semibold text-pop underline underline-offset-2">
                  Sign in<span className="sr-only"> (opens a new tab)</span>
                </a>
              </>
            )}
          </FormAlert>
        )}

        {asking ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-medium">Discard what you wrote?</span>
            <span className="flex gap-5 font-semibold">
              <button type="button" onClick={() => close(false)} className="text-pop underline underline-offset-2">Discard</button>
              <button type="button" onClick={() => setAsking(false)} className="underline-offset-2 hover:underline">Keep writing</button>
            </span>
          </div>
        ) : (
          <div className="flex items-center justify-end gap-5">
            <button type="button" onClick={cancel} className="font-semibold underline-offset-2 hover:underline">Cancel</button>
            <button
              type="submit"
              aria-disabled={busy}
              aria-busy={busy || undefined}
              className="rounded-full bg-ink px-7 py-2.5 font-semibold text-paper transition-colors hover:bg-pop aria-disabled:cursor-wait aria-disabled:bg-ink/60"
            >
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        )}
      </form>
    </dialog>
  );
}

function Checkbox({ name, checked, disabled, onChange, children }: {
  name: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex w-fit items-center gap-2 text-sm font-medium has-disabled:text-ink-soft">
      <input
        type="checkbox"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 accent-pop"
      />
      {children}
    </label>
  );
}
