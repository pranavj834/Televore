// The colors a show gives to its panels and pages, worked out from the strongest
// color of its poster (see looks.ts).

import type { CSSProperties } from "react";

export type Color = { hue: number; chroma: number };

// For shows without a poster: the plum of the sidebar.
export const NO_COLOR: Color = { hue: 325, chroma: 0.075 };

const isSunny = (hue: number) => hue > 40 && hue < 112;
const round = (value: number) => Math.round(value * 1000) / 1000;

// --b is the block of color, --f the text on it, and --v a more vivid tone. Yellow
// and orange give a bright block with dark text, the others a deep one with light text.
export function paletteOf({ hue, chroma }: Color): CSSProperties {
  const c = Math.max(0.075, chroma);
  const bright = round(Math.min(0.15, c + 0.03));
  const colors = isSunny(hue)
    ? { "--b": `oklch(.84 ${bright} ${hue})`, "--f": `oklch(.24 .05 ${hue})`, "--v": `oklch(.72 ${bright} ${hue})` }
    : { "--b": `oklch(.43 ${round(c)} ${hue})`, "--f": "#fff", "--v": `oklch(.56 ${round(c)} ${hue})` };
  return colors as CSSProperties;
}

// Just the block of color.
export const blockOf = (color: Color) => (paletteOf(color) as Record<string, string>)["--b"];

// The two colors of the page behind a show, or behind the list with it in view.
export function pageColorsOf({ hue }: Color, page: "show" | "shows"): { ground: string; curve: string } {
  if (isSunny(hue)) return { ground: `oklch(.91 .13 ${hue + 6})`, curve: `oklch(.78 .18 ${hue - 16})` };
  return page === "show"
    ? { ground: `oklch(.84 .075 ${hue})`, curve: `oklch(.7 .13 ${hue})` }
    : { ground: `oklch(.84 .085 ${hue})`, curve: `oklch(.7 .14 ${hue})` };
}

// Where a show comes in the order of the rainbow, from red on. Nearly gray ones come last.
export const rainbowPlace = ({ hue, chroma }: Color) => (chroma < 0.055 ? 1000 + hue / 1000 : (hue + 345) % 360);
