import type { Metadata } from "next";
import Link from "next/link";
import LoadError from "@/components/LoadError";
import PersonalPage, { NothingYet } from "@/components/personal/PersonalPage";
import Review from "@/components/personal/Review";
import Stars from "@/components/personal/Stars";
import { loadForPage } from "@/lib/catalog/load";
import { formatDay, formatMonth } from "@/lib/personal/days";
import { getMyDiary, type Diary, type DiaryEntry } from "@/lib/personal/queries";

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
        <Entries {...loaded.data} />
      )}
    </PersonalPage>
  );
}

// Under a heading for each month. They're in order already.
function Entries({ entries, page, pages }: Diary) {
  const months = Map.groupBy(entries, ({ finishedOn }) => (finishedOn ? formatMonth(finishedOn) : "No date"));
  return (
    <>
      {[...months].map(([month, its]) => (
        <section key={month} aria-label={month} className="mt-10">
          <h2 className="font-display text-2xl font-semibold">{month}</h2>
          <ol className="mt-3 divide-y divide-line border-y border-line">
            {its.map((entry) => <Row key={entry.id} entry={entry} />)}
          </ol>
        </section>
      ))}
      {pages > 1 && (
        <nav aria-label="Diary pages" className="mt-8 flex items-center justify-between gap-4 font-semibold">
          <span className="flex-1">{page > 1 && <PageLink page={page - 1}>← Newer</PageLink>}</span>
          <span className="text-sm font-normal text-ink-soft">{page} of {pages}</span>
          <span className="flex-1 text-right">{page < pages && <PageLink page={page + 1}>Older →</PageLink>}</span>
        </nav>
      )}
    </>
  );
}

const PageLink = ({ page, children }: { page: number; children: React.ReactNode }) => (
  <Link href={page === 1 ? "/diary" : `/diary?page=${page}`} className="hover:text-pop hover:underline">{children}</Link>
);

function Row({ entry }: { entry: DiaryEntry }) {
  const { title, detail, href, isViewing, finishedOn, rewatch, rating, review } = entry;
  // An undated viewing without anything else still says what it is.
  const facts = [finishedOn && formatDay(finishedOn), isViewing && !finishedOn && !rewatch && "Watched", rewatch && "Rewatch"].filter(Boolean);
  return (
    <li data-entry={entry.id} className="space-y-2 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <Link href={href} className="min-w-0 font-semibold wrap-anywhere hover:text-pop hover:underline">
          {title}
          {detail && <span className="block text-sm font-normal text-ink-soft">{detail}</span>}
        </Link>
        {facts.length > 0 && <span className="text-sm text-ink-soft">{facts.join(" · ")}</span>}
      </div>
      {rating !== null && <Stars rating={rating} />}
      {review !== null && <Review text={review} />}
    </li>
  );
}
