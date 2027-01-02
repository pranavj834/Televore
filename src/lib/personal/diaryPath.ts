import { MAX_QUERY_LENGTH } from "@/lib/catalog/browse";
import { isMonth, type Day, type Month } from "./days";

// The Diary, opened where an entry with this date is.
export const diaryPath = (finishedOn: Day | null) => (finishedOn === null ? "/diary" : `/diary?month=${finishedOn.slice(0, 7)}`);

// What the Diary can be narrowed to. Several go together: rated rewatches.
export const ONLY = { rated: "Rated", reviewed: "Reviewed", rewatches: "Rewatches", undated: "Undated" };
export type Only = keyof typeof ONLY;

// A search of the whole Diary. `month` is the one to go back to afterwards.
export type DiarySearch = { query: string; only: Only[]; month: Month | null };
export const isSearching = ({ query, only }: DiarySearch) => query !== "" || only.length > 0;

export function searchPath({ query, only, month }: DiarySearch, page = 1) {
  const params = new URLSearchParams({
    ...(query && { q: query }), ...(only.length > 0 && { only: only.join(" ") }), ...(month && { month }), ...(page > 1 && { page: String(page) }),
  });
  return params.size > 0 ? `/diary?${params}` : "/diary";
}

// From the address, where anything can stand.
type Params = { [key: string]: string | string[] | undefined };
export const cleanQuery = (typed: string) => typed.replaceAll("\0", "").trim().slice(0, MAX_QUERY_LENGTH).replace(/\p{Surrogate}/gu, "").trim(); // half an emoji, if the limit cut one
export function parseDiarySearch({ q, only, month }: Params): DiarySearch {
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
  const words = first(only).split(/\s+/);
  return {
    query: cleanQuery(first(q)),
    only: (Object.keys(ONLY) as Only[]).filter((option) => words.includes(option)),
    month: typeof month === "string" && isMonth(month) ? month : null,
  };
}
