import assert from "node:assert/strict";
import { test } from "node:test";
import { wordsFor } from "./words";

test("says what is being done", () => {
  assert.equal(wordsFor("/diary?month=2026-05"), "Opening your diary…");
  assert.equal(wordsFor("/diary?q=pilot&month=2026-05"), "Searching your diary…");
  assert.equal(wordsFor("/shows"), "Gathering the shows…");
  assert.equal(wordsFor("/shows?q=dark"), "Searching every show…");
  assert.equal(wordsFor("/shows?q=+"), "Gathering the shows…");
  assert.equal(wordsFor("/shows/12"), "Getting the show…");
  assert.equal(wordsFor("/shows/12/seasons/1"), "Getting the season…");
  assert.equal(wordsFor("/shows/12/seasons/1/episodes/3"), "Getting the episode…");
  assert.equal(wordsFor("/sign-in?next=%2Fdiary"), "Loading…");
});
