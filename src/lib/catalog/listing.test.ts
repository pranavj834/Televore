import assert from "node:assert/strict";
import { test } from "node:test";
import { airDates, firstAirDay, hasGaps, isOut, isPartial, listingOf, listNumbers, nextUp, seasonState, skippedSeasons } from "./listing";

const PAST = new Date("2010-05-01");
const FUTURE = new Date("2090-05-01");
const season = (seasonNumber: number, airDates: (Date | null)[] = [], premiereDate: Date | null = null) => ({
  seasonNumber,
  premiereDate,
  episodes: airDates.map((airDate, i) => ({ episodeNumber: i + 1, airDate })),
});

test("a season without episodes is only upcoming if it has a date", () => {
  const state = (status: string | null, empty: ReturnType<typeof season>) =>
    seasonState(empty, listingOf(status, [season(1, [PAST]), season(2, [PAST]), empty]));
  assert.equal(state("Running", season(3, [], FUTURE)), "upcoming");
  assert.equal(state("Running", season(3)), "undated");
  assert.equal(state("To Be Determined", season(3)), "undated");
  // As season 8 of the Indian 24, which ended after two.
  assert.equal(state("Ended", season(8)), "missing");
  assert.equal(state("Ended", season(3, [], PAST)), "missing");
  assert.equal(state("Running", season(3, [], PAST)), "missing");
  assert.equal(state("Running", season(0)), "missing"); // before those that aired
  assert.equal(state("Running", season(3, [null])), "listed");
});

test("an episode without a date is out if nothing can still be on its way", () => {
  const listing = (status: string) => listingOf(status, [season(1, [null]), season(2, [PAST, null]), season(3, [FUTURE])]);
  const undated = { airDate: null };
  assert.equal(isOut(undated, 1, listing("Running")), true); // season 2 has aired
  assert.equal(isOut(undated, 2, listing("Running")), false);
  assert.equal(isOut(undated, 2, listing("Ended")), true);
  assert.equal(isOut({ airDate: PAST }, 3, listing("Running")), true);
  assert.equal(isOut({ airDate: FUTURE }, 1, listing("Ended")), false);
});

test("the first day is unknown if an episode that's out has no date", () => {
  assert.equal(firstAirDay([{ airDay: "2011-01-01", isOut: true }, { airDay: "2010-01-01", isOut: true }, { airDay: null, isOut: false }]), "2010-01-01");
  assert.equal(firstAirDay([{ airDay: "2011-01-01", isOut: true }, { airDay: null, isOut: true }]), null);
  assert.equal(firstAirDay([]), null);
});

test("the next episode or season with a date", () => {
  const later = new Date("2091-01-01");
  assert.deepEqual(nextUp([season(1, [PAST, later]), season(2, [], FUTURE)]), { seasonNumber: 2, episodeNumber: null, date: FUTURE });
  assert.deepEqual(nextUp([season(1, [PAST, FUTURE]), season(2)]), { seasonNumber: 1, episodeNumber: 2, date: FUTURE });
  assert.equal(nextUp([season(1, [PAST]), season(8)]), null);
});

test("dates come from the episodes", () => {
  assert.deepEqual(airDates(season(1, [FUTURE, null, PAST]).episodes), { first: PAST, last: FUTURE });
  assert.equal(airDates([]), null);
});

test("gaps in what's listed", () => {
  const seasons = [1989, 1990, 1993, 1994, 1996].map((year) => season(year, [PAST]));
  assert.deepEqual(skippedSeasons([...seasons, season(1995)]), [1991, 1992, 1995]);
  assert.equal(hasGaps(seasons), true);
  assert.equal(hasGaps([season(1, [PAST, PAST]), season(2, [PAST])]), false);
  assert.equal(hasGaps([{ seasonNumber: 1, episodes: [{ episodeNumber: 1 }, { episodeNumber: 3 }] }]), true);
  // Numbering that starts at 101, or after an empty season, isn't a gap.
  assert.equal(hasGaps([season(0), { seasonNumber: 1, episodes: [{ episodeNumber: 101 }, { episodeNumber: 102 }] }, season(2)]), false);
  assert.equal(isPartial(season(1, [PAST, PAST])), false);
  assert.equal(isPartial(season(1963, [PAST])), true);
  assert.equal(listNumbers([1991, 1992, 2006]), "1991, 1992 and 2006");
  assert.equal(listNumbers([1964, 1965, 1966, 1980]), "1964–1966 and 1980");
});
