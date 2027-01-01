// Works out the wall of the Library: rows of whole pictures, the largest first. A
// picture is 16:9 ("wide") or 2:3, so a row of them has exactly one height at which
// it fills the width: nothing is cropped and nothing left empty.

export const WIDE = 16 / 9;
export const TALL = 2 / 3;

export type Row = { count: number; wide: number; height: number };

type Way = { cost: number; height: number; row: Row | null; from: Way | null };

// Of all the ways to split them into rows, takes the one whose heights follow the
// `sizes` best. They go from large to small, and are above zero. Null if there are
// too few to fill the width.
function planRows(sizes: number[], width: number): Row[] | null {
  const isBig = width > 900;
  const base = isBig ? 275 : width > 600 ? 225 : 195;
  const highest = isBig ? 370 : width > 600 ? 330 : width / WIDE + 1;
  const narrowest = isBig ? 128 : 104;
  // The best ways to place the first `end` of them, by what their last row is.
  const best: Map<string, Way>[] = [new Map([["", { cost: 0, height: 1e4, row: null, from: null }]])];
  for (let end = 1; end <= sizes.length; end++) {
    const ways = new Map<string, Way>();
    best.push(ways);
    let sum = 0;
    for (let count = 1; count <= Math.min(end, 9); count++) {
      sum += sizes[end - count];
      const wanted = base * Math.max(0.3, sum / count / sizes[0]) ** 0.4;
      for (let wide = 0; wide <= count; wide++) {
        const height = width / (wide * WIDE + (count - wide) * TALL);
        if (height > highest || height * (wide < count ? TALL : WIDE) < narrowest) continue;
        for (const before of best[end - count].values()) {
          const higher = Math.max(0, Math.log(height / before.height)); // than the row above it
          const cost = before.cost + count * Math.log(height / wanted) ** 2 + (higher > 0.02 ? 0.4 + 4 * higher : 0) + (wide === 0 || wide === count ? 0.12 : 0);
          const key = `${count}/${wide}`;
          if (cost < (ways.get(key)?.cost ?? Infinity)) ways.set(key, { cost, height, row: { count, wide, height }, from: before });
        }
      }
    }
  }
  let way: Way | null = [...best[sizes.length].values()].sort((a, b) => a.cost - b.cost)[0] ?? null;
  if (!way) return null;
  const rows: Row[] = [];
  for (; way?.row; way = way.from) rows.unshift(way.row);
  return rows;
}

// With only a show or two, the wall is narrower rather than the pictures huge.
export function planWall(sizes: number[], full: number): { width: number; rows: Row[] } {
  const sorted = sizes.map((size) => Math.max(size, 0.001));
  if (sorted.length === 0) return { width: full, rows: [] };
  for (let width = full; width > 100; width *= 0.94) {
    const rows = planRows(sorted, width);
    if (rows) return { width, rows };
  }
  // Only on a very narrow screen: one below the other.
  return { width: full, rows: sorted.map(() => ({ count: 1, wide: 1, height: full / WIDE })) };
}

// Which of a row get the wide places: those that need one, then the best of the
// row (or, in every second row, the last). Those without a wide photo come last.
export function chooseWide<T>(row: T[], wide: number, isOdd: boolean, needs: (item: T) => boolean, hasPhoto: (item: T) => boolean): Set<T> {
  const rank = (item: T) => (hasPhoto(item) ? (needs(item) ? 0 : 1) : 2);
  return new Set((isOdd ? row.toReversed() : row).toSorted((a, b) => rank(a) - rank(b)).slice(0, wide));
}

// How large a show should be. The best ratings stand out most; one without a
// rating is as small as the lowest.
export const ratingSize = (rating: string | null) => Math.max(0.2, rating === null ? 0 : (Number(rating) / 5) ** 4);
