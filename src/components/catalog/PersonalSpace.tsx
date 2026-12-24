import Link from "next/link";
import LoadError from "@/components/LoadError";
import Entries from "@/components/personal/Entries";
import WatchedButton from "@/components/personal/WatchedButton";
import { signInPath } from "@/lib/auth/rules";
import type { EpisodeItem } from "@/lib/catalog/episodeItems";
import { plural } from "@/lib/catalog/format";
import type { Loaded } from "@/lib/catalog/load";
import { episodePath, seasonPath, showPath } from "@/lib/catalog/paths";
import { isComplete, progressOf } from "@/lib/personal/progress";
import type { Activity, CatalogItem } from "@/lib/personal/queries";

// The part of a catalog page that belongs to whoever is signed in. Visitors
// are offered to sign in, and come back here afterwards. If it couldn't be
// loaded, the rest of the page still works. `episodes` are the item's own.
export default function PersonalSpace({
  item,
  title,
  episodes,
  activity: loaded,
}: {
  item: CatalogItem;
  title: string; // what an entry is about, such as "Season 2"
  episodes: EpisodeItem[];
  activity: Loaded<Activity>;
}) {
  if (!loaded.ok) return <LoadError problem={loaded.problem} reference={loaded.reference} subject="corner" />;
  const activity = loaded.data;
  const { showId, seasonNumber, episodeNumber } = item;
  const path =
    seasonNumber === undefined
      ? showPath(showId)
      : episodeNumber === undefined
        ? seasonPath(showId, seasonNumber)
        : episodePath(showId, seasonNumber, episodeNumber);

  return (
    <section aria-labelledby="your-corner" className="rounded-3xl border-2 border-dashed border-line bg-paper/60 p-5">
      <h2 id="your-corner" className="flex items-center gap-2 eyebrow">
        <span aria-hidden="true" className="text-base not-italic">🍿</span>
        Your corner
      </h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-ink-soft">
        {activity.signedIn ? (
          // The key: nothing carries over to another page, or another person.
          <Mine key={`${activity.owner} ${path}`} item={item} title={title} path={path} episodes={episodes} activity={activity} />
        ) : (
          <p>
            <Link href={signInPath(path)} className="font-semibold text-pop underline underline-offset-2">
              Sign in
            </Link>{" "}
            to keep track. Only you can see it.
          </p>
        )}
      </div>
    </section>
  );
}

function Mine({
  item,
  title,
  path,
  episodes,
  activity,
}: {
  item: CatalogItem;
  title: string;
  path: string;
  episodes: EpisodeItem[];
  activity: Extract<Activity, { signedIn: true }>;
}) {
  const single = item.episodeNumber !== undefined;
  const progress = progressOf(episodes, activity.watched);
  // An episode without an air date doesn't count towards its season, but can be marked.
  const watched = single ? activity.watched.includes(episodes[0].key) : isComplete(progress);
  const available = single ? !episodes[0].upcoming : progress.aired > 0;

  return (
    <>
      {!single && progress.watched > 0 && (
        <div>
          <p className="font-medium text-ink">
            {watched ? `All ${plural(progress.aired, "episode")}` : `${progress.watched} of ${plural(progress.aired, "episode")}`}
          </p>
          <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line">
            <div
              className="h-full rounded-full bg-pop transition-[width] duration-500 ease-out-soft"
              style={{ width: `${(100 * progress.watched) / progress.aired}%` }}
            />
          </div>
        </div>
      )}
      {available ? <WatchedButton item={item} watched={watched} episodes={progress.aired} /> : <p>Not out yet. Patience.</p>}
      <Entries
        item={item}
        title={title}
        path={path}
        owner={activity.owner}
        entries={activity.entries}
        available={available}
        aired={progress.aired}
        unwatched={!watched}
        airDays={episodes.map((episode) => episode.airDay)}
      />
    </>
  );
}
