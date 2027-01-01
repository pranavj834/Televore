import assert from "node:assert/strict";
import test from "node:test";
import { enlarged, originalOf } from "./artworkPath";
import showPosters from "./showPosters.json";

const url = "https://static.tvmaze.com/uploads/images/original_untouched/12/3456.jpg";

test("an address leads back to the same picture", () => {
  assert.equal(enlarged(url), "/api/artwork/12/3456.jpg");
  assert.equal(originalOf("12", "3456.jpg"), url);
});

test("leaves other addresses alone", () => {
  assert.equal(enlarged(null), null);
  for (const other of ["https://example.com/12/3456.jpg", `${url}?a=b`, url.replace("jpg", "svg")]) assert.equal(enlarged(other), other);
});

test("only stands for TVmaze's artwork", () => {
  for (const [folder, file] of [["..", "3.jpg"], ["1", "../2.jpg"], ["1", "2.svg"], ["1", "2.jpg?x"], ["1", "2.jpg\n"], ["", "2.jpg"], ["1%2f", "2.jpg"], ["1", "1234567890.jpg"]]) {
    assert.equal(originalOf(folder, file), null, `${folder}/${file}`);
  }
});

test("the list of other posters has only TVmaze's artwork, and nothing that stays as it is", () => {
  for (const [listed, { url, small }] of Object.entries(showPosters as Record<string, { url: string; small: boolean }>)) {
    assert.ok([listed, url].every((address) => enlarged(address).startsWith("/api/artwork/")), listed);
    assert.ok(small || url !== listed, listed);
  }
});
