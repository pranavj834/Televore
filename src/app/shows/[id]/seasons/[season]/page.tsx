import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import LoadError from "@/components/LoadError";
import Artwork from "@/components/catalog/Artwork";
import Backdrop from "@/components/catalog/Backdrop";
import Breadcrumbs from "@/components/catalog/Breadcrumbs";
import Description from "@/components/catalog/Description";
import DetailLayout from "@/components/catalog/DetailLayout";
import Facts from "@/components/catalog/Facts";
import PersonalSpace from "@/components/catalog/PersonalSpace";
import StepLink from "@/components/catalog/StepLink";
import TitleBlock from "@/components/catalog/TitleBlock";
import TvmazeCredit from "@/components/catalog/TvmazeCredit";
import EpisodeList from "@/components/episodes/EpisodeList";
import { toEpisodeItem } from "@/lib/catalog/episodeItems";
import { formatDate, formatRuntime, isUpcoming, plural, seasonLabel, seasonName, summarize } from "@/lib/catalog/format";
import { airDates, hasAired, isPartial, nextUp, seasonState } from "@/lib/catalog/listing";
import { loadForPage } from "@/lib/catalog/load";
import { adjacentSeasons } from "@/lib/catalog/navigation";
import { parseNumberAndId, parseRouteNumber, seasonPath, showPath, tvmazeUrl } from "@/lib/catalog/paths";
import { getSeason } from "@/lib/catalog/queries";
import { loadMyActivity, marksOf } from "@/lib/personal/queries";

type Props = { params: Promise<{ id: string; season: string }> };

const parse = async (params: Props["params"]) => {
  const { id, season } = await params;
  return { showId: parseRouteNumber(id, 1), wanted: parseNumberAndId(season) };
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { showId, wanted } = await parse(params);
  if (showId === null || wanted === null) return {};
  const season = await getSeason(showId, wanted.number, wanted.id).catch(() => null);
  if (!season) return {};
  return {
    title: `${season.show.title}: ${seasonLabel(season.seasonNumber)} | Afterwatch`,
    description: summarize(season.description),
  };
}

export default async function SeasonPage({ params }: Props) {
  const { showId, wanted } = await parse(params);
  if (showId === null || wanted === null) notFound();

  const loaded = await loadForPage(() => getSeason(showId, wanted.number, wanted.id), {
    where: "/shows/[id]/seasons/[season]",
    doing: "loading a season",
    showId,
    season: (await params).season,
  });
  if (!loaded.ok) {
    return (
      <>
        <Breadcrumbs items={[{ label: "Shows", href: "/shows" }, { label: "Season", href: "#" }]} />
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="season" />
      </>
    );
  }
  const season = loaded.data;
  if (!season) notFound();

  const { show, listing } = season;
  const path = seasonPath(show.id, season);
  // It was renumbered since this link was made.
  if (wanted.id !== null && wanted.number !== season.seasonNumber) redirect(path);
  const { name, subtitle } = seasonName(season.seasonNumber, season.title, show.title);
  const episodes = season.episodes.map((episode) => toEpisodeItem(show.id, season, episode, listing));
  const state = seasonState(season, listing);
  // The provider's own dates for a season are often wrong, or say when one that
  // is still running will end.
  const dates = airDates(season.episodes.filter(hasAired));
  const coming = nextUp([season]);
  const totalMinutes = season.episodes.reduce((sum, episode) => sum + (episode.runtimeMinutes ?? 0), 0);
  const item = { showId: show.id, seasonNumber: season.seasonNumber, rowId: season.id };
  const activity = await loadMyActivity(item);
  const { previous, next } = adjacentSeasons(show.seasons, season.seasonNumber);
  // A season without its own artwork borrows the show's poster.
  const artwork = season.posterUrl ?? show.posterUrl;

  return (
    <>
      <Backdrop src={artwork} />
      <Breadcrumbs
        items={[
          { label: "Shows", href: "/shows" },
          { label: show.title, href: showPath(show.id) },
          { label: name, href: path },
        ]}
      />

      <DetailLayout
        details={
          <>
            <TitleBlock
              artwork={
                <Artwork
                  src={artwork}
                  alt={season.posterUrl ? `Artwork for ${show.title}, ${name}` : `Poster for ${show.title}`}
                  label={`${show.title} · ${name}`}
                  shape="poster"
                  sizes="(min-width: 1024px) 19rem, 11rem"
                  preload
                  className="poster rounded-2xl shadow-2xl shadow-ink/30"
                />
              }
              eyebrow={
                <Link href={showPath(show.id)} className="hover:text-pop hover:underline">
                  {show.title}
                </Link>
              }
              title={name}
              subtitle={subtitle}
            />

            <PersonalSpace item={item} path={path} title={`${show.title}, ${name}`} episodes={episodes} gaps={isPartial(season)} activity={activity} />

            <div className="rise space-y-6" style={{ "--i": 2 } as React.CSSProperties}>
              <Description text={season.description} missing="No description available for this season." large />
              <Facts
                items={[
                  ["Episodes", episodes.length > 0 ? plural(episodes.length, "episode") : "None listed"],
                  ["Total runtime", formatRuntime(totalMinutes)],
                  ["First aired", formatDate(dates?.first ?? (isUpcoming(season.premiereDate) ? null : season.premiereDate))],
                  ["Last aired", dates && formatDate(dates.last)],
                  ["Coming up", coming && [coming.episodeNumber && `Episode ${coming.episodeNumber}`, formatDate(coming.date)].filter(Boolean).join(" · ")],
                  ["Artwork", season.posterUrl === null && show.posterUrl !== null ? "None for this season, so this is the show’s" : null],
                ]}
              />
            </div>

            <TvmazeCredit href={tvmazeUrl(show.externalId)} />
          </>
        }
      >
        <nav aria-label="Seasons" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <StepLink
            direction="previous"
            href={previous && seasonPath(show.id, previous)}
            label="Previous season"
            title={previous && seasonLabel(previous.seasonNumber)}
          />
          <Link
            href={`${showPath(show.id)}#season-${season.seasonNumber}`}
            className="order-last col-span-2 grid place-items-center rounded-2xl border border-line px-4 py-3 text-center text-sm font-medium wrap-anywhere transition-colors hover:border-ink hover:bg-ink hover:text-paper sm:order-none sm:col-span-1"
          >
            All seasons of {show.title}
          </Link>
          <StepLink
            direction="next"
            href={next && seasonPath(show.id, next)}
            label="Next season"
            title={next && seasonLabel(next.seasonNumber)}
          />
        </nav>

        <section aria-labelledby="episodes-heading" className="rise" style={{ "--i": 3 } as React.CSSProperties}>
          <h2 id="episodes-heading" className="mb-3 font-display text-3xl font-semibold">
            Episodes
          </h2>
          {episodes.length > 0 ? (
            <EpisodeList episodes={episodes} withStills marks={marksOf(show.id, activity)} />
          ) : (
            <p className="rounded-3xl border-2 border-dashed border-line p-6 text-ink-soft italic">
              {state === "missing"
                ? "TVmaze has a record of this season, but lists no episodes for it. They may be missing, or it may never have been made."
                : state === "upcoming"
                  ? "TVmaze doesn’t list the episodes of this season yet."
                  : "TVmaze has a record of this season, but no episodes or dates. It may still be on its way."}
            </p>
          )}
        </section>
      </DetailLayout>
    </>
  );
}
