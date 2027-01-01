import type { Metadata } from "next";
import { cookies } from "next/headers";
import LoadError from "@/components/LoadError";
import DiaryCalendar from "@/components/personal/DiaryCalendar";
import { loadForPage } from "@/lib/catalog/load";
import { isMonth, TIME_ZONE, todayIn } from "@/lib/personal/days";
import { getMyDiary } from "@/lib/personal/queries";

export const metadata: Metadata = { title: "Diary | Televore", robots: { index: false } };

type Props = { searchParams: Promise<{ month?: string | string[]; page?: string | string[] }> };

export default async function DiaryPage({ searchParams }: Props) {
  const { month, page } = await searchParams;
  // Theirs can be another month than the server's. Going on to it only once the page is
  // there would start the transition between pages all over again.
  const timeZone = (await cookies()).get(TIME_ZONE)?.value;
  const wanted = {
    month: typeof month === "string" && isMonth(month) ? month : timeZone ? todayIn(timeZone).slice(0, 7) : undefined,
    page: Number(page ?? 1), // checked by getMyDiary
  };
  const loaded = await loadForPage(() => getMyDiary(wanted), { where: "/diary", doing: "loading a diary" });
  return (
    <>
      <div className="head"><h1 className="h1">Diary</h1></div>
      {loaded.ok ? (
        // The key: nothing carries over to another person.
        <DiaryCalendar key={loaded.data.owner} {...loaded.data} />
      ) : (
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="diary" />
      )}
    </>
  );
}
