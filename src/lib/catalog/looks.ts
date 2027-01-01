// How each show looks: its poster, the strongest color of that, and a wide photo
// for wide places. These were worked out beforehand by download-looks.mts, since they
// can't be read from the catalog. Shows that aren't in the file still work.

import "server-only";

import { NO_COLOR, type Color } from "@/lib/design/colors";
import { enlarged } from "./artworkPath";
import showLooks from "./showLooks.json";
import showPosters from "./showPosters.json";

export type Look = { color: Color; wide: string | null };

const looks = new Map(Object.entries(showLooks as Record<string, { hue: number; chroma: number; wide?: string }>));

export function lookOf(externalId: string | null): Look {
  const look = externalId === null ? undefined : looks.get(externalId);
  return look ? { color: { hue: look.hue, chroma: look.chroma }, wide: look.wide ?? null } : { color: NO_COLOR, wide: null };
}

const posters = new Map(Object.entries(showPosters as Record<string, { url: string; small: boolean }>));

// The poster to show for the one in the catalog: usually the same, sometimes a
// better one, and enlarged if it's small.
export function posterOf(url: string | null): string | null {
  const poster = url === null ? undefined : posters.get(url);
  return poster ? (poster.small ? enlarged(poster.url) : poster.url) : url;
}

// `glowUrl` is what a show's panel is blurred from: the catalog's own poster, which its
// color comes from as well. A better-looking poster doesn't change the colors.
export const postersOf = (url: string | null) => ({ posterUrl: posterOf(url), glowUrl: url });
