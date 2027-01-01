import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { addDays, addMonths, addToMonth, firstWeekday, formatDay, isDay, isMonth, localToday, nearestDay, rangeFor, todayIn } from "./days";
import { cleanReview, isRewatch, latestRating, orderEntries, reviewLength, type Entry } from "./entry";
import { parseRating, RATING_LENGTH, starFill } from "./rating";

describe("ratings", () => {
  const rating = (typed: string) => {
    const parsed = parseRating(typed);
    return parsed.ok ? parsed.rating : "refused";
  };

  test("keep every digit, and zero isn't unrated", () => {
    const long = `4.${"1234567890".repeat(20)}1`;
    for (const typed of ["0", "5", "4.3", "0.05", "3.14159265358979323846", long]) assert.equal(rating(typed), typed);
    assert.equal(rating(""), null);
    assert.equal(rating("  "), null);
  });

  test("the same number typed differently", () => {
    for (const [typed, expected] of [["4,3", "4.3"], [".5", "0.5"], ["4.", "4"], ["04.50", "4.5"], ["0.0", "0"], ["5.000", "5"], [" 2 ", "2"]]) {
      assert.equal(rating(typed), expected, typed);
    }
  });

  test("anything else is refused, never rounded into range", () => {
    // As a JavaScript number, the first is exactly 5.
    for (const typed of ["5.00000000000000000000001", "5.1", "6", "10", "-1", "+1", "1e0", ".", ",", "4.3.1", "four", "NaN", "Infinity", "٤", "4 3"]) {
      assert.equal(rating(typed), "refused", typed);
    }
    assert.notEqual(rating(`4.${"1".repeat(RATING_LENGTH - 2)}`), "refused");
    assert.equal(rating(`4.${"1".repeat(RATING_LENGTH - 1)}`), "refused");
  });

  test("4.3 fills four stars and part of the fifth", () => {
    const fills = (value: string | null) => [1, 2, 3, 4, 5].map((star) => Math.round(starFill(value, star) * 100));
    assert.deepEqual(fills("4.3"), [100, 100, 100, 100, 30]);
    assert.deepEqual(fills("0"), [0, 0, 0, 0, 0]);
    assert.deepEqual(fills(null), [0, 0, 0, 0, 0]);
  });
});

describe("days", () => {
  test("only days that exist", () => {
    for (const day of ["2026-12-23", "2024-02-29", "1912-01-01"]) assert.ok(isDay(day), day);
    for (const day of ["2026-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "0999-12-31", "0000-01-01", "2026-1-1", "2026-12-23T00:00", ""]) {
      assert.ok(!isDay(day), day);
    }
  });

  test("today depends on where you are", () => {
    const now = new Date("2026-12-23T20:00:00Z");
    assert.equal(todayIn("Asia/Kolkata", now), "2026-12-24");
    assert.equal(todayIn("Pacific/Honolulu", now), "2026-12-23");
    assert.equal(todayIn("Not/AZone", now), "2026-12-23");
    assert.equal(localToday(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
  });

  test("moving around never lands on a day that doesn't exist, or a future one", () => {
    const today = "2026-12-23";
    const range = { earliest: "2008-01-20", today };
    const anyDay = { earliest: null, today };
    assert.equal(addMonths("2026-01-31", 1, range), "2026-02-28");
    assert.equal(addMonths("2026-01-15", -1, range), "2025-12-15");
    assert.equal(addMonths("2026-11-30", 1, range), today);
    assert.equal(addMonths("2008-02-10", -1, range), "2008-01-20");
    assert.equal(addMonths("2008-02-10", -12, anyDay), "2007-02-10");
    assert.equal(addMonths("1000-01-15", -120, anyDay), "1000-01-01");
    assert.equal(nearestDay(2008, 1, 3, range), "2008-01-20");
    assert.equal(addMonths("2024-02-29", 12, range), "2025-02-28");
    assert.equal(nearestDay(2026, 12, 31, range), today);
    assert.equal(addDays("2024-02-28", 1), "2024-02-29");
    assert.equal(addDays("2026-01-01", -1), "2025-12-31");
    assert.equal(firstWeekday(2026, 12), 2); // a Tuesday
    assert.equal(formatDay("2026-12-23"), "Dec 23, 2026");
  });

  test("days start at the first known air date, and missing ones aren't made up", () => {
    const today = "2026-12-23";
    assert.deepEqual(rangeFor(["2009-03-08", null, "2008-01-20", "2027-01-01"], today), { earliest: "2008-01-20", today });
    assert.deepEqual(rangeFor([null], today), { earliest: null, today });
    assert.deepEqual(rangeFor([], today), { earliest: null, today });
    // Out today, where it's already tomorrow.
    assert.deepEqual(rangeFor(["2026-12-24"], today), { earliest: today, today });
  });
});

describe("rewatches", () => {
  let id = 0;
  const viewing = (finishedOn: string | null, saidRewatch = false): Entry =>
    ({ id: ++id, isViewing: true, finishedOn, saidRewatch, rating: null, review: null, version: "" });
  const rewatches = (entries: Entry[]) => entries.map((entry) => isRewatch(entry, entries));

  test("by date, not by when they were logged", () => {
    const [later, first, middle] = [viewing("2024-05-01"), viewing("2010-05-01"), viewing("2015-05-01")];
    assert.deepEqual(rewatches([later, first, middle]), [true, false, true]);
    assert.deepEqual(rewatches([later, middle]), [true, false], "without the first, the next one is");
    assert.deepEqual(rewatches([later, { ...first, finishedOn: "2025-01-01" }, middle]), [true, true, false]);
  });

  test("on the same day, the one logged first", () => {
    const [a, b] = [viewing("2024-05-01"), viewing("2024-05-01")];
    assert.deepEqual(rewatches([b, a]), [true, false]);
  });

  test("the first can be called a rewatch; undated ones only are if someone says so, and count for nothing else", () => {
    assert.deepEqual(rewatches([viewing("2024-05-01", true)]), [true]);
    assert.deepEqual(rewatches([viewing(null), viewing(null, true), viewing("2024-05-01")]), [false, true, false]);
    const opinion = { ...viewing(null), isViewing: false, rating: "4" };
    assert.deepEqual(rewatches([opinion, viewing("2024-05-01")]), [false, false]);
  });
});

test("undated viewings: rewatches above first-time ones of the same item, and nothing else moves", () => {
  const entry = (id: number, item: string, kind: "first" | "again" | "rating") =>
    ({ id, item, isViewing: kind !== "rating", saidRewatch: kind === "again", finishedOn: null as string | null });
  const order = (entries: ReturnType<typeof entry>[]) => orderEntries(entries.toReversed(), ({ item }) => item).map(({ id }) => id);
  assert.deepEqual(order([entry(5, "a", "first"), entry(4, "a", "again"), entry(3, "a", "rating"), entry(2, "a", "again"), entry(1, "a", "first")]), [4, 2, 3, 5, 1]);
  // Another show's rewatch isn't pulled up, and other shows keep their places.
  assert.deepEqual(order([entry(5, "a", "first"), entry(4, "b", "first"), entry(3, "a", "again"), entry(2, "c", "again"), entry(1, "b", "first")]), [3, 4, 5, 2, 1]);
  assert.deepEqual(order([]), []);
  // Dated ones only go by date, then by creation.
  const on = (id: number, finishedOn: string, kind: "first" | "again") => ({ ...entry(id, "a", kind), finishedOn });
  assert.deepEqual(order([on(4, "2024-01-01", "first"), on(3, "2024-01-01", "again"), on(2, "2025-01-01", "first"), entry(1, "a", "first")]), [1, 2, 4, 3]);
});

test("reviews: trimmed, and empty when there's nothing to read", () => {
  assert.equal(cleanReview("  Good.\n\nReally good. \n"), "Good.\n\nReally good.");
  for (const typed of ["", " \n\t ", "\u200b\u200b", "\u00a0", "\0"]) assert.equal(cleanReview(typed), null);
  assert.equal(cleanReview("👍"), "👍");
  assert.equal(reviewLength("👍👍"), 2);
});

test("months in the Diary's address", () => {
  assert.deepEqual(["2026-12", "2026-13", "2026-1", "", "2026-12-01"].map(isMonth), [true, false, false, false, false]);
  assert.deepEqual([addToMonth("2026-12", 1), addToMonth("2026-01", -1), addToMonth("2026-03", -15)], ["2027-01", "2025-12", "2024-12"]);
});

test("the rating of a show is that of the latest entry that has one", () => {
  const entry = (id: number, finishedOn: string | null, rating: string | null) => ({ id, finishedOn, rating });
  assert.equal(latestRating([]), null);
  assert.equal(latestRating([entry(1, "2026-02-01", "4.33"), entry(2, "2026-01-01", "2"), entry(3, "2026-03-01", null)]), "4.33");
  assert.equal(latestRating([entry(1, "2026-02-01", "3"), entry(2, "2026-02-01", "0")]), "0", "on the same day, the one added last");
});
