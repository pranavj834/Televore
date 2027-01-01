import assert from "node:assert/strict";
import { test } from "node:test";
import { filterOf, FILTERS, namesOf, pageOf, parseFilter, parseSort, showsPath, sortByTitle, sortShows } from "./browse";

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

test("orders: what's unknown comes last, and equal shows stay in order of title", () => {
  const show = (title: string, year: number | null, externalRating: number | null) =>
    ({ title, premiereDate: year === null ? null : new Date(Date.UTC(year, 0, 1)), externalRating, color: { hue: 30, chroma: 0.1 } });
  const shows = [show("The Beta", 2001, 8), show("Delta", null, null), show("Alpha", 2010, 8), show("Gamma", 1950, 9.1)];
  const order = (sort: Parameters<typeof sortShows>[1]) => sortShows(shows, sort).map(({ title }) => title).join();
  assert.equal(order("title"), "Alpha,The Beta,Delta,Gamma");
  assert.equal(order("rating"), "Gamma,Alpha,The Beta,Delta");
  assert.equal(order("new"), "Alpha,The Beta,Gamma,Delta");
  assert.equal(shows[0].title, "The Beta", "the list itself isn't changed");
  assert.deepEqual(["title", "rating", "toString", "", undefined].map(parseSort), ["title", "rating", null, null, null]);
});

test("addresses keep the genre and order, and leave out what goes without saying", () => {
  assert.equal(showsPath({ sort: "color" }), "/shows");
  assert.equal(showsPath({ query: "a b", sort: "color" }), "/shows?q=a+b&sort=color", "a search has another order of its own");
  assert.equal(showsPath({ genre: "Science-Fiction", sort: "rating", page: 2 }), "/shows?genre=Science-Fiction&sort=rating&page=2");
});

test("shows with the same name are told apart by year, and by country if that's the same", () => {
  const show = (id: number, title: string, year: number, country: string) => ({ id, title, premiereDate: new Date(Date.UTC(year, 5, 1)), country });
  const all = [show(1, "The Office", 2001, "UK"), show(2, "The Office", 2005, "US"), show(3, "The Traitors", 2022, "UK"), show(4, "The Traitors", 2022, "Australia"), show(5, "Dark", 2017, "Germany")];
  assert.deepEqual([...namesOf(all, all).values()], ["The Office (2001)", "The Office (2005)", "The Traitors (UK, 2022)", "The Traitors (Australia, 2022)", "Dark"]);
});
