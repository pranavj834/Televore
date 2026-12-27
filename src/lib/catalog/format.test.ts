import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  episodeCode,
  episodeTitle,
  formatDate,
  formatRating,
  formatRuntime,
  formatSeasonDates,
  formatYears,
  isUpcoming,
  longestWord,
  paragraphs,
  plural,
  seasonLabel,
  seasonName,
  summarize,
} from "./format";
import { toEpisodeItem } from "./episodeItems";

const day = (text: string) => new Date(`${text}T00:00:00Z`);

describe("dates", () => {
  test("calendar days never move, whatever the time zone", () => {
    const original = process.env.TZ;
    try {
      for (const zone of ["UTC", "America/Los_Angeles", "Pacific/Honolulu", "Asia/Kolkata", "Pacific/Kiritimati"]) {
        process.env.TZ = zone;
        assert.equal(formatDate(day("2008-01-20")), "Jan 20, 2008", zone);
        assert.equal(formatDate(day("2019-12-31")), "Dec 31, 2019", zone);
        assert.equal(formatYears(day("2008-01-01"), day("2013-12-31"), "Ended"), "2008–2013", zone);
      }
    } finally {
      process.env.TZ = original;
    }
  });

  test("missing dates", () => {
    assert.equal(formatDate(null), null);
    assert.equal(formatYears(null, null, "Running"), null);
  });

  test("years of a show", () => {
    assert.equal(formatYears(day("2016-07-15"), null, "Running"), "2016–present");
    assert.equal(formatYears(day("2014-01-12"), null, "To Be Determined"), "2014–");
    assert.equal(formatYears(day("2019-05-06"), day("2019-06-03"), "Ended"), "2019");
    assert.equal(formatYears(day("2019-05-06"), null, "Ended"), "2019");
  });

  test("upcoming means after today", () => {
    const today = new Date("2026-12-17T23:30:00Z");
    assert.equal(isUpcoming(day("2026-12-18"), today), true);
    assert.equal(isUpcoming(day("2026-12-17"), today), false);
    assert.equal(isUpcoming(null, today), false);
  });
});

test("runtimes", () => {
  assert.equal(formatRuntime(45), "45 min");
  assert.equal(formatRuntime(60), "60 min");
  assert.equal(formatRuntime(95), "95 min");
  assert.equal(formatRuntime(120), "2 h");
  assert.equal(formatRuntime(125), "2 h 5 min");
  assert.equal(formatRuntime(462), "7 h 42 min");
  for (const missing of [null, 0, -5, NaN]) assert.equal(formatRuntime(missing), null);
});

test("ratings, counts and titles", () => {
  assert.equal(formatRating(8), "8.0");
  assert.equal(formatRating(9.25), "9.3");
  assert.equal(formatRating(null), null);
  assert.equal(plural(1, "episode"), "1 episode");
  assert.equal(plural(1024, "episode"), "1,024 episodes");
  assert.equal(plural(2, "series", "series"), "2 series");
  assert.equal(episodeTitle(null, 4), "Episode 4");
  assert.equal(episodeTitle("  ", 4), "Episode 4");
  assert.equal(episodeTitle("Pilot", 1), "Pilot");
});

test("season names keep useful subtitles only", () => {
  assert.deepEqual(seasonName(2, "Book Two: Earth", "Avatar"), { name: "Season 2", subtitle: "Book Two: Earth" });
  assert.deepEqual(seasonName(1, null, "Dark"), { name: "Season 1", subtitle: null });
  assert.deepEqual(seasonName(1, "Season 1", "Dark"), { name: "Season 1", subtitle: null });
  assert.deepEqual(seasonName(8, "S8", "24"), { name: "Season 8", subtitle: null });
  assert.deepEqual(seasonName(1, "Stranger Things", "Stranger Things"), { name: "Season 1", subtitle: null });
  assert.deepEqual(seasonName(2, "Stranger Things 2", "Stranger Things"), { name: "Season 2", subtitle: "Stranger Things 2" });
});

test("seasons numbered by year read naturally", () => {
  assert.equal(seasonLabel(8), "Season 8");
  assert.equal(seasonLabel(1987), "1987 season");
  assert.equal(episodeCode(8, 3), "S8 E3");
  assert.equal(episodeCode(1987, 3), "1987 E3");
  for (const title of [null, "1987", "Season 1987"]) assert.deepEqual(seasonName(1987, title, "Soap"), { name: "1987 season", subtitle: null });
  const dates = (first: string, last: string) => ({ first: day(first), last: day(last) });
  assert.equal(formatSeasonDates(2, dates("2008-11-01", "2009-02-01")), "2008");
  assert.equal(formatSeasonDates(1982, dates("1982-01-04", "1982-01-15")), "Jan 4 – Jan 15");
  assert.equal(formatSeasonDates(1984, dates("1984-01-02", "1984-01-02")), "Jan 2");
  assert.equal(formatSeasonDates(2022, dates("2022-10-01", "2023-01-05")), "Oct 1, 2022 – Jan 5, 2023");
});

test("a season's name isn't shown if it's only a range of episode numbers", () => {
  for (const title of ["#1 - #8", "#957 - #1004", "#1156 -", "#1 – #24"]) assert.equal(seasonName(1999, title, "One Piece").subtitle, null, title);
  for (const title of ["Survivor 41", "Part 1 and Part 2", "Series IV - 1967 Vol. 2", "#1 Fans"]) assert.equal(seasonName(3, title, "Show").subtitle, title);
});

test("descriptions", () => {
  assert.deepEqual(paragraphs("One.\n\nTwo,\nstill two.\n\n\n"), ["One.", "Two,\nstill two."]);
  assert.deepEqual(paragraphs(null), []);
  assert.equal(summarize("Short."), "Short.");
  assert.equal(summarize(null), undefined);
  const long = summarize("word ".repeat(100), 40)!;
  assert.ok(long.length <= 40 && long.endsWith("word…"), long);
});

test("episode list items", () => {
  const item = toEpisodeItem(7, { id: 9, seasonNumber: 2 }, {
    id: 41,
    episodeNumber: 3,
    title: null,
    airDate: day("2011-04-17"),
    runtimeMinutes: 58,
    description: null,
    imageUrl: null,
    externalRating: 8.1,
  }, { ended: true, lastAired: 2 });
  assert.deepEqual(item, {
    id: 41,
    key: "2-3",
    seasonNumber: 2,
    episodeNumber: 3,
    title: "Episode 3",
    code: "S2 E3",
    href: "/shows/7/seasons/2-9/episodes/3-41",
    airDate: "Apr 17, 2011",
    airDay: "2011-04-17",
    upcoming: false,
    isOut: true,
    runtime: "58 min",
    rating: "8.1",
    description: null,
    imageUrl: null,
  });
});

test("the longest word: hyphens and spaces are where a line can break", () => {
  assert.deepEqual(["Arrested Development", "Spider-Man", "24", ""].map(longestWord), [11, 6, 2, 1]);
});
