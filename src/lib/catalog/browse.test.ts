import assert from "node:assert/strict";
import { test } from "node:test";
import { letterOf, letterPages, pageOf, showsPath, sortByTitle } from "./browse";

const named = (...titles: string[]) => titles.map((title) => ({ title }));

test("titles are sorted without their article, and numbers by size", () => {
  const sorted = sortByTitle(named("The Wire", "a Million Little Things", "Élite", "24", "9-1-1", "Zorro", "The Office", "A", "The"));
  assert.deepEqual(sorted.map(({ title }) => title), ["9-1-1", "24", "A", "Élite", "a Million Little Things", "The Office", "The", "The Wire", "Zorro"]);
});

test("letters lead to the page they start on", () => {
  assert.deepEqual(["The Office", "Élite", "'Allo 'Allo!", "24", "Дом", "¿Qué?"].map(letterOf), ["O", "E", "A", "#", "#", "Q"]);
  const shows = named(...Array.from({ length: 60 }, (_, i) => `A${i}`), "B");
  assert.deepEqual(letterPages(shows), [{ letter: "A", page: 1 }, { letter: "B", page: 2 }]);
});

test("every show is on exactly one page, and odd page numbers are harmless", () => {
  const all = Array.from({ length: 101 }, (_, i) => i);
  assert.deepEqual([1, 2, 3].flatMap((page) => pageOf(all, page).shown), all);
  assert.deepEqual(["0", "-1", "x", undefined, "1.5", "99"].map((page) => pageOf(all, page).page), [1, 1, 1, 1, 1, 3]);
  assert.deepEqual(pageOf([], "2"), { page: 1, pages: 1, shown: [] });
});

test("addresses keep the search", () => {
  assert.equal(showsPath(""), "/shows");
  assert.equal(showsPath("saul goodman"), "/shows?q=saul+goodman");
  assert.equal(showsPath("a&b", 2), "/shows?q=a%26b&page=2");
});
