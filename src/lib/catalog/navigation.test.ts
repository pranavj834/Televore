import assert from "node:assert/strict";
import { test } from "node:test";
import { adjacentEpisodes, adjacentSeasons } from "./navigation";

const season = (seasonNumber: number, count: number) => ({
  seasonNumber,
  episodes: Array.from({ length: count }, (_, i) => ({ episodeNumber: i + 1, title: `S${seasonNumber}E${i + 1}` })),
});
// Out of order on purpose, with an empty announced season at the end.
const seasons = [season(2, 2), season(1, 3), season(3, 0)];
const where = (step: { seasonNumber: number; episodeNumber: number } | null) =>
  step && `${step.seasonNumber}-${step.episodeNumber}`;

test("previous and next episode, across seasons", () => {
  const at = (s: number, e: number) => {
    const { previous, next } = adjacentEpisodes(seasons, s, e);
    return [where(previous), where(next)];
  };
  assert.deepEqual(at(1, 1), [null, "1-2"]);
  assert.deepEqual(at(1, 3), ["1-2", "2-1"]);
  assert.deepEqual(at(2, 1), ["1-3", "2-2"]);
  assert.deepEqual(at(2, 2), ["2-1", null]); // season 3 has no episodes
  assert.deepEqual(at(9, 9), [null, null]);
  assert.equal(adjacentEpisodes(seasons, 1, 3).next?.title, "S2E1");
});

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
