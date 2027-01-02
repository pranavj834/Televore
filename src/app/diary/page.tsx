import type { Metadata } from "next";
import { cookies } from "next/headers";
import LoadError from "@/components/LoadError";
import DiaryCalendar from "@/components/personal/DiaryCalendar";
import DiaryFind from "@/components/personal/DiaryFind";
import DiaryFound from "@/components/personal/DiaryFound";
import { loadForPage } from "@/lib/catalog/load";
import { TIME_ZONE, todayIn } from "@/lib/personal/days";
import { isSearching, parseDiarySearch } from "@/lib/personal/diaryPath";
import { getMyDiaryPage } from "@/lib/personal/queries";

export const metadata: Metadata = { title: "Diary | Televore", robots: { index: false } };

type Props = { searchParams: Promise<{ [key: string]: string | string[] | undefined }> };

export default async function DiaryPage({ searchParams }: Props) {
  const params = await searchParams;
  const search = parseDiarySearch(params);
  // Theirs can be another month than the server's. Going on to it only once the page is
  // there would start the transition between pages all over again.
  const timeZone = (await cookies()).get(TIME_ZONE)?.value;
  const wanted = {
    month: search.month ?? (timeZone ? todayIn(timeZone).slice(0, 7) : undefined),
    page: Number(params.page ?? 1), // checked by the queries
  };
  const context = { where: "/diary", doing: isSearching(search) ? "searching a diary" : "loading a diary", searchLength: search.query.length }; // not the search itself, which is private
  const loaded = await loadForPage(() => getMyDiaryPage(search, wanted), context);
  const shown = loaded.ok ? (loaded.data.found ?? loaded.data.diary) : null;
  return (
    <>
      <div className="head">
        <h1 className="h1">Diary</h1>
        {(isSearching(search) || (shown && !shown.isEmpty)) && <DiaryFind search={search} />}
      </div>
      {/* The keys: nothing carries over to another person. */}
      {!loaded.ok ? (
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="diary" />
      ) : loaded.data.found ? (
        <DiaryFound key={loaded.data.found.owner} {...loaded.data.found} search={search} />
      ) : (
        <DiaryCalendar key={loaded.data.diary.owner} {...loaded.data.diary} />
      )}
    </>
  );
}
