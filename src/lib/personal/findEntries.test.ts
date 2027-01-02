import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ONLY, parseDiarySearch, searchPath } from "./diaryPath";
import { findEntries, type FindableEntry } from "./findEntries";

const bad = { id: 1, title: "Breaking Bad", externalId: "tvmaze:169" };
const thrones = { id: 2, title: "Game of Thrones", externalId: "tvmaze:82" };
const elite = { id: 3, title: "Élite", externalId: null };
const entry = (id: number, show: typeof elite | typeof bad, season: number | null, episode: number | null, episodeTitle: string | null, review: string | null = null): FindableEntry =>
  ({ id, show, seasonNumber: season, episodeNumber: episode, episodeTitle, review });
const long = `${"Slow at first. ".repeat(30)}But what a finale!`;
const diary = [
  entry(1, bad, 5, 14, "Ozymandias", "The best hour of television, isn’t it?"),
  entry(2, bad, 1, 1, "Pilot"),
  entry(3, bad, null, null, null, long),
  entry(4, thrones, 1, null, null, "Season 5 is where it slips 😬"),
  entry(5, thrones, 1, 10, "Fire and Blood", "Café scenes? None."),
  entry(6, elite, 10, 1, "Épisode un", "最高のドラマ"),
];
const find = (query: string) => [...findEntries(diary, query).ids].join();

describe("finding entries of the Diary", () => {
  test("by show, however it's written, and by its other names", () => {
    for (const query of ["breaking bad", "BREAKING", "bad", "breakingbad", "Во все тяжкие"]) assert.equal(find(query), "1,2,3", query);
    assert.equal(find("got"), "4,5");
    assert.equal(find("elite"), "6");
  });

  test("by season and episode, in any notation", () => {
    for (const query of ["s5e14", "S5 E14", "5x14", "season 5 episode 14", "Season 5, ep 14", "e14"]) assert.equal(find(query), "1", query);
    assert.equal(find("s1"), "2,4,5");
    assert.equal(find("season 1 bad"), "2", "with a show");
    assert.equal(find("thrones s1"), "4,5", "a season and its episodes");
    assert.equal(find("episode 1"), "2,6", "1 isn't 10 or 14");
    assert.equal(find("season 5"), "1,4", "also where a review says so");
    assert.equal(find("ozymandias"), "1");
    assert.equal(find("episode un"), "6");
    assert.equal(find("s9"), "");
  });

  test("by what was written, each word, in any order, with or without accents", () => {
    assert.equal(find("television best"), "1");
    assert.equal(find("isnt"), "1");
    assert.equal(find("cafe"), "5");
    assert.equal(find("telev"), "1", "unfinished");
    assert.equal(find("vision"), "", "not the middle of a word");
    assert.equal(find("pilot television"), "", "not from two entries");
    assert.equal(find("bad finale"), "3", "a title and a review together");
    assert.equal(find("ドラマ"), "6");
    assert.equal(find("😬"), "4");
  });

  test("something far down in a long review is said to be there", () => {
    assert.deepEqual([...findEntries(diary, "finale").deep], [3]);
    assert.deepEqual([...findEntries(diary, "slow").deep], []);
    assert.deepEqual([...findEntries(diary, "breaking").deep], []);
  });

  test("typos only if there's nothing as typed", () => {
    for (const [query, ids] of [["braeking bad", "1,2,3"], ["ozymandius", "1"], ["braeking bad s1", "2"]]) {
      const { ids: found, isClosest } = findEntries(diary, query);
      assert.deepEqual([[...found].join(), isClosest], [ids, true], query);
    }
    assert.equal(findEntries(diary, "breaking").isClosest, false);
    for (const query of ["zzzzzz", "pilot zzz", "!!!", "(", "%", "constructor", "\\", ""]) assert.deepEqual([find(query), findEntries(diary, query).isClosest], ["", false], query);
    assert.equal([...findEntries([], "anything").ids].length, 0);
  });

  test("a large diary with long reviews is searched quickly", () => {
    const many = Array.from({ length: 10_000 }, (_, i) => entry(i, { id: i % 500, title: `Show number ${i % 500}`, externalId: `tvmaze:${i % 500}` }, 1, i % 20, `Part ${i}`, i % 2 ? `${"A thoughtful opinion about what happened. ".repeat(12)}${i}` : null));
    const start = performance.now();
    assert.equal(findEntries(many, "thoughtful 4711").ids.size, 1);
    const ms = performance.now() - start;
    assert.ok(ms < 1500, `${Math.round(ms)} ms`);
    console.log(`10,000 entries: ${Math.round(ms)} ms`);
  });
});

test("the address of a search, and back", () => {
  const search = { query: "a & b", only: ["rated", "undated"] as (keyof typeof ONLY)[], month: "2024-02" };
  assert.equal(searchPath(search, 2), "/diary?q=a+%26+b&only=rated+undated&month=2024-02&page=2");
  assert.deepEqual(parseDiarySearch(Object.fromEntries(new URLSearchParams(searchPath(search).split("?")[1]))), search);
  assert.equal(searchPath({ query: "", only: [], month: null }), "/diary");
  assert.deepEqual(parseDiarySearch({ q: ["  x ", "y"], only: "toString undated nonsense rated", month: "2024-13" }), { query: "x", only: ["rated", "undated"], month: null });
  assert.equal(parseDiarySearch({ q: `${"x".repeat(99)}😀` }).query, "x".repeat(99));
});
