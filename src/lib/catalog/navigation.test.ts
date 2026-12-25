import assert from "node:assert/strict";
import { test } from "node:test";
import { adjacentSeasons } from "./navigation";

// Out of order on purpose.
const seasons = [2, 1, 3].map((seasonNumber) => ({ seasonNumber }));

test("previous and next season, including announced ones", () => {
  const at = (s: number) => {
    const { previous, next } = adjacentSeasons(seasons, s);
    return [previous?.seasonNumber ?? null, next?.seasonNumber ?? null];
  };
  assert.deepEqual(at(1), [null, 2]);
  assert.deepEqual(at(2), [1, 3]);
  assert.deepEqual(at(3), [2, null]);
  assert.deepEqual(at(7), [null, null]);
});
