import type { Metadata } from "next";
import Link from "@/components/shell/Link";
import { notFound, redirect } from "next/navigation";
import LoadError from "@/components/LoadError";
import Description from "@/components/catalog/Description";
import Facts from "@/components/catalog/Facts";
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
import { signInPath } from "@/lib/auth/rules";
import { toEpisodeItem } from "@/lib/catalog/episodeItems";
import { formatDate, formatRuntime, formatSeasonDates, isUpcoming, plural, seasonLabel, seasonName, summarize } from "@/lib/catalog/format";
import { airDates, hasAired, isPartial, nextUp, seasonState } from "@/lib/catalog/listing";
import { loadForPage } from "@/lib/catalog/load";
import { lookOf } from "@/lib/catalog/looks";
import { adjacentSeasons } from "@/lib/catalog/navigation";
import { parseNumberAndId, parseRouteNumber, seasonPath, showPath, tvmazeUrl } from "@/lib/catalog/paths";
import { getSeason } from "@/lib/catalog/queries";
import { paletteOf } from "@/lib/design/colors";
import { latestRating } from "@/lib/personal/entry";
import { loadMine } from "@/lib/personal/queries";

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
    title: `${season.show.title}: ${seasonLabel(season.seasonNumber)} | Televore`,
    description: summarize(season.description),
  };
}

const WITHOUT_EPISODES = {
  missing: "TVmaze has a record of this season, but lists no episodes for it. They may be missing, or it may never have been made.",
  upcoming: "TVmaze doesn’t list the episodes of this season yet.",
  undated: "TVmaze has a record of this season, but no episodes or dates. It may still be on its way.",
};

const FITS = 420; // characters of a description that fit on top of the page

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
        <div className="head"><h1 className="h1">Season</h1></div>
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="season" />
      </>
    );
  }
  const season = loaded.data;
  if (!season) notFound();

  const { show, listing, seasonNumber } = season;
  const path = seasonPath(show.id, season);
  // It was renumbered since this link was made.
  if (wanted.id !== null && wanted.number !== seasonNumber) redirect(path);
  const { name, subtitle } = seasonName(seasonNumber, season.title, show.title);
  const episodes = season.episodes.map((episode) => toEpisodeItem(show.id, season, episode, listing));
  const state = seasonState(season, listing);
  const allDates = airDates(season.episodes);
  // The provider's own dates for a season are often wrong, or say when one that
  // is still running will end.
  const dates = airDates(season.episodes.filter(hasAired));
  const coming = nextUp([season]);
  const totalMinutes = season.episodes.reduce((sum, episode) => sum + (episode.runtimeMinutes ?? 0), 0);
  const { previous, next: following } = adjacentSeasons(show.seasons, seasonNumber);
  const stepTo = (other: typeof previous) => other && { href: seasonPath(show.id, other), title: seasonLabel(other.seasonNumber) };
  const { color, wide } = lookOf(show.externalId);

  const item = { showId: show.id, seasonNumber, rowId: season.id };
  const { activity, mine, entries, next } = await loadMine(item);
  // A season without its own poster has the show's photo, or its poster.
  const poster = season.posterUrl ?? (wide ? null : show.posterUrl);
  const isLong = (season.description?.length ?? 0) > FITS;

  return (
    <div className="show" style={paletteOf(color)}>
      <PageColors color={color} />
      <section className={`hero colored on-color settle ${poster ? "with-poster" : ""}`}>
        <div className="txt">
          <Trail items={[{ label: show.title, href: `${showPath(show.id)}#season-${seasonNumber}` }]} />
          <h1>{name}</h1>
          {subtitle && <p className="h2">{subtitle}</p>}
          <p className="meta">
            {[
              episodes.length > 0 ? plural(episodes.length, "episode") : "No episodes listed",
              allDates && (isUpcoming(allDates.first) ? `Starts ${formatDate(allDates.first)}` : formatSeasonDates(seasonNumber, allDates)),
              state === "upcoming" && `Starts ${formatDate(season.premiereDate)}`,
            ].filter(Boolean).join(" · ")}
          </p>
          <Score rating={latestRating(mine?.entries ?? [])} />
          {season.description && <p className="desc">{summarize(season.description, 900)}</p>}
          <div className="acts">
            {mine
              ? episodes.some(({ isOut }) => isOut) && <LogItemButton key={mine.owner} item={item} />
              : activity.ok && <Link href={signInPath(path)} className="btn main">Sign in to keep track</Link>}
          </div>
        </div>
        {poster ? (
          <div className="stand cut">
            <Glow src={poster} />
            <Picture sources={[poster, show.posterUrl]} shape="tall" label={`${show.title} · ${name}`} alt={season.posterUrl ? `Artwork for ${show.title}, ${name}` : `Poster for ${show.title}`} sizes="290px" eager />
          </div>
        ) : (
          <Picture sources={[wide]} shape="photo" label={show.title} alt={`Artwork for ${show.title}`} sizes="(max-width: 760px) 100vw, (max-width: 1720px) 52vw, 900px" eager className="cut" />
        )}
      </section>
      <Steps of="season" previous={stepTo(previous)} next={stepTo(following)} />

      {!activity.ok && <LoadError problem={activity.problem} reference={activity.reference} subject="activity" />}
      {state === "listed" ? (
        <SeasonEpisodes
          key={`${mine?.owner} ${season.id}`}
          showId={show.id}
          title={show.title}
          season={{ id: season.id, seasonNumber, name, href: seasonPath(show.id, season) }}
          episodes={episodes}
          marks={mine?.watched ?? null}
          next={next}
          gaps={isPartial(season)}
        />
      ) : (
        <section className="sheet" aria-labelledby="episodes-heading">
          <h2 id="episodes-heading" className="h2">Episodes</h2>
          <p className="mt-3">{WITHOUT_EPISODES[state]}</p>
        </section>
      )}

      {mine && entries && <ShowEntries key={`entries ${mine.owner}`} of="season" owner={mine.owner} path={path} {...entries} />}

      <section className="sheet" aria-labelledby="about-heading">
        <h2 id="about-heading" className="h2">About {name.replace("Season", "season")}</h2>
        <div className="about-show">
          <div className="space-y-5">
            {/* On top of the page already, unless it was cut off there. */}
            {(isLong || !season.description) && <Description text={season.description} missing="No description available for this season." />}
            <TvmazeCredit href={tvmazeUrl(show.externalId)} />
          </div>
          <Facts
            items={[
              ["First aired", formatDate(dates?.first ?? (isUpcoming(season.premiereDate) ? null : season.premiereDate))],
              ["Last aired", dates && formatDate(dates.last)],
              ["Total runtime", formatRuntime(totalMinutes)],
              ["Coming up", coming && [coming.episodeNumber && `Episode ${coming.episodeNumber}`, formatDate(coming.date)].filter(Boolean).join(" · ")],
            ]}
          />
        </div>
      </section>
    </div>
  );
}
