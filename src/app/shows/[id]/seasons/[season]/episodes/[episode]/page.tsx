import type { Metadata } from "next";
import Link from "next/link";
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
import StepLink from "@/components/catalog/StepLink";
import TitleBlock from "@/components/catalog/TitleBlock";
import TvmazeCredit from "@/components/catalog/TvmazeCredit";
import EpisodeList from "@/components/episodes/EpisodeList";
import { toEpisodeItem } from "@/lib/catalog/episodeItems";
import { episodeCode, episodeTitle, summarize } from "@/lib/catalog/format";
import { loadForPage } from "@/lib/catalog/load";
import { adjacentEpisodes } from "@/lib/catalog/navigation";
import { episodePath, parseRouteNumber, seasonPath, showPath, tvmazeUrl } from "@/lib/catalog/paths";
import { getEpisode } from "@/lib/catalog/queries";

type Props = { params: Promise<{ id: string; season: string; episode: string }> };

const parse = async (params: Props["params"]) => {
  const { id, season, episode } = await params;
  return {
    showId: parseRouteNumber(id, 1),
    seasonNumber: parseRouteNumber(season),
    episodeNumber: parseRouteNumber(episode),
  };
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { showId, seasonNumber, episodeNumber } = await parse(params);
  if (showId === null || seasonNumber === null || episodeNumber === null) return {};
  const found = await getEpisode(showId, seasonNumber, episodeNumber).catch(() => null);
  if (!found) return {};
  const { season, episode } = found;
  return {
    title: `${episodeTitle(episode.title, episode.episodeNumber)} (${season.show.title} ${episodeCode(season.seasonNumber, episode.episodeNumber)}) | Afterwatch`,
    description: summarize(episode.description),
  };
}

export default async function EpisodePage({ params }: Props) {
  const { showId, seasonNumber, episodeNumber } = await parse(params);
  if (showId === null || seasonNumber === null || episodeNumber === null) notFound();

  const loaded = await loadForPage(() => getEpisode(showId, seasonNumber, episodeNumber), {
    where: "/shows/[id]/seasons/[season]/episodes/[episode]",
    doing: "loading an episode",
    showId,
    seasonNumber,
    episodeNumber,
  });
  if (!loaded.ok) {
    return (
      <>
        <Breadcrumbs items={[{ label: "Shows", href: "/shows" }, { label: "Episode", href: "#" }]} />
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="episode" />
      </>
    );
  }
  if (!loaded.data) notFound();

  const { season, episode: row } = loaded.data;
  const { show } = season;
  const episode = toEpisodeItem(show.id, season.seasonNumber, row);
  const seasonEpisodes = season.episodes.map((e) => toEpisodeItem(show.id, season.seasonNumber, e));
  const { previous, next } = adjacentEpisodes(show.seasons, season.seasonNumber, row.episodeNumber);
  const stepTitle = (step: typeof previous) =>
    step && `${episodeCode(step.seasonNumber, step.episodeNumber)} · ${episodeTitle(step.title, step.episodeNumber)}`;
  const stepHref = (step: typeof previous) =>
    step && episodePath(show.id, step.seasonNumber, step.episodeNumber);
  const seasonLabel = `Season ${season.seasonNumber}`;

  return (
    <>
      <Backdrop src={row.imageUrl ?? season.posterUrl ?? show.posterUrl} />
      <Breadcrumbs
        items={[
          { label: "Shows", href: "/shows" },
          { label: show.title, href: showPath(show.id) },
          { label: seasonLabel, href: seasonPath(show.id, season.seasonNumber) },
          { label: `Episode ${row.episodeNumber}`, href: episode.href },
        ]}
      />

      <DetailLayout
        details={
          <>
            <TitleBlock
              wideArtwork
              artwork={
                <Artwork
                  src={row.imageUrl}
                  alt={`Still from “${episode.title}”`}
                  label={`${show.title} · ${episode.code}`}
                  shape="still"
                  sizes="(min-width: 1024px) 19rem, (min-width: 640px) 16rem, 100vw"
                  preload
                  className="poster rounded-2xl shadow-2xl shadow-ink/30"
                />
              }
              eyebrow={
                <>
                  <Link href={showPath(show.id)} className="hover:text-pop hover:underline">
                    {show.title}
                  </Link>
                  {" · "}
                  <Link href={seasonPath(show.id, season.seasonNumber)} className="hover:text-pop hover:underline">
                    {seasonLabel}, episode {row.episodeNumber}
                  </Link>
                </>
              }
              title={episode.title}
            />

            <div className="rise space-y-6" style={{ "--i": 2 } as React.CSSProperties}>
              <ExternalRating rating={episode.rating} />
              <Description text={row.description} missing="No description for this episode yet." large />
              <Facts
                items={[
                  [episode.upcoming ? "Airs" : "Aired", episode.airDate],
                  ["Runtime", episode.runtime],
                ]}
              />
            </div>

            <PersonalSpace
              item={{ showId: show.id, seasonNumber: season.seasonNumber, episodeNumber: row.episodeNumber }}
            />
            <TvmazeCredit href={tvmazeUrl(show.externalId)} />
          </>
        }
      >
        <nav aria-label="Episodes" className="grid gap-3 sm:grid-cols-2">
          <StepLink direction="previous" href={stepHref(previous)} label="Previous episode" title={stepTitle(previous)} />
          <StepLink direction="next" href={stepHref(next)} label="Next episode" title={stepTitle(next)} />
        </nav>

        <section aria-labelledby="season-episodes-heading" className="rise" style={{ "--i": 3 } as React.CSSProperties}>
          <div className="mb-3 flex items-end justify-between gap-4">
            <h2 id="season-episodes-heading" className="font-display text-3xl font-semibold">
              {seasonLabel}
            </h2>
            <Link
              href={seasonPath(show.id, season.seasonNumber)}
              className="text-sm font-medium text-pop underline-offset-4 hover:underline"
            >
              Season page<span aria-hidden="true"> →</span>
            </Link>
          </div>
          <EpisodeList episodes={seasonEpisodes} currentKey={episode.key} />
        </section>

        <section
          aria-labelledby="activity-heading"
          className="rounded-3xl border-2 border-dashed border-line p-6"
        >
          <h2 id="activity-heading" className="font-display text-2xl font-semibold">
            Viewing activity and reviews
          </h2>
          <p className="mt-2 text-ink-soft">
            Nothing here yet. When watch logging and reviews arrive, what you and others thought of
            this episode will appear here.
          </p>
        </section>
      </DetailLayout>
    </>
  );
}
