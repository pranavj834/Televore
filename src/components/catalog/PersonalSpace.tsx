import Link from "next/link";
import LoadError from "@/components/LoadError";
import { signInPath } from "@/lib/auth/rules";
import { formatDate, plural } from "@/lib/catalog/format";
import { loadForPage } from "@/lib/catalog/load";
import { episodePath, seasonPath, showPath } from "@/lib/catalog/paths";
import { getMyActivity, type CatalogItem } from "@/lib/personal/queries";

// The part of a catalog page that belongs to whoever is signed in. Visitors
// are offered to sign in, and come back here afterwards. If it can't be
// loaded, the rest of the page still works.
//
// There are no pretend buttons for what can't be done yet, and nothing
// suggests that rating is expected.
export default async function PersonalSpace({ item }: { item: CatalogItem }) {
  const { showId, seasonNumber, episodeNumber } = item;
  const [what, path] =
    seasonNumber === undefined
      ? ["show", showPath(showId)]
      : episodeNumber === undefined
        ? ["season", seasonPath(showId, seasonNumber)]
        : ["episode", episodePath(showId, seasonNumber, episodeNumber)];

  const loaded = await loadForPage(() => getMyActivity(item), {
    where: "your corner",
    doing: "loading someone's own activity",
    ...item,
  });
  if (!loaded.ok) return <LoadError problem={loaded.problem} reference={loaded.reference} subject="corner" />;
  const activity = loaded.data;

  return (
    <section
      aria-labelledby="your-corner"
      className="rounded-3xl border-2 border-dashed border-line bg-paper/60 p-5"
    >
      <h2 id="your-corner" className="flex items-center gap-2 eyebrow">
        <span aria-hidden="true" className="text-base not-italic">🍿</span>
        Your corner
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">
        {!activity.signedIn ? (
          <>
            <Link href={signInPath(path)} className="font-semibold text-pop underline underline-offset-2">
              Sign in
            </Link>{" "}
            to see your own history with this {what}. Only you can see it.
          </>
        ) : activity.times > 0 ? (
          <>
            You’ve logged this {what} {activity.times === 1 ? "once" : plural(activity.times, "time")}, most recently on{" "}
            {formatDate(activity.lastWatched)}.
          </>
        ) : (
          <>You haven’t logged this {what}. Once you can, your history with it will appear here. Only you can see it.</>
        )}
      </p>
    </section>
  );
}
