// Names people might search for that aren't a show's title. Written by hand, so
// add to it freely. Translated titles and nicknames are in otherTitles.json,
// which prisma/scripts/download-titles.mts collects.
//
// Leave out "the", and anything search already finds from the title, such as
// initials ("got") and parts of it ("thrones").

// Shows are identified by Show.externalId, which stays the same if a title is
// changed, and tells apart two shows with the same title.
const SHOW = {
  arcane: "tvmaze:55138",
  arrestedDevelopment: "tvmaze:321",
  attackOnTitan: "tvmaze:919",
  avatar: "tvmaze:555",
  bandOfBrothers: "tvmaze:465",
  betterCallSaul: "tvmaze:618",
  blackMirror: "tvmaze:305",
  bojackHorseman: "tvmaze:184",
  breakingBad: "tvmaze:169",
  brooklynNineNine: "tvmaze:49",
  chernobyl: "tvmaze:30770",
  community: "tvmaze:318",
  dark: "tvmaze:17861",
  deathNote: "tvmaze:40",
  dexter: "tvmaze:161",
  doctorWho: "tvmaze:210",
  fargo: "tvmaze:32",
  fleabag: "tvmaze:16149",
  friends: "tvmaze:431",
  gameOfThrones: "tvmaze:82",
  houseOfTheDragon: "tvmaze:44778",
  lost: "tvmaze:123",
  madMen: "tvmaze:385",
  mindhunter: "tvmaze:10822",
  mirzapur: "tvmaze:39868",
  narcos: "tvmaze:2705",
  panchayat: "tvmaze:47014",
  sacredGames: "tvmaze:18197",
  seinfeld: "tvmaze:530",
  severance: "tvmaze:44933",
  sherlock: "tvmaze:335",
  strangerThings: "tvmaze:2993",
  succession: "tvmaze:23470",
  theFamilyMan: "tvmaze:43728",
  theNightOf: "tvmaze:14157",
  theOffice: "tvmaze:526",
  theQueensGambit: "tvmaze:41428",
  theSopranos: "tvmaze:527",
  theWire: "tvmaze:179",
  trueDetective: "tvmaze:5",
} as const;

export type ReferenceKind =
  | "alternative title"
  | "character"
  | "location"
  | "organization"
  | "other"; // objects, events and themes a show is known for

export type Reference = {
  name: string;
  kind: ReferenceKind;
  showIds: string[]; // the most relevant show first
};

type ShowKey = keyof typeof SHOW;

// Each line is a name, followed by the shows it refers to.
const list = (kind: ReferenceKind, entries: [string, ...ShowKey[]][]): Reference[] =>
  entries.map(([name, ...shows]) => ({
    name,
    kind,
    showIds: shows.map((show) => SHOW[show]),
  }));

export const REFERENCES: Reference[] = [
  ...list("alternative title", [
    ["Shingeki no Kyojin", "attackOnTitan"],
    ["SnK", "attackOnTitan"],
    ["Avatar: The Legend of Aang", "avatar"],
    ["New Who", "doctorWho"],
  ]),

  ...list("character", [
    ["Jinx", "arcane"],
    ["Tobias Fünke", "arrestedDevelopment"],
    ["Eren Yeager", "attackOnTitan"],
    ["Mikasa Ackerman", "attackOnTitan"],
    ["Levi Ackerman", "attackOnTitan"],
    ["Aang", "avatar"],
    ["Katara", "avatar"],
    ["Zuko", "avatar"],
    ["Dick Winters", "bandOfBrothers"],
    ["Saul Goodman", "betterCallSaul", "breakingBad"],
    ["Jimmy McGill", "betterCallSaul"],
    ["Kim Wexler", "betterCallSaul"],
    ["Mike Ehrmantraut", "breakingBad", "betterCallSaul"],
    ["Gus Fring", "breakingBad", "betterCallSaul"],
    ["Walter White", "breakingBad"],
    ["Heisenberg", "breakingBad"],
    ["Jesse Pinkman", "breakingBad"],
    ["Princess Carolyn", "bojackHorseman"],
    ["Jake Peralta", "brooklynNineNine"],
    ["Captain Holt", "brooklynNineNine"],
    ["Rosa Diaz", "brooklynNineNine"],
    ["Valery Legasov", "chernobyl"],
    ["Abed Nadir", "community"],
    ["Jonas Kahnwald", "dark"],
    ["Light Yagami", "deathNote"],
    ["Kira", "deathNote"],
    ["Ryuk", "deathNote"],
    ["Bay Harbor Butcher", "dexter"],
    ["Debra Morgan", "dexter"],
    ["Daleks", "doctorWho"],
    ["Lorne Malvo", "fargo"],
    ["Hot Priest", "fleabag"],
    ["Chandler Bing", "friends"],
    ["Joey Tribbiani", "friends"],
    ["Phoebe Buffay", "friends"],
    ["Rachel Green", "friends"],
    ["Ross Geller", "friends"],
    ["Monica Geller", "friends"],
    ["Jon Snow", "gameOfThrones"],
    ["Daenerys Targaryen", "gameOfThrones"],
    ["Tyrion Lannister", "gameOfThrones"],
    ["Cersei Lannister", "gameOfThrones"],
    ["Arya Stark", "gameOfThrones"],
    ["Rhaenyra Targaryen", "houseOfTheDragon"],
    ["Daemon Targaryen", "houseOfTheDragon"],
    ["Jack Shephard", "lost"],
    ["Hurley", "lost"],
    ["Don Draper", "madMen"],
    ["Peggy Olson", "madMen"],
    ["Holden Ford", "mindhunter"],
    ["Kaleen Bhaiya", "mirzapur"],
    ["Guddu Pandit", "mirzapur"],
    ["Pablo Escobar", "narcos"],
    ["Sachiv Ji", "panchayat"],
    ["Ganesh Gaitonde", "sacredGames"],
    ["Sartaj Singh", "sacredGames"],
    ["Cosmo Kramer", "seinfeld"],
    ["George Costanza", "seinfeld"],
    ["Elaine Benes", "seinfeld"],
    ["Mark Scout", "severance"],
    ["Sherlock Holmes", "sherlock"],
    ["Moriarty", "sherlock"],
    ["Eleven", "strangerThings"],
    ["Jim Hopper", "strangerThings"],
    ["Vecna", "strangerThings"],
    ["Demogorgon", "strangerThings"],
    ["Logan Roy", "succession"],
    ["Kendall Roy", "succession"],
    ["Cousin Greg", "succession"],
    ["Srikant Tiwari", "theFamilyMan"],
    ["Naz Khan", "theNightOf"],
    ["Michael Scott", "theOffice"],
    ["Dwight Schrute", "theOffice"],
    ["Jim Halpert", "theOffice"],
    ["Pam Beesly", "theOffice"],
    ["Beth Harmon", "theQueensGambit"],
    ["Tony Soprano", "theSopranos"],
    ["Christopher Moltisanti", "theSopranos"],
    ["Jimmy McNulty", "theWire"],
    ["Omar Little", "theWire"],
    ["Stringer Bell", "theWire"],
    ["Avon Barksdale", "theWire"],
    ["Rust Cohle", "trueDetective"],
  ]),

  ...list("location", [
    ["Piltover", "arcane"],
    ["Zaun", "arcane"],
    ["Albuquerque", "breakingBad", "betterCallSaul"],
    ["Pripyat", "chernobyl"],
    ["Winden", "dark"],
    ["Central Perk", "friends"],
    ["Westeros", "gameOfThrones", "houseOfTheDragon"],
    ["King's Landing", "gameOfThrones", "houseOfTheDragon"],
    ["Winterfell", "gameOfThrones"],
    ["Phulera", "panchayat"],
    ["221B Baker Street", "sherlock"],
    ["Upside Down", "strangerThings"],
    ["Hawkins", "strangerThings"],
    ["Scranton", "theOffice"],
    ["Baltimore", "theWire"],
  ]),

  ...list("organization", [
    ["Bluth Company", "arrestedDevelopment"],
    ["Survey Corps", "attackOnTitan"],
    ["Easy Company", "bandOfBrothers"],
    ["Los Pollos Hermanos", "breakingBad", "betterCallSaul"],
    ["Greendale Community College", "community"],
    ["Dharma Initiative", "lost"],
    ["Sterling Cooper", "madMen"],
    ["Lumon Industries", "severance"],
    ["Waystar Royco", "succession"],
    ["Dunder Mifflin", "theOffice"],
  ]),

  ...list("other", [
    ["Bandersnatch", "blackMirror"],
    ["TARDIS", "doctorWho"],
    ["Iron Throne", "gameOfThrones", "houseOfTheDragon"],
    ["A Song of Ice and Fire", "gameOfThrones", "houseOfTheDragon"],
    ["Red Wedding", "gameOfThrones"],
    ["Show About Nothing", "seinfeld"],
    ["Chess", "theQueensGambit"],
  ]),
];
