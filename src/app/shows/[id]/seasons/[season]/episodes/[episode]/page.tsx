import type { Metadata } from "next";
import Link from "@/components/shell/Link";
import { notFound, redirect } from "next/navigation";
import { Fragment } from "react";
import LoadError from "@/components/LoadError";
import Description from "@/components/catalog/Description";
import Glow from "@/components/catalog/Glow";
import PageColors from "@/components/catalog/PageColors";
import Picture from "@/components/catalog/Picture";
import Steps from "@/components/catalog/Steps";
import Trail from "@/components/catalog/Trail";
import TvmazeCredit from "@/components/catalog/TvmazeCredit";
import Score from "@/components/personal/Score";
import LogItemButton from "@/components/show/LogItemButton";
import SeasonEpisodes from "@/components/show/SeasonEpisodes";
import ShowEntries from "@/components/show/ShowEntries";
import WatchedToggle from "@/components/show/WatchedToggle";
import { signInPath } from "@/lib/auth/rules";
import { toEpisodeItem } from "@/lib/catalog/episodeItems";
import { episodeCode, episodeTitle, seasonLabel, summarize } from "@/lib/catalog/format";
import { isPartial } from "@/lib/catalog/listing";
import { loadForPage } from "@/lib/catalog/load";
import { lookOf } from "@/lib/catalog/looks";
import { episodePath, parseNumberAndId, parseRouteNumber, seasonPath, showPath, tvmazeUrl } from "@/lib/catalog/paths";
import { getEpisode } from "@/lib/catalog/queries";
import { paletteOf } from "@/lib/design/colors";
import { latestRating } from "@/lib/personal/entry";
import { loadMine } from "@/lib/personal/queries";

type Props = { params: Promise<{ id: string; season: string; episode: string }> };

const parse = async (params: Props["params"]) => {
  const { id, season, episode } = await params;
  return {
    showId: parseRouteNumber(id, 1),
    inSeason: parseNumberAndId(season),
    wanted: parseNumberAndId(episode),
  };
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { showId, inSeason, wanted } = await parse(params);
  if (showId === null || inSeason === null || wanted === null) return {};
  const found = await getEpisode(showId, inSeason.number, wanted.number, wanted.id).catch(() => null);
  if (!found) return {};
  const { season, episode } = found;
  return {
    title: `${episodeTitle(episode.title, episode.episodeNumber)} (${season.show.title} ${episodeCode(season.seasonNumber, episode.episodeNumber)}) | Televore`,
    description: summarize(episode.description),
  };
}

const FITS = 420; // characters of a description that fit on top of the page

export default async function EpisodePage({ params }: Props) {
  const { showId, inSeason, wanted } = await parse(params);
  if (showId === null || inSeason === null || wanted === null) notFound();

  const loaded = await loadForPage(() => getEpisode(showId, inSeason.number, wanted.number, wanted.id), {
    where: "/shows/[id]/seasons/[season]/episodes/[episode]",
    doing: "loading an episode",
    showId,
    season: (await params).season,
    episode: (await params).episode,
  });
  if (!loaded.ok) {
    return (
      <>
        <div className="head"><h1 className="h1">Episode</h1></div>
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="episode" />
      </>
    );
  }
  if (!loaded.data) notFound();

  const { season, episode: row, previous, next: following, listing } = loaded.data;
  const { show } = season;
  const episode = toEpisodeItem(show.id, season, row, listing);
  // It was renumbered, or moved to another season, since this link was made.
  if (wanted.id !== null && (wanted.number !== row.episodeNumber || inSeason.number !== season.seasonNumber)) redirect(episode.href);
  const seasonEpisodes = season.episodes.map((e) => toEpisodeItem(show.id, season, e, listing));
  const stepTo = (step: typeof previous) =>
    step && {
      href: episodePath(show.id, step.season, step.episode),
      title: `${episodeCode(step.season.seasonNumber, step.episode.episodeNumber)} · ${episodeTitle(step.episode.title, step.episode.episodeNumber)}`,
    };
  const { color } = lookOf(show.externalId);
  const name = seasonLabel(season.seasonNumber);

  const item = { showId: show.id, seasonNumber: season.seasonNumber, episodeNumber: row.episodeNumber, rowId: row.id };
  const { activity, mine, entries, next } = await loadMine(item);
  const watched = mine?.watched.includes(episode.key) ?? false;
  const { title, imageUrl } = episode;
  const { id, key, seasonNumber, episodeNumber, code } = episode;

  return (
    <div className="show" style={paletteOf(color)}>
      <PageColors color={color} />
      <section className="hero colored on-color settle">
        <div className="txt">
          <Trail items={[{ label: show.title, href: showPath(show.id) }, { label: name, href: seasonPath(show.id, season) }]} />
          <h1 className={title.length > 60 ? "longest" : title.length > 30 ? "longer" : title.length > 14 ? "long" : ""}>{title}</h1>
          <p className="meta">
            {[
              title !== `Episode ${episodeNumber}` && `Episode ${episodeNumber}`,
              next === key && "Up next",
              episode.airDate ? `${episode.upcoming ? "Airs" : "Aired"} ${episode.airDate}` : "No date listed",
              episode.runtime,
              episode.rating && `${episode.rating} on TVmaze`,
            ].filter(Boolean).join(" · ")}
          </p>
          <Score rating={latestRating(mine?.entries ?? [])} />
          {row.description
            ? <p className="desc">{summarize(row.description, 900)}</p>
            : <p className="dim">No description {episode.isOut ? "available for this episode" : "for this episode yet"}.</p>}
          <div className="acts">
            {mine ? (
              // The key: nothing carries over to another episode, or another person.
              !episode.upcoming && (
                <Fragment key={`${mine.owner} ${id}`}>
                  <WatchedToggle showId={show.id} episode={{ id, key, seasonNumber, episodeNumber, code }} watched={watched} />
                  <LogItemButton item={item} main={watched} />
                </Fragment>
              )
            ) : (
              activity.ok && <Link href={signInPath(episode.href)} className="btn main">Sign in to keep track</Link>
            )}
          </div>
        </div>
        {imageUrl ? (
          <Picture key={imageUrl} sources={[imageUrl]} still={imageUrl} shape="photo" label={title} alt={`Still from “${title}”`} sizes="(max-width: 760px) 100vw, (max-width: 1720px) 52vw, 900px" eager className="cut" />
        ) : (
          <div className="stand cut" role="img" aria-label={`Still from “${title}” (no artwork available)`}>
            <Glow src={show.posterUrl} />
            <span aria-hidden="true" className="numeral">{episodeNumber}</span>
          </div>
        )}
      </section>
      <Steps of="episode" previous={stepTo(previous)} next={stepTo(following)} />

      {!activity.ok && <LoadError problem={activity.problem} reference={activity.reference} subject="activity" />}
      {mine && entries && <ShowEntries key={`entries ${mine.owner} ${id}`} of="episode" owner={mine.owner} path={episode.href} {...entries} />}

      {(row.description?.length ?? 0) > FITS && (
        <section className="sheet" aria-labelledby="about-heading">
          <h2 id="about-heading" className="h2 mb-3">About this episode</h2>
          <div className="max-w-[75ch]"><Description text={row.description} missing="" /></div>
        </section>
      )}

      <SeasonEpisodes
        key={`season ${mine?.owner} ${id}`}
        showId={show.id}
        title={show.title}
        season={{ id: season.id, seasonNumber, name, href: seasonPath(show.id, season) }}
        episodes={seasonEpisodes}
        marks={mine?.watched ?? null}
        next={next}
        gaps={isPartial(season)}
        current={key}
      />
      <div className="credit"><TvmazeCredit href={tvmazeUrl(show.externalId)} /></div>
    </div>
  );
}
