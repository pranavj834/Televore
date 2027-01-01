import assert from "node:assert/strict";
import { test } from "node:test";
import { isComplete, nextEpisode, progressOf, statusOf, toHours } from "./progress";

const aired = (key: string) => ({ key, isOut: true });
const upcoming = { key: "1-3", isOut: false };
const undated = { key: "1-4", isOut: false };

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

test("next is what follows the latest watched, then what was missed, then nothing", () => {
  const episodes = [aired("1-1"), aired("1-2"), aired("2-1"), { key: "2-2", isOut: false }];
  assert.equal(nextEpisode(episodes, []), "1-1");
  assert.equal(nextEpisode(episodes, ["1-2"]), "2-1", "not the one that was skipped");
  assert.equal(nextEpisode(episodes, ["1-2", "2-1"]), "1-1");
  assert.equal(nextEpisode(episodes, ["1-1", "1-2", "2-1"]), null, "what isn't out can't be next");
});

test("hours are whole, and never none", () => {
  assert.deepEqual([1, 89, 90, 3600].map(toHours), [1, 1, 2, 60]);
});

test("that a show was dropped goes before what they watched of it", () => {
  const [none, some, all] = [0, 1, 2].map((watched) => ({ aired: 2, watched }));
  assert.deepEqual([none, some, all].map((progress) => statusOf(progress, false)), [null, "WATCHING", "FINISHED"]);
  assert.deepEqual([none, some].map((progress) => statusOf(progress, true)), ["DROPPED", "DROPPED"]);
  assert.equal(statusOf({ aired: 0, watched: 0 }, false), null, "nothing out yet");
});
