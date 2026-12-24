import type { Metadata } from "next";
import Link from "next/link";
import LoadError from "@/components/LoadError";
import PersonalPage, { NothingYet } from "@/components/personal/PersonalPage";
import { formatDate } from "@/lib/catalog/format";
import { loadForPage } from "@/lib/catalog/load";
import { getMyDiary } from "@/lib/personal/queries";

export const metadata: Metadata = { title: "Diary | Afterwatch", robots: { index: false } };

export default async function DiaryPage() {
  const loaded = await loadForPage(getMyDiary, { where: "/diary", doing: "loading a diary" });
  return (
    <PersonalPage title="Diary" intro="Everything you’ve watched, most recent first. Only you can see this.">
      {!loaded.ok ? (
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="diary" />
      ) : loaded.data.length === 0 ? (
        <NothingYet>Your diary is empty. Once you can log what you watch, it will appear here.</NothingYet>
      ) : (
        <ol className="mt-8 divide-y divide-line border-y border-line">
          {loaded.data.map((entry) => (
            <li key={entry.key} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-4">
              <Link href={entry.href} className="font-semibold hover:text-pop hover:underline">
                {entry.title}
                {entry.detail && <span className="block text-sm font-normal text-ink-soft">{entry.detail}</span>}
              </Link>
              <time dateTime={entry.finishedOn.toISOString().slice(0, 10)} className="text-sm text-ink-soft">
                {formatDate(entry.finishedOn)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </PersonalPage>
  );
}
