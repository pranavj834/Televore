import Link from "next/link";
import LoadError from "@/components/LoadError";
import Entries from "@/components/personal/Entries";
import InterestButtons from "@/components/personal/InterestButtons";
import WatchlistButton from "@/components/personal/WatchlistButton";
import WatchedButton from "@/components/personal/WatchedButton";
import { signInPath } from "@/lib/auth/rules";
import type { EpisodeDates } from "@/lib/catalog/episodeItems";
import { plural } from "@/lib/catalog/format";
import { firstAirDay } from "@/lib/catalog/listing";
import type { Loaded } from "@/lib/catalog/load";
import { isComplete, progressOf } from "@/lib/personal/progress";
import type { Activity, CatalogItem } from "@/lib/personal/queries";

// The part of a catalog page that belongs to whoever is signed in. Visitors
// are offered to sign in, and come back here afterwards. If it couldn't be
// loaded, the rest of the page still works. `episodes` are the item's own, and
// `path` is its address.
export default function PersonalSpace({
  item,
  path,
  title,
  episodes,
  gaps = false,
  activity: loaded,
}: {
  item: CatalogItem;
  path: string;
  title: string; // what an entry is about, such as "Season 2"
  episodes: EpisodeDates[];
  gaps?: boolean; // the list of episodes has holes, so "all" are only those listed
  activity: Loaded<Activity>;
}) {
  if (!loaded.ok) return <LoadError problem={loaded.problem} reference={loaded.reference} subject="corner" />;
  const activity = loaded.data;

  return (
    <section aria-labelledby="your-corner" className="rounded-3xl border-2 border-dashed border-line bg-paper/60 p-5">
      <h2 id="your-corner" className="flex items-center gap-2 eyebrow">
        <span aria-hidden="true" className="text-base not-italic">🍿</span>
        Your corner
      </h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-ink-soft">
        {activity.signedIn ? (
          // The key: nothing carries over to another page, or another person.
          <Mine key={`${activity.owner} ${path}`} item={item} title={title} path={path} episodes={episodes} gaps={gaps} activity={activity} />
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
  gaps,
  activity,
}: {
  item: CatalogItem;
  title: string;
  path: string;
  episodes: EpisodeDates[];
  gaps: boolean;
  activity: Extract<Activity, { signedIn: true }>;
}) {
  const single = item.episodeNumber !== undefined;
  const progress = progressOf(episodes, activity.watched);
  const total = plural(progress.aired, gaps ? "listed episode" : "episode");
  // An episode that may not be out doesn't count towards its season, but can be marked.
  const watched = single ? activity.watched.includes(episodes[0].key) : isComplete(progress);
  const available = single ? !episodes[0].upcoming : progress.aired > 0;

  const unavailable = episodes.length === 0
    ? "No episodes to keep track of here."
    : episodes.some((episode) => episode.upcoming) ? "Not out yet. Patience." : "No dates for these episodes yet.";

  return (
    <>
      {!single && progress.watched > 0 && (
        <div>
          <p className="font-medium text-ink">
            {watched ? `All ${total}` : `${progress.watched} of ${total}`}
          </p>
          <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line">
            <div
              className="h-full rounded-full bg-pop transition-[width] duration-500 ease-out-soft"
              style={{ width: `${(100 * progress.watched) / progress.aired}%` }}
            />
          </div>
        </div>
      )}
      {available ? <WatchedButton item={item} watched={watched} episodes={progress.aired} /> : <p>{unavailable}</p>}
      {activity.show && (
        <>
          <WatchlistButton showId={item.showId} title={title} saved={activity.show.watchlisted} />
          <InterestButtons showId={item.showId} interest={activity.show.interest} />
        </>
      )}
      <Entries
        item={item}
        title={title}
        path={path}
        owner={activity.owner}
        entries={activity.entries}
        available={available}
        aired={progress.aired}
        unwatched={!watched}
        airDays={[firstAirDay(episodes)]}
      />
    </>
  );
}
