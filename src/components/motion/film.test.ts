import assert from "node:assert/strict";
import { test } from "node:test";
import { across, blend, bright, MELTED, pair, softened, together, waiting } from "./film";
import { MAX, type Block } from "./liquid";

const block = (id: string | undefined, x: number, size = 50): Block => ({ id, flip: false, x, y: 100, w: size, h: size, wl: 5, wr: 0, k: [8, 8, 8, 8], c: [0.2, 0.4, 0.6] });
const stage = { x: 500, y: 400, far: 800, small: 1 };
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.01, `${a} is about ${b}`);

test("the same show stays together, and the others go by size", () => {
  const parts = pair([block("a", 0), block("b", 100), block("c", 200)], [block("x", 0), block("b", 300)]);
  assert.equal(parts[1].from.id, "b");
  assert.equal(parts[0].from.id, "a");
  assert.equal(parts.length, 3, "the one that's left goes into another");
  assert.ok(parts.every(({ to }) => to !== null));
});

test("every new block comes from somewhere, however few old ones there are", () => {
  const to = Array.from({ length: MAX }, (_, i) => block(`n${i}`, i * 10));
  const parts = pair([block("a", 0)], to);
  assert.equal(parts.length, MAX);
  assert.equal(new Set(parts.map(({ slot }) => slot)).size, MAX, "each has a place of its own");
  assert.ok(pair(to, to).length <= MAX);
});

test("both films start at the old blocks and end exactly at the new ones", () => {
  const [from, to] = [[block("a", 0), block("b", 100)], [block("b", 700, 80), block("c", 900, 20)]];
  const parts = pair(from, to);
  for (const film of [(t: number) => together(parts, t, 0, stage), (t: number) => across(parts, t, stage)]) {
    film(0).forEach((drawn, i) => close(drawn.x, parts[i].from.x));
    film(1).forEach((drawn, i) => {
      for (const key of ["x", "y", "w", "h", "wl", "wr"] as const) close(drawn[key], parts[i].to![key]);
      drawn.c.forEach((value, k) => close(value, parts[i].to!.c[k]));
    });
  }
});

test("nothing jumps when the next page turns up while the shape is waiting", () => {
  const from = [block("a", 0), block("b", 1000)];
  const [before, after] = [together(waiting(from), MELTED, 1, stage), together(pair(from, [block("a", 600), block("b", 200)]), MELTED, 1, stage)];
  before.forEach((drawn, i) => {
    close(drawn.x, after[i].x);
    close(drawn.y, after[i].y);
  });
  close(blend(before[0], after[1], 0).x, before[0].x);
  close(blend(before[0], after[1], 1).x, after[1].x);
});

test("softened blocks begin where they were", () => {
  assert.deepEqual(softened([block("a", 3)], 0, 0), [block("a", 3)]);
});

test("melted colors are bright, and grays don't get a color of their own", () => {
  assert.deepEqual(bright([1, 1, 1]), [1, 1, 1]);
  assert.equal(Math.max(...bright([0.1, 0.05, 0.02])), 1);
});
