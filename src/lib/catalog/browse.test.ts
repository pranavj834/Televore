import assert from "node:assert/strict";
import { test } from "node:test";
import { filterOf, FILTERS, pageOf, parseFilter, showsPath, sortByTitle } from "./browse";

const named = (...titles: string[]) => titles.map((title) => ({ title }));

test("titles are sorted without their article, and numbers by size", () => {
  const sorted = sortByTitle(named("The Wire", "a Million Little Things", "Élite", "24", "9-1-1", "Zorro", "The Office", "A", "The"));
  assert.deepEqual(sorted.map(({ title }) => title), ["9-1-1", "24", "A", "Élite", "a Million Little Things", "The Office", "The", "The Wire", "Zorro"]);
});

test("each title is under one letter, the numbers, or other alphabets", () => {
  const titles = ["The Office", "Élite", "Øen", "'Allo 'Allo!", "#BlackAF", "¿Qué?", "24", "9-1-1", "Дом", "Σαββατο", "ワンピース", "?!"];
  assert.deepEqual(titles.map(filterOf), ["O", "E", "O", "A", "B", "Q", "0-9", "0-9", "other", "other", "other", "other"]);
  assert.ok(titles.every((title) => FILTERS.includes(filterOf(title))));
  assert.deepEqual(["b", "B", "0-9", "Other", "", "bb", "#", undefined].map(parseFilter), ["B", "B", "0-9", "other", null, null, null, null]);
});

test("every show is on exactly one page, and odd page numbers are harmless", () => {
  const all = Array.from({ length: 101 }, (_, i) => i);
  assert.deepEqual([1, 2, 3].flatMap((page) => pageOf(all, page).shown), all);
  assert.deepEqual(["0", "-1", "x", undefined, "1.5", "99"].map((page) => pageOf(all, page).page), [1, 1, 1, 1, 1, 3]);
  assert.deepEqual(pageOf([], "2"), { page: 1, pages: 1, shown: [] });
});

test("addresses keep the search or the letter", () => {
  assert.equal(showsPath({}), "/shows");
  assert.equal(showsPath({ query: "saul goodman" }), "/shows?q=saul+goodman");
  assert.equal(showsPath({ query: "a&b", page: 2 }), "/shows?q=a%26b&page=2");
  assert.equal(showsPath({ filter: "S", page: 3 }), "/shows?letter=S&page=3");
});
