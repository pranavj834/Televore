"use client";

import Form from "next/form";
import Link from "@/components/shell/Link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import Picture from "@/components/catalog/Picture";
import { MAX_QUERY_LENGTH } from "@/lib/catalog/browse";
import type { Suggestion } from "@/app/api/search/route";
import Icon from "./Icon";

const PAUSE_MS = 120; // in typing, before asking for suggestions
const SOON_MS = 200; // suggestions that take longer than this are said to be on their way
// For going back a letter without asking again. Only until the list is closed: it also says how
// much of a show they have watched.
const answers = new Map<string, Suggestion[]>();

// Finds a show from any page. While typing, the best matches appear below it;
// Enter shows all of them on the Shows page (also without JavaScript).
export default function SearchBox() {
  const router = useRouter();
  const pathname = usePathname();
  const searched = (useSearchParams().get("q") ?? "").trim().slice(0, MAX_QUERY_LENGTH);
  const inAddress = pathname === "/shows" ? searched : "";
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // The field follows the address, for example after going back.
  const [typed, setTyped] = useState(inAddress);
  const place = `${pathname}?${inAddress}`;
  const [shownFor, setShownFor] = useState(place);
  const [open, setOpen] = useState(false);
  if (shownFor !== place) {
    setShownFor(place);
    setTyped(inAddress);
    setOpen(false);
  }

  const query = typed.trim();
  const [found, setFound] = useState<{ query: string; shows: Suggestion[] } | null>(null);
  const [at, setAt] = useState(-1); // chosen with the arrow keys
  const wanted = open && query !== "";
  const [isLate, setLate] = useState(false);
  useEffect(() => {
    if (!open) answers.clear();
  }, [open]);
  const known = answers.get(query);
  if (wanted && known && found?.query !== query) {
    setFound({ query, shows: known });
    setAt(-1);
    setLate(false);
  }
  useEffect(() => {
    if (!wanted || answers.has(query)) return;
    const late = setTimeout(() => setLate(true), PAUSE_MS + SOON_MS);
    const stop = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: stop.signal })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
        .then((shows: Suggestion[]) => {
          answers.set(query, shows);
          setFound({ query, shows });
          setAt(-1);
        })
        // Without suggestions, Enter still searches, and explains what's wrong.
        .catch(() => !stop.signal.aborted && setFound(null))
        .finally(() => {
          if (stop.signal.aborted) return;
          clearTimeout(late);
          setLate(false);
        });
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      clearTimeout(late);
      setLate(false);
      stop.abort();
    };
  }, [wanted, query]);
  const shows = wanted && found ? found.shows : null;

  // "/" goes to the field, unless someone is typing somewhere already.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key !== "/" || event.ctrlKey || event.metaKey || target.closest("input, textarea, select, dialog")) return;
      event.preventDefault();
      field.current?.focus();
      field.current?.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") setOpen(false);
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && shows && shows.length > 0) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setAt((now) => (now === -1 && step === -1 ? shows.length - 1 : (now + step + shows.length) % shows.length));
    }
    if (event.key === "Enter" && shows && at >= 0) {
      event.preventDefault();
      setOpen(false);
      router.push(shows[at].href);
    }
  };

  return (
    <div
      ref={box}
      className="find"
      onBlur={(event) => !box.current?.contains(event.relatedTarget as Node | null) && setOpen(false)}
    >
      <Form action="/shows" role="search" onSubmit={() => setOpen(false)}>
        <label className="find-box" data-busy={(wanted && isLate) || undefined}>
          <Icon name="search" />
          <input
            ref={field}
            type="search"
            name="q"
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(typed !== inAddress)}
            onKeyDown={onKeyDown}
            maxLength={MAX_QUERY_LENGTH}
            placeholder="Find a show"
            aria-label="Search shows by title, character or description"
            autoComplete="off"
            role="combobox"
            aria-expanded={shows !== null}
            aria-controls={`${id}-hits`}
            aria-activedescendant={shows && at >= 0 ? `${id}-${at}` : undefined}
          />
        </label>
      </Form>
      {wanted && isLate && !shows && (
        <div className="drop" aria-hidden="true">
          {[62, 44, 53].map((width) => (
            <div key={width} className="hit coming">
              <i />
              <b style={{ width: `${width}%` }} />
            </div>
          ))}
        </div>
      )}
      {shows && (
        <div id={`${id}-hits`} className="drop" role="listbox" aria-label="Shows" tabIndex={-1}>
          {shows.map((show, i) => (
            <Link key={show.id} id={`${id}-${i}`} role="option" aria-selected={i === at} tabIndex={-1} href={show.href} onClick={() => setOpen(false)} className="hit">
              <Picture sources={[show.poster]} shape="tall" label={show.title} sizes="38px" />
              <span>
                <b>{show.title}</b>
                {show.note && <span className="dim">{show.note}</span>}
              </span>
            </Link>
          ))}
          {shows.length === 0 && <p className="dim">No shows found for “{found!.query}”.</p>}
        </div>
      )}
    </div>
  );
}
