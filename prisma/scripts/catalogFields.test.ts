import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import {
  dateOf,
  episodeFields,
  findChanges,
  genreNamesOf,
  htmlToText,
  seasonFields,
  showFields,
} from "./catalogFields";
import type { Catalog, CatalogShow } from "./tvmaze";

describe("htmlToText", () => {
  test("keeps every word and drops the formatting", () => {
    assert.equal(
      htmlToText("<p><b>Breaking Bad</b> follows <i>Walter White</i>, a teacher.</p>"),
      "Breaking Bad follows Walter White, a teacher.",
    );
  });

  test("keeps paragraphs and line breaks", () => {
    assert.equal(htmlToText("<p>One.</p><p>Two.</p>"), "One.\n\nTwo.");
    assert.equal(htmlToText("<p>One.</p>\n  <p>Two.</p>"), "One.\n\nTwo.");
    assert.equal(htmlToText("<p>Line one<br>line two<br/>three</p>"), "Line one\nline two\nthree");
    assert.equal(htmlToText("Before<p>Inside</p>After"), "Before\n\nInside\n\nAfter");
    assert.equal(htmlToText("<p>One.</p><p></p><p> </p><p>Two.</p>"), "One.\n\nTwo.");
  });

  test("spaces work as in a browser", () => {
    assert.equal(htmlToText("<p>  A   lot\n of\tspace  </p>"), "A lot of space");
    assert.equal(htmlToText("<p>Bold<b> </b>gap</p>"), "Bold gap");
  });

  test("decodes characters, once", () => {
    assert.equal(htmlToText("Tom &amp; Jerry&#39;s &quot;Show&quot;"), `Tom & Jerry's "Show"`);
    assert.equal(htmlToText("caf&#233; &#x2014; na&iuml;ve"), "café — na&iuml;ve");
    assert.equal(htmlToText("a&nbsp;b"), "a b");
    // Text that looks like HTML stays text.
    assert.equal(htmlToText("&lt;b&gt;not bold&lt;/b&gt;"), "<b>not bold</b>");
    assert.equal(htmlToText("&amp;lt;"), "&lt;");
    assert.equal(htmlToText("&#99999999;"), "&#99999999;");
  });

  test("keeps text in any alphabet", () => {
    assert.equal(htmlToText("<p>पंचायत &amp; మీర్జాపూర్</p>"), "पंचायत & మీర్జాపూర్");
  });

  test("returns null when there is no text", () => {
    assert.equal(htmlToText(""), null);
    assert.equal(htmlToText("<p></p>"), null);
    assert.equal(htmlToText("<p> <br> </p>"), null);
  });
});

describe("values", () => {
  test("dates are calendar days at midnight UTC", () => {
    assert.equal(dateOf("2008-01-20")?.toISOString(), "2008-01-20T00:00:00.000Z");
    assert.equal(dateOf(null), null);
    assert.throws(() => dateOf("20 January 2008"));
    assert.throws(() => dateOf("2008-13-45"));
  });

  test("genre names without blanks or repeats", () => {
    const show = { genres: ["Drama", " Crime ", "", "Drama"] } as CatalogShow;
    assert.deepEqual(genreNamesOf(show), ["Drama", "Crime"]);
  });
});

describe("findChanges", () => {
  test("only lists what differs", () => {
    const row = { title: "Dark", rating: 8.5, date: new Date("2017-12-01") };
    assert.equal(findChanges(row, { title: "Dark", rating: 8.5, date: new Date("2017-12-01") }), null);
    assert.deepEqual(findChanges(row, { title: "Dark", rating: 8.6, date: row.date }), { rating: 8.6 });
  });

  test("a missing value in the catalog never erases a stored one", () => {
    const row = { title: "Dark", rating: 8.5 as number | null };
    const fromCatalog: typeof row = { title: "Dark", rating: null };
    assert.equal(findChanges(row, fromCatalog), null);
  });
});

describe("the real catalog", () => {
  const catalog: Catalog = JSON.parse(readFileSync("prisma/data/catalog.json", "utf8"));
  const shows = catalog.shows;
  const seasons = shows.flatMap((show) => show.seasons);
  const episodes = seasons.flatMap((season) => season.episodes);
  const summaries = [...shows, ...seasons, ...episodes].flatMap((r) => r.summary ?? []);

  test("every record converts", () => {
    for (const show of shows) showFields(show);
    for (const season of seasons) seasonFields(season);
    for (const episode of episodes) episodeFields(episode);
  });

  test("descriptions keep all their words and paragraphs, and no HTML", () => {
    // Every character except spaces, in order. The catalog's only entity is &amp;.
    const characters = (text: string) => text.replace(/\s/g, "");
    for (const html of summaries) {
      const text = htmlToText(html);
      if (text === null) continue;
      assert.equal(
        characters(text),
        characters(html.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&")),
        html,
      );
      assert.doesNotMatch(text, /<\/?[a-z]+>|&[a-z]+;/i, html);
      const paragraphs = (html.match(/<p>/g) ?? []).length;
      assert.ok(text.split("\n\n").length <= Math.max(paragraphs, 1), html);
    }
  });

  test("Breaking Bad", () => {
    const show = shows.find((s) => s.name === "Breaking Bad")!;
    assert.deepEqual(
      { ...showFields(show), description: undefined, posterUrl: undefined },
      {
        title: "Breaking Bad",
        description: undefined,
        posterUrl: undefined,
        language: "English",
        status: "Ended",
        country: "United States",
        network: "AMC",
        premiereDate: new Date("2008-01-20T00:00:00Z"),
        // TVmaze counts the 2019 film El Camino, filed as a special.
        endDate: new Date("2019-10-11T00:00:00Z"),
        averageRuntimeMinutes: show.averageRuntime,
        externalRating: show.rating.average,
      },
    );
    assert.deepEqual(genreNamesOf(show), show.genres);
    assert.equal(seasonFields(show.seasons[0]).premiereDate?.toISOString().slice(0, 10), "2008-01-20");
    const pilot = episodeFields(show.seasons[0].episodes[0]);
    assert.equal(pilot.title, "Pilot");
    assert.match(pilot.description ?? "", /chemistry teacher/i);
    assert.match(pilot.imageUrl ?? "", /^https:\/\/static\.tvmaze\.com\//);
  });
});
