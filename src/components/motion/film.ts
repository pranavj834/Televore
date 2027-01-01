// How the blocks of one page become those of the next: positions, sizes and colors at
// each moment. Only numbers, so it can be tested. (From the prototype: melt.js.)

import { MAX, type Block, type RGB } from "./liquid";

export const COVER = 120; // ms in which the drawn blocks take the place of the page
export const TOGETHER = 820; // through one shape in the middle: between pages
export const ACROSS = 560; // straight to the new places: within a page
export const MELTED = 0.43; // how far the first film can go before the next page is there

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => ((x = clamp(x)), x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const out = (x: number) => 1 - (1 - clamp(x)) ** 3.2;
export const step = (a: number, b: number, x: number) => ((x = clamp((x - a) / (b - a))), x * x * (3 - 2 * x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixAll = (a: number[], b: number[], t: number) => a.map((value, i) => mix(value, b[i], t));

// Melted, every color turns into its bright version, so that the mix never goes brown.
export function bright(c: RGB): RGB {
  const [high, low] = [Math.max(...c), Math.min(...c)];
  if (high - low < 0.04) return high > 0.6 ? [1, 1, 1] : [0.75, 0.6, 1];
  return c.map((value) => 0.3 + (0.7 * (value - low)) / (high - low)) as RGB;
}

// One block on its way. `to` is null until the next page is there.
export type Part = { from: Block; to: Block | null; slot: number };

export const waiting = (from: Block[]): Part[] => from.map((block, slot) => ({ from: block, to: null, slot }));

// Which old block becomes which new one: the same show first, then by size. Spare
// ones share a partner. `slot` is the place in the melted shape.
export function pair(a: Block[], b: Block[]): Part[] {
  const left = a.map((block, slot) => ({ block, slot }));
  const same = b.map((to) => {
    const i = to.id === undefined ? -1 : left.findIndex(({ block }) => block.id === to.id);
    return i < 0 ? null : left.splice(i, 1)[0];
  });
  const rest = [...left];
  const used = new Set<number>();
  let spare = a.length;
  const place = (slot: number) => (used.has(slot) ? spare++ : (used.add(slot), slot));
  const parts = b.map((to, i): Part => {
    const from = same[i] ?? left.shift() ?? rest[i % (rest.length || 1)] ?? { block: a[i % a.length], slot: i % a.length };
    return { from: from.block, to, slot: place(from.slot) };
  });
  left.forEach(({ block, slot }, i) => parts.length < MAX && parts.push({ from: block, to: b[i % b.length], slot }));
  return parts;
}

export type Stage = { x: number; y: number; far: number; small: number }; // the middle of the page

// Through one shape in the middle. `t` goes from 0 to 1; `turned` is how far the melted
// shape has turned besides, while waiting.
export function together(parts: Part[], t: number, turned: number, { x: cx, y: cy, far, small }: Stage): Block[] {
  const glow = step(0.04, 0.36, t);
  return parts.map(({ from: f, to, slot }) => {
    const g = to ?? f;
    const [inwards, outwards] = [f, g].map((b) => clamp(Math.hypot(b.x - cx, b.y - cy) / far));
    const a = ease((t - inwards * 0.07) / 0.42);
    const o = to ? out((t - 0.43 - (1 - outwards) * 0.07) / 0.44) : 0;
    const angle = slot * 2.4 + t * 5 + turned;
    const radius = (16 + 15 * Math.sqrt(slot)) * small;
    const half = 46 * small;
    const go = (start: number, middle: number, end: number) => mix(mix(start, middle, a), end, o);
    return {
      id: g.id,
      flip: t < 0.45 ? f.flip : g.flip,
      x: go(f.x, cx + Math.cos(angle) * radius, g.x),
      y: go(f.y, cy + Math.sin(angle) * radius, g.y),
      w: go(f.w, half, g.w),
      h: go(f.h, half, g.h),
      wl: go(f.wl, 0, g.wl),
      wr: go(f.wr, 0, g.wr),
      k: f.k.map((corner, i) => go(corner, half * 0.8, g.k[i])),
      c: mixAll(mixAll(f.c, bright(g.c), glow), g.c, step(0.5, 0.74, t)) as RGB,
    };
  });
}

// Straight across, rounder on the way.
export function across(parts: Part[], t: number, { x: cx, y: cy, far }: Stage): Block[] {
  return parts.map(({ from: f, to }) => {
    const g = to ?? f;
    const o = ease((t - clamp(Math.hypot(g.x - cx, g.y - cy) / far) * 0.12) / 0.86);
    const dip = Math.sin(Math.PI * o) * 0.12;
    return {
      id: g.id,
      flip: t < 0.45 ? f.flip : g.flip,
      x: mix(f.x, g.x, o),
      y: mix(f.y, g.y, o),
      w: mix(f.w, g.w, o) * (1 - dip),
      h: mix(f.h, g.h, o) * (1 - dip),
      wl: mix(f.wl, g.wl, o),
      wr: mix(f.wr, g.wr, o),
      k: f.k.map((corner, i) => mix(corner, g.k[i], o) + dip * 90),
      c: mixAll(f.c, g.c, o) as RGB,
    };
  });
}

// Softened in place, breathing, while the new content of the same page is on its way.
// `s` goes from 0 to 1 as they soften, and `ms` is for the breath.
export const softened = (blocks: Block[], s: number, ms: number): Block[] =>
  blocks.map((b, i) => {
    const less = 1 - s * (0.05 + 0.012 * Math.sin(ms / 260 + i));
    return { ...b, w: b.w * less, h: b.h * less, k: b.k.map((corner) => corner + 40 * s) };
  });

// From where blocks were drawn last to where the film has them: used when the film
// changes on the way, so that nothing jumps.
export const blend = (a: Block, b: Block, t: number): Block => ({
  ...b,
  x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), w: mix(a.w, b.w, t), h: mix(a.h, b.h, t),
  wl: a.flip === b.flip ? mix(a.wl, b.wl, t) : b.wl * t,
  wr: a.flip === b.flip ? mix(a.wr, b.wr, t) : b.wr * t,
  k: mixAll(a.k, b.k, t),
  c: mixAll(a.c, b.c, t) as RGB,
});

// How liquid it is, from 0 to 1, and how far colors reach into each other.
export const heatAt = (t: number) => step(0, 0.22, t) * (1 - step(0.62, 0.88, t));
export const meltAt = (t: number) => step(0.25, 0.42, t) * (1 - step(0.5, 0.66, t));
