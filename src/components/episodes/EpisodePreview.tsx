import Artwork from "@/components/catalog/Artwork";
import ExternalRating from "@/components/catalog/ExternalRating";
import type { EpisodeItem } from "@/lib/catalog/episodeItems";

// What a preview may reveal. Everything is shown for now; these exist so that
// spoiler preferences can be added later without changing the card.
export type SpoilerOptions = { hideArtwork?: boolean; hideDescription?: boolean };

// The content of an episode preview: artwork, title, details and description.
// It doesn't position itself, so it can also be used on its own.
export default function EpisodePreview({
  episode,
  spoilers = {},
  footer,
}: {
  episode: EpisodeItem;
  spoilers?: SpoilerOptions;
  footer?: React.ReactNode;
}) {
  const details = [
    episode.airDate && `${episode.upcoming ? "Airs" : "Aired"} ${episode.airDate}`,
    episode.runtime,
  ].filter(Boolean);

  return (
    <div className="overflow-hidden rounded-2xl bg-ink text-paper shadow-2xl shadow-ink/40 ring-1 ring-white/10">
      <Artwork
        src={spoilers.hideArtwork ? null : episode.imageUrl}
        alt={`Still from “${episode.title}”`}
        label={episode.code}
        shape="still"
        sizes="352px"
      />
      <div className="space-y-2 p-4">
        <p className="flex items-center justify-between gap-3 text-xs font-semibold tracking-[0.14em] text-paper/75 uppercase">
          <span>{episode.code}</span>
          <ExternalRating rating={episode.rating} size="small" />
        </p>
        <p className="font-display text-xl leading-snug font-semibold text-balance">{episode.title}</p>
        {details.length > 0 && <p className="text-sm text-paper/75">{details.join(" · ")}</p>}
        {spoilers.hideDescription ? (
          <p className="text-sm text-paper/75 italic">Description hidden to avoid spoilers.</p>
        ) : (
          <p className="line-clamp-6 text-sm leading-relaxed text-paper/90">
            {episode.description ?? <span className="italic">No description{episode.isOut ? " available" : " yet"}.</span>}
          </p>
        )}
        {footer}
      </div>
    </div>
  );
}
