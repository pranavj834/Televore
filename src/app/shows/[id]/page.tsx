import type { Metadata } from "next";
import { notFound } from "next/navigation";
import LoadError from "@/components/LoadError";
import Artwork from "@/components/catalog/Artwork";
import Backdrop from "@/components/catalog/Backdrop";
import Breadcrumbs from "@/components/catalog/Breadcrumbs";
import Description from "@/components/catalog/Description";
import DetailLayout from "@/components/catalog/DetailLayout";
import ExternalRating from "@/components/catalog/ExternalRating";
import Facts from "@/components/catalog/Facts";
import PersonalSpace from "@/components/catalog/PersonalSpace";
import SeasonList, { type SeasonItem } from "@/components/catalog/SeasonList";
import TitleBlock from "@/components/catalog/TitleBlock";
import TvmazeCredit from "@/components/catalog/TvmazeCredit";
import { toEpisodeDates, toEpisodeItem } from "@/lib/catalog/episodeItems";
import {
  formatDate,
  formatRating,
  formatRuntime,
  formatYears,
  plural,
  seasonName,
  summarize,
} from "@/lib/catalog/format";
import { loadForPage } from "@/lib/catalog/load";
import { parseRouteNumber, seasonPath, showPath, tvmazeUrl } from "@/lib/catalog/paths";
import { getShow, getShowEpisodes } from "@/lib/catalog/queries";
import { isComplete, progressOf } from "@/lib/personal/progress";
import { loadMyActivity, marksOf } from "@/lib/personal/queries";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const showId = parseRouteNumber((await params).id, 1);
  // Errors are handled, and logged, by the page itself.
  const show = showId === null ? null : await getShow(showId).catch(() => null);
  if (!show) return {};
  return { title: `${show.title} | Afterwatch`, description: summarize(show.description) };
}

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
        <Breadcrumbs items={[{ label: "Shows", href: "/shows" }, { label: "Show", href: "#" }]} />
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="show" />
      </>
    );
  }
  const show = loaded.data;
  if (!show) notFound();

  const { details } = show;
  const aired = show.seasons.filter((season) => season.episodes.length > 0);
  const announced = show.seasons.length - aired.length;
  const episodeCount = aired.reduce((sum, season) => sum + season.episodes.length, 0);
  const years = formatYears(show.premiereDate, show.endDate, show.status);
  const genres = show.genres.map((link) => link.genre.name).sort();

  const item = { showId: show.id };
  const activity = await loadMyActivity(item);
  const marks = marksOf(show.id, activity);

  const datesOf = (season: (typeof show.seasons)[number]) =>
    season.episodes.map((episode) => toEpisodeDates(season.seasonNumber, episode));

  const seasons: SeasonItem[] = show.seasons.map((season) => {
    const year = season.premiereDate?.getUTCFullYear();
    const count = season.episodes.length;
    const progress = progressOf(datesOf(season), marks?.watched ?? []);
    return {
      id: season.id,
      seasonNumber: season.seasonNumber,
      ...seasonName(season.seasonNumber, season.title, show.title),
      summary:
        count === 0
          ? "Announced · no episodes yet"
          : [plural(count, "episode"), year].filter(Boolean).join(" · "),
      href: seasonPath(show.id, season),
      progress: isComplete(progress) ? "✓ watched" : progress.watched > 0 ? `${progress.watched} watched` : undefined,
      count,
      episodes: details && details.filter((episode) => episode.seasonId === season.id).map((episode) => toEpisodeItem(show.id, season, episode)),
    };
  });

  return (
    <>
      <Backdrop src={show.posterUrl} />
      <Breadcrumbs items={[{ label: "Shows", href: "/shows" }, { label: show.title, href: `/shows/${show.id}` }]} />

      <DetailLayout
        details={
          <>
            <TitleBlock
              artwork={
                <Artwork
                  src={show.posterUrl}
                  alt={`Poster for ${show.title}`}
                  label={show.title}
                  shape="poster"
                  sizes="(min-width: 1024px) 19rem, 11rem"
                  preload
                  className="poster rounded-2xl shadow-2xl shadow-ink/30"
                />
              }
              eyebrow={["TV series", years, show.status].filter(Boolean).join(" · ")}
              title={show.title}
            />

            <PersonalSpace item={item} path={showPath(show.id)} title={show.title} episodes={show.seasons.flatMap(datesOf)} activity={activity} />

            <div className="rise space-y-5" style={{ "--i": 2 } as React.CSSProperties}>
              {genres.length > 0 && (
                <ul aria-label="Genres" className="flex flex-wrap gap-2">
                  {genres.map((genre) => (
                    <li key={genre} className="rounded-full bg-ink px-3 py-1 text-xs font-semibold tracking-wide text-paper">
                      {genre}
                    </li>
                  ))}
                </ul>
              )}
              <ExternalRating rating={formatRating(show.externalRating)} />
              <Description text={show.description} missing="No description yet." large />
            </div>

            <div className="rise" style={{ "--i": 3 } as React.CSSProperties}>
              <Facts
                items={[
                  ["Seasons", aired.length > 0 ? plural(aired.length, "season") : null],
                  ["Episodes", episodeCount > 0 ? plural(episodeCount, "episode") : null],
                  ["Premiered", formatDate(show.premiereDate)],
                  ["Ended", formatDate(show.endDate)],
                  ["Status", show.status],
                  ["Runtime", show.averageRuntimeMinutes ? `About ${formatRuntime(show.averageRuntimeMinutes)}` : null],
                  ["Language", show.language],
                  ["From", [show.country, show.network].filter(Boolean).join(" · ") || null],
                  ["Coming up", announced > 0 ? `${plural(announced, "season")} announced` : null],
                ]}
              />
            </div>

            <TvmazeCredit href={tvmazeUrl(show.externalId)} />
          </>
        }
      >
        {seasons.length > 0 ? (
          <SeasonList showId={show.id} seasons={seasons} marks={marks} />
        ) : (
          <section aria-labelledby="seasons-heading">
            <h2 id="seasons-heading" className="font-display text-3xl font-semibold">Seasons</h2>
            <p className="mt-3 text-ink-soft italic">No seasons have been listed for this show yet.</p>
          </section>
        )}
      </DetailLayout>
    </>
  );
}
