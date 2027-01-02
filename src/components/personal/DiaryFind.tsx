"use client";

import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import { statusNow, withoutFilm } from "@/components/motion/transition";
import { cleanQuery, ONLY, searchPath, type DiarySearch, type Only } from "@/lib/personal/diaryPath";
import FindField from "./FindField";

const PAUSE_MS = 250; // in typing, before searching

// Searches the whole Diary, and narrows it down. Both are in the address, so going back
// from a show leads to what was found.
export default function DiaryFind({ search }: { search: DiarySearch }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [{ only }, choose] = useOptimistic(search);
  const [typed, setTyped] = useState(search.query);

  // The field follows the address, for example after going back. But not an answer to what
  // was typed here: by then, there can be more in the field.
  const [inAddress, setInAddress] = useState(search.query);
  const [asked, setAsked] = useState<string | null>(null);
  if (inAddress !== search.query) {
    setInAddress(search.query);
    setAsked(null);
    if (asked === null) setTyped(search.query);
  }
  useEffect(() => {
    const onBack = () => setAsked(null);
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);

  const query = cleanQuery(typed);
  const go = (next: DiarySearch, isTyping: boolean) => {
    if (next.query !== search.query) setAsked(next.query);
    // One step back leads out of the search, not through every few letters of it.
    const isSame = isTyping && next.query !== "" && search.query !== "";
    start(() => {
      choose(next);
      const navigate = () => router[isSame ? "replace" : "push"](searchPath(next), { scroll: false });
      if (isTyping) withoutFilm(navigate);
      else navigate();
    });
  };

  const isNew = query !== (asked ?? search.query);
  useEffect(() => {
    if (!isNew) return;
    const timer = setTimeout(() => {
      if (statusNow().going === null) go({ ...search, only, query }, true); // unless they're leaving
    }, query === "" ? 0 : PAUSE_MS);
    return () => clearTimeout(timer);
    // Only what's typed counts: everything else is as it is by then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew, query]);

  const toggle = (option: Only) => go({ ...search, query, only: only.includes(option) ? only.filter((other) => other !== option) : [...only, option] }, false);
  return (
    <div className="acts" role="search" aria-label="Your diary">
      <FindField label="Search your diary" value={typed} onChange={setTyped} busy={busy || isNew} />
      <div className="acts only" role="group" aria-label="Show only">
        {(Object.keys(ONLY) as Only[]).map((option) => (
          <button key={option} type="button" aria-pressed={only.includes(option)} onClick={() => toggle(option)} className="btn">{ONLY[option]}</button>
        ))}
      </div>
    </div>
  );
}
