import assert from "node:assert/strict";
import { test } from "node:test";
import { isComplete, progressOf } from "./progress";

const aired = (key: string) => ({ key, airDate: "Jan 20, 2008", upcoming: false });
const upcoming = { key: "1-3", airDate: "Jan 20, 2090", upcoming: true };
const undated = { key: "1-4", airDate: null, upcoming: false };

test("counts the watched episodes among those that have aired", () => {
  const episodes = [aired("1-1"), aired("1-2"), upcoming, undated];
  assert.deepEqual(progressOf(episodes, []), { aired: 2, watched: 0 });
  assert.deepEqual(progressOf(episodes, ["1-1"]), { aired: 2, watched: 1 });
  // Marks of other seasons, and of episodes that don't count, change nothing.
  assert.deepEqual(progressOf(episodes, ["1-1", "2-1", "1-4"]), { aired: 2, watched: 1 });
});

test("complete once every aired episode is watched, and never without any", () => {
  assert.equal(isComplete(progressOf([aired("1-1"), upcoming], ["1-1"])), true);
  assert.equal(isComplete(progressOf([aired("1-1"), aired("1-2")], ["1-1"])), false);
  assert.equal(isComplete(progressOf([upcoming], [])), false);
  assert.equal(isComplete(progressOf([], [])), false);
});
