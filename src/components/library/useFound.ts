import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { cleanQuery } from "@/lib/personal/diaryPath";
import type { LibraryShow } from "@/lib/personal/queries";
import { hasTypos, matchText, prepare } from "@/lib/search/matchText";

const PAUSE_MS = 150; // in typing, before asking the server

type Found = { query: string; found: LibraryShow[]; isClosest: boolean };
type Answer = { query: string; ids: Set<number> | null; isClosest: boolean }; // null: there was none

// The shows that fit what's typed, in the order they have. Titles are compared here, at
// once. Nicknames and titles in other languages are too many to have here: for those the
// server is asked, which compares like the search of the catalog. Without it, titles do.
export function useFound(shows: LibraryShow[], typed: string): Found & { busy: boolean } {
  const query = useDeferredValue(cleanQuery(typed)); // a large wall must not hold up the typing
  const [answer, setAnswer] = useState<Answer | null>(null);
  useEffect(() => {
    if (query === "") return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/library?q=${encodeURIComponent(query)}`, { signal: stop.signal })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
        .then(({ ids, isClosest }: { ids: number[]; isClosest: boolean }) => setAnswer({ query, ids: new Set(ids), isClosest }))
        .catch(() => !stop.signal.aborted && setAnswer({ query, ids: null, isClosest: false }));
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [query]);

  const titles = useMemo(() => shows.map((show) => ({ show, text: prepare(show.title) })), [shows]);
  const its = answer?.query === query ? answer : null;
  const now = useMemo((): Found | null => {
    if (query === "") return { query, found: shows, isClosest: false };
    if (its?.ids) return { query, found: shows.filter(({ id }) => its.ids!.has(id)), isClosest: its.isClosest };
    const wanted = prepare(query);
    const ranked = wanted.plain === "" ? [] : titles.map(({ show, text }) => ({ show, rank: matchText(wanted, text).rank })).filter(({ rank }) => rank < Infinity);
    const exact = ranked.filter(({ rank }) => !hasTypos(rank));
    if (exact.length > 0) return { query, found: exact.map(({ show }) => show), isClosest: false };
    return its ? { query, found: ranked.map(({ show }) => show), isClosest: true } : null; // null: not known yet
  }, [shows, titles, query, its]);

  // Until it's known, what was there stays.
  const [last, setLast] = useState<Found>(now ?? { query: "", found: shows, isClosest: false });
  if (now && now !== last) setLast(now);
  return { ...(now ?? last), busy: now === null };
}
