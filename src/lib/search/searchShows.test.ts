// Run with: npm test
//
// These use the 40 titles in prisma/data/catalog.json, not the database.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import otherTitles from "./otherTitles.json";
import { REFERENCES } from "./references";
import { searchShows } from "./searchShows";

const catalog: { shows: { id: number; name: string; summary: string | null }[] } = JSON.parse(
  readFileSync("prisma/data/catalog.json", "utf8"),
);
const shows = catalog.shows
  .map((show) => ({
    title: show.name,
    externalId: `tvmaze:${show.id}`,
    description: show.summary?.replace(/<[^>]*>/g, " ") ?? null,
  }))
  .sort((a, b) => a.title.localeCompare(b.title, "en", { sensitivity: "base" }));
const titles = shows.map((show) => show.title);
const titleById = new Map(shows.map((show) => [show.externalId, show.title]));

const find = (query: string) =>
  searchShows(shows, query).results.map((result) => result.show.title);

// Checks the first result of each search, and reports every failure at once.
function assertFirst(expected: [query: string, title: string][]) {
  const wrong = expected
    .filter(([query, title]) => find(query)[0] !== title)
    .map(([query, title]) => `"${query}" gave ${find(query)[0]}, not ${title}`);
  assert.deepEqual(wrong, []);
}

// --- Ways of making mistakes -----------------------------------------------

// Every way to leave out, change, add or swap one letter.
function singleTypos(text: string): string[] {
  return [...text].flatMap((letter, i) => {
    const before = text.slice(0, i);
    const after = text.slice(i + 1);
    const swapped = after ? before + after[0] + letter + after.slice(1) : text;
    return [before + after, `${before}x${after}`, `${before}x${letter}${after}`, swapped];
  });
}

// "Random" numbers that are the same on every run, so failures can be repeated.
function createRandom(seed: number) {
  return (max: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * max);
  };
}

function addTypos(text: string, count: number, random: (max: number) => number) {
  for (let i = 0; i < count; i++) {
    const typos = singleTypos(text);
    text = typos[random(typos.length)];
  }
  return text;
}

const countLetters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "").length;

// ---------------------------------------------------------------------------

describe("titles", () => {
  test("every title finds itself first, however it is written", () => {
    assertFirst(
      titles.flatMap((title): [string, string][] => [
        [title, title],
        [title.toUpperCase(), title],
        [title.toLowerCase(), title],
        [`  ${title.replaceAll(" ", "   ")} `, title],
        [title.replaceAll(" ", ""), title],
        [title.replace(/[^\w ]/g, ""), title],
        [title.replaceAll("e", "é"), title],
        [title.split(" ").reverse().join(" "), title],
        [`${title} tv show`, title],
      ]),
    );
  });

  test("a title is found from its first letter onwards", () => {
    for (const title of titles) {
      for (let end = 1; end <= title.length; end++) {
        const query = title.slice(0, end);
        assert.ok(find(query).includes(title), `"${query}" missed ${title}`);
      }
    }
  });

  test("exact and partial titles are not called the closest match", () => {
    for (const query of ["Dark", "office", "gambit", "got"]) {
      assert.equal(searchShows(shows, query).isClosest, false, query);
    }
  });
});

describe("order", () => {
  test("exact titles come first, then looser matches", () => {
    assert.deepEqual(find("lost"), ["Lost", "Avatar: The Last Airbender"]);
    assert.deepEqual(find("mm"), ["Mad Men", "Community"]);
  });

  test("equally good matches are ordered by closeness", () => {
    assert.deepEqual(find("the").slice(0, 3), ["The Wire", "The Office", "The Night Of"]);
  });
});

describe("abbreviations", () => {
  test("initials, numbers and short forms", () => {
    assertFirst([
      ["got", "Game of Thrones"],
      ["G.O.T.", "Game of Thrones"],
      ["hotd", "House of the Dragon"],
      ["b99", "Brooklyn Nine-Nine"],
      ["brooklyn 99", "Brooklyn Nine-Nine"],
      ["dr who", "Doctor Who"],
      ["band of bros", "Band of Brothers"],
    ]);
  });
});

describe("nicknames and shared titles", () => {
  const more = [
    ["America's Got Talent", null, 2006, "United States"], ["The Big Bang Theory", "tvmaze:66", 2007, "United States"],
    ["The Office", "tvmaze:1292", 2001, "United Kingdom"],
  ] as const;
  const all = [
    ...shows.map((show) => ({ ...show, premiereDate: new Date("2005-03-24"), country: "United States" })),
    ...more.map(([title, externalId, year, country]) => ({ title, externalId, description: null, premiereDate: new Date(Date.UTC(year, 6)), country })),
  ];
  const first = (query: string) => searchShows(all, query).results[0]?.show;

  test("a known nickname comes before titles that only contain it", () => {
    assert.deepEqual(searchShows(all, "got").results.slice(0, 2).map(({ show }) => show.title), ["Game of Thrones", "America's Got Talent"]);
    assert.equal(first("tbbt")?.title, "The Big Bang Theory");
    assert.equal(first("juego de tronos")?.title, "Game of Thrones");
  });

  test("the year or country picks one of the shows with the same title", () => {
    assert.equal(searchShows(all, "the office").results.length, 2);
    const only = (query: string) => searchShows(all, query).results.map(({ show }) => show.externalId);
    for (const query of ["office uk", "The Office (UK)", "the office united kingdom", "uk office", "the british office"]) assert.deepEqual(only(query), ["tvmaze:1292"], query);
    for (const query of ["office us", "The Office (US)", "office USA", "us office", "the american office"]) assert.deepEqual(only(query), ["tvmaze:526"], query);
    assert.equal(first("the office 2001")?.externalId, "tvmaze:1292");
    assert.equal(first("the office 2005")?.externalId, "tvmaze:526");
  });

  test("a country in a title is part of the title, and one that doesn't fit changes nothing", () => {
    const named = ["The Last of Us", "American Dad!", "The Last", "Dad"].map((title) => ({ title, externalId: null, description: null, country: "United States" }));
    const found = (query: string) => searchShows(named, query).results[0]?.show.title;
    assert.equal(found("the last of us"), "The Last of Us");
    assert.equal(found("last of us"), "The Last of Us");
    assert.equal(found("american dad"), "American Dad!");
    assert.equal(first("game of thrones uk")?.title, "Game of Thrones", "still the closest");
    assert.equal(searchShows(all, "game of thrones uk").isClosest, true);
    // Not every show with "being" or "human" in it, but the one from elsewhere.
    const people = ["Being Human", "Humans", "Human Target"].map((title) => ({ title, externalId: null, description: "A human being.", country: "United Kingdom" }));
    const { results, isClosest } = searchShows(people, "being human us");
    assert.deepEqual([results.map(({ show }) => show.title), isClosest], [["Being Human"], true]);
  });
});

describe("typos", () => {
  test("one typo anywhere in a title", () => {
    assertFirst(
      titles.flatMap((title) =>
        singleTypos(title).map((query): [string, string] => [query, title]),
      ),
    );
  });

  test("several typos in longer titles", () => {
    const random = createRandom(1);
    const expected: [string, string][] = [];
    for (const title of titles) {
      const letters = countLetters(title);
      const count = letters < 8 ? 0 : letters < 11 ? 2 : letters < 15 ? 3 : 4;
      for (let i = 0; count > 0 && i < 50; i++) {
        expected.push([addTypos(title, count, random), title]);
      }
    }
    assertFirst(expected);
  });

  test("typos, missing spaces and unfinished titles together", () => {
    assertFirst([
      ["thefami", "The Family Man"],
      ["thefmai", "The Family Man"],
      ["minhunt", "MINDHUNTER"],
      ["strangr th", "Stranger Things"],
      ["strangrthi", "Stranger Things"],
      ["gmae fo thrnes", "Game of Thrones"],
      ["gameof throns", "Game of Thrones"],
      ["brekaingbda", "Breaking Bad"],
      ["bettrcal sual", "Better Call Saul"],
      ["attakon tiatn", "Attack on Titan"],
      ["teh quens gambt", "The Queen's Gambit"],
    ]);
  });

  test("a typo is reported as the closest match", () => {
    assert.equal(searchShows(shows, "strnger thngs").isClosest, true);
  });
});

describe("references", () => {
  test("every reference finds all of its shows, in order, and says why", () => {
    for (const { name, kind, showIds } of REFERENCES) {
      const { results } = searchShows(shows, name);
      const expected = showIds.map((id) => titleById.get(id));
      assert.ok(!expected.includes(undefined), `${name} has an unknown show`);
      assert.deepEqual(results.slice(0, showIds.length).map((r) => r.show.title), expected, name);
      for (const result of results.slice(0, showIds.length)) {
        // "Sherlock Holmes" may also match from the title.
        assert.ok(result.kind === kind || name.includes(result.show.title), name);
      }
    }
  });

  test("misspelled, partial and with extra words", () => {
    assertFirst([
      ["hiesenberg", "Breaking Bad"],
      ["eisenberg", "Breaking Bad"],
      ["michael", "The Office"],
      ["that chess show", "The Queen's Gambit"],
      ["thrones show", "Game of Thrones"],
      ["dark season 2", "Dark"],
    ]);
  });
});

describe("other alphabets", () => {
  test("every translated title and nickname finds its show", () => {
    assertFirst(
      Object.entries(otherTitles as Record<string, string[]>).flatMap(([id, names]) => {
        const title = titleById.get(id);
        if (!title) return []; // these tests only use the first 40 shows
        return names.map((name): [string, string] => [name, title]);
      }),
    );
  });

  test("partial, misspelled and with extra words", () => {
    assertFirst([
      ["進撃の", "Attack on Titan"],
      ["巨人", "Attack on Titan"],
      ["進撃の巨人 anime", "Attack on Titan"],
      ["игра прес", "Game of Thrones"],
      ["ИГРА ПРИСТОЛОВ", "Game of Thrones"],
      ["чернобиль", "Chernobyl"],
      ["मिर्जापुर", "Mirzapur"],
      ["पंचायत", "Panchayat"],
      ["왕좌의", "Game of Thrones"],
    ]);
  });
});

describe("sound, across alphabets", () => {
  const reasonFor = (query: string) => searchShows(shows, query).results[0]?.reason;

  test("titles and characters spelled by sound", () => {
    assertFirst([
      ["Дарк", "Dark"],
      ["Лост", "Lost"],
      ["Фрэндс", "Friends"],
      ["Саксешн", "Succession"],
      ["డార్క్", "Dark"],
      ["బ్రేకింగ్ బ్యాడ్", "Breaking Bad"],
      ["डेक्सटर", "Dexter"],
      ["ডার্ক", "Dark"],
      ["ดาร์ก", "Dark"],
      ["Φρεντς", "Friends"],
      ["Хайзенберг", "Breaking Bad"],
      ["वॉल्टर व्हाइट", "Breaking Bad"],
    ]);
    assert.equal(reasonFor("Дарк"), "Title sounds like “дарк”");
    assert.equal(reasonFor("Хайзенберг"), "Character: “Heisenberg”");
  });

  test("foreign titles typed in Latin letters", () => {
    assertFirst([
      ["igra prestolov", "Game of Thrones"],
      ["vo vse tyazhkie", "Breaking Bad"],
    ]);
  });
});

describe("reasons", () => {
  test("each kind of match is explained", () => {
    for (const [query, reason] of [
      ["dark", "Title match"],
      ["gambit", "Title contains “gambit”"],
      ["got", "Also known as: “GoT”"],
      ["mm", "Initials of the title"],
      ["bad breaking", "Title contains these words"],
      ["strnger thngs", "Similar title"],
      ["shingeki no kyojin", "Also known as: “Shingeki no Kyojin”"],
      ["walter white", "Character: “Walter White”"],
      ["scranton", "Location: “Scranton”"],
      ["dunder mifflin", "Organization: “Dunder Mifflin”"],
      ["tardis", "Known for: “TARDIS”"],
      ["進撃の巨人", "Title in another language: “進撃の巨人”"],
      ["chemistry teacher", "Description mentions “chemistry”, “teacher”"],
    ]) {
      assert.equal(searchShows(shows, query).results[0]?.reason, reason, query);
    }
  });
});

describe("descriptions", () => {
  test("words, other forms of them, similar words and typos", () => {
    assertFirst([
      ["chemistry teacher", "Breaking Bad"],
      ["show about a meth teacher", "Breaking Bad"],
      ["chemestry teacher", "Breaking Bad"],
      ["drug lord", "Narcos"],
      ["serial killers", "Dexter"],
      ["mob family", "The Sopranos"],
      ["plane crash island", "Lost"],
      ["steve carell", "The Office"],
    ]);
  });

  test("never come before a match by name", () => {
    // "lost" is also in the descriptions of Avatar and Seinfeld.
    assert.equal(find("lost")[0], "Lost");
    assert.ok(!find("lost").includes("Seinfeld"));
    assert.deepEqual(find("chess"), ["The Queen's Gambit"]);
  });

  test("are called the closest matches, since no name matched", () => {
    assert.equal(searchShows(shows, "alien").isClosest, true);
  });

  test("a show without a description or ID can still be found", () => {
    const show = { title: "Dark", externalId: null, description: null };
    assert.equal(searchShows([show], "dark").results.length, 1);
    assert.equal(searchShows([show], "alien").results.length, 0);
  });
});

describe("no match", () => {
  test("shows that are not in the catalog", () => {
    for (const query of [
      "xyzzy", "westworld", "the crown", "money heist", "the mandalorian",
      "ted lasso", "peaky blinders", "the bear", "love island", "bryan cranston",
      "ワンピース", "Кухня",
      // Each has a word, or some letters, in common with something.
      "the price is right", "deal or no deal", "let's make a deal", "love is blind", "the weakest link",
      "bear in the big blue house", "jane the virgin", "dragon queen",
    ]) {
      assert.deepEqual(find(query), [], query);
    }
  });

  test("among thousands of other titles, only a close one is suggested", () => {
    const nuPogodi = [{ title: "Ну, погоди!", externalId: "tvmaze:6591", description: null }];
    assert.deepEqual(searchShows(nuPogodi, "The Price Is Right").results, []); // it's "Daj, pričekaj!" in Croatian
    assert.equal(searchShows(nuPogodi, "daj pricekaj").results.length, 1);
    assert.equal(searchShows(nuPogodi, "daj pricekja").results.length, 1);
  });

  test("empty, filler and symbol-only searches", () => {
    for (const query of ["", "   ", "!!!", "🎬", "\0", "\ud800", "the show", "tv"]) {
      assert.deepEqual(find(query), [], JSON.stringify(query));
    }
  });
});

describe("unusual catalogs", () => {
  const search = (catalogTitles: string[], query: string) =>
    searchShows(
      catalogTitles.map((title) => ({ title, externalId: title, description: null })),
      query,
    )
      .results.map((result) => result.show.title);

  test("an empty catalog", () => assert.deepEqual(search([], "dark"), []));

  test("titles that are also JavaScript properties", () => {
    const odd = ["constructor", "__proto__", "", "???", "Dark"];
    for (const title of ["constructor", "__proto__", "Dark"]) {
      assert.deepEqual(search(odd, title), [title]);
    }
  });

  test("symbols, numbers and repeated titles", () => {
    assert.deepEqual(search(["M*A*S*H"], "mash"), ["M*A*S*H"]);
    assert.deepEqual(search(["Tom & Jerry"], "tom and jerry"), ["Tom & Jerry"]);
    assert.deepEqual(search(["24", "1899"], "24"), ["24"]);
    assert.deepEqual(search(["Dark", "Dark"], "dark"), ["Dark", "Dark"]);
  });

  test("the longest allowed search in a catalog of 1,000 shows is fast", () => {
    const many = Array.from({ length: 1000 }, (_, i) => `${titles[i % 40]} ${i}`);
    const start = performance.now();
    search(many, "breaking ".repeat(11));
    search(many, "я".repeat(100));
    // Normally well under a second. The limit is high to allow for slow computers.
    assert.ok(performance.now() - start < 5000);
  });
});
