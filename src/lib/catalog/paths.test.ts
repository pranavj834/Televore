import assert from "node:assert/strict";
import { test } from "node:test";
import { episodePath, parseRouteNumber, seasonPath, showPath, tvmazeUrl } from "./paths";

test("page addresses", () => {
  assert.equal(showPath(12), "/shows/12");
  assert.equal(seasonPath(12, 3), "/shows/12/seasons/3");
  assert.equal(episodePath(12, 3, 7), "/shows/12/seasons/3/episodes/7");
});

test("only plain whole numbers are accepted from addresses", () => {
  assert.equal(parseRouteNumber("12"), 12);
  assert.equal(parseRouteNumber("0"), 0);
  assert.equal(parseRouteNumber("2147483647"), 2147483647);
  for (const bad of ["", "abc", "012", "+12", "-1", "1.5", "1e3", " 12", "12 ", "0x1f", "١٢", "2147483648", "99999999999999"]) {
    assert.equal(parseRouteNumber(bad), null, JSON.stringify(bad));
  }
  assert.equal(parseRouteNumber("0", 1), null); // show IDs start at 1
});

test("links to TVmaze, only for TVmaze IDs", () => {
  assert.equal(tvmazeUrl("tvmaze:169"), "https://www.tvmaze.com/shows/169");
  assert.equal(tvmazeUrl(null), null);
  assert.equal(tvmazeUrl("tmdb:1396"), null);
  assert.equal(tvmazeUrl("tvmaze:169/../x"), null);
});
