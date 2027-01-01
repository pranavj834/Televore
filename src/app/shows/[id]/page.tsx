import type { Metadata } from "next";
import Link from "@/components/shell/Link";
import { notFound } from "next/navigation";
import { Fragment } from "react";
import LoadError from "@/components/LoadError";
import Description from "@/components/catalog/Description";
import Facts from "@/components/catalog/Facts";
import PageColors from "@/components/catalog/PageColors";
import Picture from "@/components/catalog/Picture";
import TvmazeCredit from "@/components/catalog/TvmazeCredit";
import Score from "@/components/personal/Score";
import WatchlistButton from "@/components/personal/WatchlistButton";
import LogItemButton from "@/components/show/LogItemButton";
import ShowEntries from "@/components/show/ShowEntries";
import ShowStatus from "@/components/show/ShowStatus";
import ShowSeasons, { type SeasonItem } from "@/components/show/ShowSeasons";
import { signInPath } from "@/lib/auth/rules";
import { toEpisodeDates, toEpisodeItem } from "@/lib/catalog/episodeItems";
import {
  episodeCode,
  formatDate,
  formatRating,
  formatRuntime,
  formatSeasonDates,
  formatYears,
  isUpcoming,
  isYear,
  plural,
  seasonLabel,
  seasonName,
  summarize,
} from "@/lib/catalog/format";
import { airDates, hasGaps, listingOf, listNumbers, nextUp, seasonState, skippedSeasons, type SeasonState } from "@/lib/catalog/listing";
import { loadForPage } from "@/lib/catalog/load";
import { lookOf } from "@/lib/catalog/looks";
import { parseRouteNumber, seasonPath, showPath, tvmazeUrl } from "@/lib/catalog/paths";
import { getShow, getShowEpisodes } from "@/lib/catalog/queries";
import { paletteOf } from "@/lib/design/colors";
import { latestRating } from "@/lib/personal/entry";
import { nextEpisode, progressOf, statusOf } from "@/lib/personal/progress";
import { getMyShowEntries, loadMyActivity } from "@/lib/personal/queries";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const showId = parseRouteNumber((await params).id, 1);
  // Errors are handled, and logged, by the page itself.
  const show = showId === null ? null : await getShow(showId).catch(() => null);
  if (!show) return {};
  return { title: `${show.title} | Televore`, description: summarize(show.description) };
}

// What to say about a season without episodes. It isn't called announced:
// TVmaze has records of seasons that were never made, and of old ones that
// nobody has filled in.
const WITHOUT_EPISODES: Record<Exclude<SeasonState, "listed" | "upcoming">, string> = {
  undated: "No episodes or dates listed yet",
  missing: "No episodes listed",
};

// With more episodes than this, they are loaded season by season, when opened.
const EPISODES_WITH_PAGE = 300;

async function loadShow(showId: number) {
  const show = await getShow(showId);
  if (!show) return null;
  const count = show.seasons.reduce((sum, season) => sum + season.episodes.length, 0);
  return { ...show, details: count > EPISODES_WITH_PAGE ? null : await getShowEpisodes(showId) };
}

export default async function ShowPage({ params }: Props) {
  const showId = parseRouteNumber((await params).id, 1);
  if (showId === null) notFound();

  const loaded = await loadForPage(() => loadShow(showId), {
    where: "/shows/[id]",
    doing: "loading a show",
    showId,
  });
  if (!loaded.ok) {
    return (
      <>
        <div className="head"><h1 className="h1">Show</h1></div>
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="show" />
      </>
    );
  }
  const show = loaded.data;
  if (!show) notFound();

  const { details } = show;
  const aired = show.seasons.filter((season) => season.episodes.length > 0);
  const listing = listingOf(show.status, show.seasons);
  const skipped = skippedSeasons(show.seasons);
  const coming = nextUp(show.seasons);
  const episodeCount = aired.reduce((sum, season) => sum + season.episodes.length, 0);
  const years = formatYears(show.premiereDate, show.endDate, show.status);
  const genres = show.genres.map((link) => link.genre.name).sort();
  const { color, wide } = lookOf(show.externalId);

  const [activity, entries] = await Promise.all([
    loadMyActivity({ showId: show.id }),
    loadForPage(() => getMyShowEntries(show.id), { where: "/shows/[id]", doing: "loading someone's entries about a show", showId }),
  ]);
  const mine = activity.ok && activity.data.signedIn ? activity.data : null;
  const marks = mine?.watched ?? null;
  const rating = latestRating(mine?.entries ?? []);

  const datesOf = (season: (typeof show.seasons)[number]) =>
    season.episodes.map((episode) => toEpisodeDates(season.seasonNumber, episode, listing));
  const dates = show.seasons.flatMap(datesOf);
  const upcoming = dates.filter((episode) => episode.upcoming).length;
  const isOutYet = dates.some((episode) => episode.isOut);
  const next = marks && nextEpisode(dates, marks);
  const status = statusOf(progressOf(dates, marks ?? []), mine?.show?.dropped ?? false);

  const seasons: SeasonItem[] = show.seasons.map((season) => {
    const state = seasonState(season, listing);
    const dates = airDates(season.episodes);
    const count = season.episodes.length;
    return {
      id: season.id,
      seasonNumber: season.seasonNumber,
      ...seasonName(season.seasonNumber, season.title, show.title),
      summary:
        state === "upcoming"
          ? `Starts ${formatDate(season.premiereDate)} · no episodes listed yet`
          : state !== "listed"
            ? WITHOUT_EPISODES[state]
            : [
                plural(count, "episode"),
                dates && (isUpcoming(dates.first) ? `starts ${formatDate(dates.first)}` : formatSeasonDates(season.seasonNumber, dates)),
              ].filter(Boolean).join(" · "),
      href: seasonPath(show.id, season),
      count,
      ...progressOf(datesOf(season), marks ?? []),
      episodes: details && details.filter((episode) => episode.seasonId === season.id).map((episode) => toEpisodeItem(show.id, season, episode, listing)),
    };
  });
  const first = next ? Number(next.split("-")[0]) : (aired[0] ?? show.seasons[0])?.seasonNumber;

  return (
    <div className="show" style={paletteOf(color)}>
      <PageColors color={color} />
      <section data-show={show.id} className="hero colored on-color settle">
        <div className="txt">
          <h1 className={show.title.length > 30 ? "longer" : show.title.length > 14 ? "long" : ""}>{show.title}</h1>
          <p className="meta">{[years, show.network ?? show.country, genres.join(", ")].filter(Boolean).join(" · ")}</p>
          {mine && status && <ShowStatus key={`${mine.owner} ${show.id}`} show={{ id: show.id, title: show.title }} status={status} />}
          <Score rating={rating} />
          {show.description && <p className="desc">{summarize(show.description, 600)}</p>}
          <div className="acts">
            {mine ? (
              // The key: nothing carries over to another show, or another person.
              <Fragment key={`${mine.owner} ${show.id}`}>
                {isOutYet && <LogItemButton item={{ showId: show.id }} />}
                {mine.show && <WatchlistButton showId={show.id} title={show.title} saved={mine.show.watchlisted} />}
              </Fragment>
            ) : (
              activity.ok && <Link href={signInPath(showPath(show.id))} className="btn main">Sign in to keep track</Link>
            )}
          </div>
        </div>
        <Picture sources={[wide, show.posterUrl]} whole={show.posterUrl} shape="photo" label={show.title} alt={`Artwork for ${show.title}`} sizes="(max-width: 760px) 100vw, (max-width: 1720px) 52vw, 900px" eager className="cut" />
      </section>

      {!activity.ok && <LoadError problem={activity.problem} reference={activity.reference} subject="activity" />}
      {seasons.length > 0 ? (
        <ShowSeasons
          key={`${mine?.owner} ${show.id}`}
          showId={show.id}
          title={show.title}
          seasons={seasons}
          marks={marks}
          next={next}
          first={first}
          gaps={hasGaps(show.seasons)}
          note={skipped.length > 0 ? `TVmaze lists no episodes for ${isYear(skipped[0]) ? "" : skipped.length === 1 ? "season " : "seasons "}${listNumbers(skipped)}, so this may not be everything.` : undefined}
        />
      ) : (
        <section className="sheet" aria-labelledby="seasons-heading">
          <h2 id="seasons-heading" className="h2">Episodes</h2>
          <p className="mt-3">TVmaze lists no seasons for this show.</p>
        </section>
      )}

      {mine && entries.ok && entries.data.entries.length > 0 && <ShowEntries key={`entries ${mine.owner}`} of="show" owner={mine.owner} path={showPath(show.id)} {...entries.data} />}

      <section className="sheet" aria-labelledby="about-heading">
        <h2 id="about-heading" className="h2">About {show.title}</h2>
        <div className="about-show">
          <div className="space-y-5">
            <Description text={show.description} missing="No description available." />
            <TvmazeCredit href={tvmazeUrl(show.externalId)} />
          </div>
          <Facts
            items={[
              ["Seasons", aired.length > 0 ? plural(aired.length, "season") : null],
              ["Episodes", episodeCount > 0 ? `${plural(episodeCount, "episode")}${upcoming > 0 ? `, ${upcoming} upcoming` : ""}` : null],
              ["Premiered", formatDate(show.premiereDate)],
              ["Ended", formatDate(show.endDate)],
              ["Status", show.status],
              ["Runtime", show.averageRuntimeMinutes ? `About ${formatRuntime(show.averageRuntimeMinutes)}` : null],
              ["Language", show.language],
              ["From", [show.country, show.network].filter(Boolean).join(" · ") || null],
              ["TVmaze rating", show.externalRating === null ? null : `${formatRating(show.externalRating)} out of 10`],
              ["Coming up", coming && `${coming.episodeNumber === null ? seasonLabel(coming.seasonNumber) : episodeCode(coming.seasonNumber, coming.episodeNumber)} · ${formatDate(coming.date)}`],
            ]}
          />
        </div>
      </section>
    </div>
  );
}
