import type { Metadata } from "next";
import LoadError from "@/components/LoadError";
import DiaryEntries from "@/components/personal/DiaryEntries";
import PersonalPage, { NothingYet } from "@/components/personal/PersonalPage";
import { loadForPage } from "@/lib/catalog/load";
import { getMyDiary } from "@/lib/personal/queries";

export const metadata: Metadata = { title: "Diary | Afterwatch", robots: { index: false } };

export default async function DiaryPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const wanted = Number((await searchParams).page ?? 1); // checked by getMyDiary
  const loaded = await loadForPage(() => getMyDiary(wanted), { where: "/diary", doing: "loading a diary" });
  return (
    <PersonalPage title="Diary" intro="Everything you’ve logged. Only you can see this.">
      {!loaded.ok ? (
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="diary" />
      ) : loaded.data.entries.length === 0 ? (
        <NothingYet>Your diary is empty. Log something, and it will appear here.</NothingYet>
      ) : (
        // The key: nothing carries over to another person.
        <DiaryEntries key={loaded.data.owner} {...loaded.data} />
      )}
    </PersonalPage>
  );
}
