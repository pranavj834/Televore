"use client";

import Link from "@/components/shell/Link";
import { formatMonth } from "@/lib/personal/days";
import { plural } from "@/lib/catalog/format";
import { diaryPath, ONLY, searchPath, type DiarySearch } from "@/lib/personal/diaryPath";
import type { FoundInDiary } from "@/lib/personal/queries";
import { EntryLists } from "./EntryRow";

// What a search of the Diary found, month by month. Each leads to the calendar.
export default function DiaryFound({ owner, entries, items, count, isClosest, deep, page, pages, search }: FoundInDiary & { search: DiarySearch }) {
  const { query, only } = search;
  const about = `${query === "" ? "" : ` for “${query}”`}${only.length > 0 ? ` · ${only.map((option) => ONLY[option]).join(", ")}` : ""}`;
  const months = [...Map.groupBy(entries, ({ finishedOn }) => finishedOn?.slice(0, 7) ?? null)];
  const clear = <Link href={searchPath({ query: "", only: [], month: search.month })} scroll={false} className={count === 0 ? "btn main" : "btn"}>Back to the calendar</Link>;

  return (
    <div className="found settle">
      <section className={count === 0 ? "sheet none" : "sheet"} aria-label="Entries found">
        {count > 0 ? (
          <div className="head">
            <p role="status" className="h2 wrap-anywhere">{isClosest ? `Closest ${count === 1 ? "match" : "matches"}${about}` : `${plural(count, "entry", "entries")}${about}`}</p>
            {clear}
          </div>
        ) : (
          <>
            <p role="status" className="wrap-anywhere">No entries{about}</p>
            <div className="acts">
              {query !== "" && only.length > 0 && <Link href={searchPath({ ...search, only: [] })} scroll={false} className="btn">Search all entries</Link>}
              {clear}
            </div>
          </>
        )}
        <EntryLists of={`${owner} diary`} path="/diary" items={items} deep={deep}>
          {(row) => months.map(([month, its]) => (
            <div key={month} className="when">
              <h2 className="h2">{month === null ? "Without a date" : <Link href={diaryPath(`${month}-01`)} scroll={false}>{formatMonth(`${month}-01`)}</Link>}</h2>
              <ul aria-label={month === null ? "Without a date" : formatMonth(`${month}-01`)}>{its.map(row)}</ul>
            </div>
          ))}
        </EntryLists>
        {pages > 1 && (
          <nav aria-label="Pages of entries" className="pages">
            {page > 1 && <Link rel="prev" href={searchPath(search, page - 1)} className="btn">Newer</Link>}
            <span>{page} of {pages}</span>
            {page < pages && <Link rel="next" href={searchPath(search, page + 1)} className="btn">Older</Link>}
          </nav>
        )}
      </section>
    </div>
  );
}
