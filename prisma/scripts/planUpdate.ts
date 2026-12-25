// Compares one show in the database with its newest download, and decides what
// has to change. Nothing here reads or writes the database, so every awkward
// case can be tested on its own (planUpdate.test.ts).
//
// The rule that protects people's history: a row is only ever matched to the
// download by its provider ID, never by title or number. Where the ID can't
// settle it, that's a conflict: the whole show is left as it is until someone
// has looked at it and written down a decision.

import { episodeFields, externalIdOf, findChanges, genreNamesOf, seasonFields, showFields } from "./catalogFields";
import type { CatalogShow } from "./tvmaze";

export type EpisodeRow = {
  id: number;
  externalId: string | null;
  episodeNumber: number;
  removedAt: Date | null;
  marks: number; // how many people marked it as watched
  entries: number; // diary entries about it
} & ReturnType<typeof episodeFields>;
export type SeasonRow = {
  id: number;
  externalId: string | null;
  seasonNumber: number;
  removedAt: Date | null;
  entries: number;
  episodes: EpisodeRow[];
} & ReturnType<typeof seasonFields>;
export type ShowRow = {
  id: number;
  externalId: string | null;
  genres: string[];
  seasons: SeasonRow[];
} & ReturnType<typeof showFields>;

// What someone decided about a conflict, from catalog-decisions.json. `is` says
// what the row with the ID `was` really is in the download:
// - another ID: the provider recreated it, so the row gets that ID;
// - the same ID: it's still the same, only its details were changed;
// - null: (seasons and episodes) it's gone, and anything new that looks like it is something else.
// `title` is the row's title when this was decided. Once that has changed, the
// decision no longer applies.
export type Decision = { kind: "show" | "season" | "episode"; was: string; title: string | null; is: string | null; why: string };

export type Conflict = { kind: "show" | "season" | "episode"; id: string; title: string | null; problem: string };

// Changes to rows that exist. `data` has only the fields that differ.
type Change<T> = { id: number; label: string; data: Partial<T> };
export type SeasonData = ReturnType<typeof seasonFields> & { externalId: string; seasonNumber: number; removedAt: null };
export type EpisodeData = ReturnType<typeof episodeFields> & { externalId: string; episodeNumber: number; removedAt: null };

export type Plan = {
  show: string;
  externalId: string;
  showId: number | null; // null: a new show
  createShow: ReturnType<typeof showFields> | null;
  updateShow: Partial<ReturnType<typeof showFields>> | null;
  addGenres: string[];
  removeGenres: string[];
  removeSeasons: { id: number; label: string }[];
  removeEpisodes: { id: number; label: string; marks: number; entries: number }[];
  updateSeasons: Change<SeasonData>[];
  createSeasons: SeasonData[];
  // `season` is the provider ID of the season it's in: it may be new itself.
  updateEpisodes: (Change<EpisodeData> & { number: number; season: string | null; from: string | null; marks: number; entries: number })[];
  createEpisodes: (EpisodeData & { season: string })[];
};

const code = (season: number, episode: number) => `S${season}E${episode}`;
const plain = (title: string | null) => (title ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
// Titles that say nothing about which episode it is.
const isPlaceholder = (title: string | null) => /^(|tba|tbd|(episode|chapter|part|week|day|season|night)?\d+)$/.test(plain(title));
const sameTitle = (a: string | null, b: string | null) => !isPlaceholder(a) && plain(a) === plain(b);
const sameDay = (a: Date | null, b: Date | null) => a !== null && a.getTime() === b?.getTime();

export function isEmpty(plan: Plan) {
  return !plan.createShow && !plan.updateShow && [
    plan.addGenres, plan.removeGenres, plan.removeSeasons, plan.removeEpisodes,
    plan.updateSeasons, plan.createSeasons, plan.updateEpisodes, plan.createEpisodes,
  ].every((list) => list.length === 0);
}

// Things in a download that our database couldn't hold. An unusable download is
// a conflict too, so that it can't pass for "everything was removed".
export function findFaults({ seasons, specials }: CatalogShow): string[] {
  const faults: string[] = [];
  const repeated = (values: (number | null)[]) => values.find((value, index) => values.indexOf(value) !== index);
  const check = (what: string, values: (number | null)[]) => {
    const twice = repeated(values);
    if (twice !== undefined) faults.push(`two ${what} ${twice}`);
  };
  check("seasons with the ID", seasons.map(({ id }) => id));
  check("seasons with the number", seasons.map(({ number }) => number));
  check("episodes with the ID", [...seasons.flatMap(({ episodes }) => episodes), ...specials].map(({ id }) => id));
  for (const season of seasons) {
    check(`episodes in season ${season.number} with the number`, season.episodes.map(({ number }) => number));
    if (season.episodes.some(({ number }) => !Number.isInteger(number))) faults.push(`an episode without a number in season ${season.number}`);
  }
  return faults;
}

export function planShow(
  row: ShowRow | null,
  show: CatalogShow,
  decisions: Decision[] = [],
): { plan: Plan; conflicts: Conflict[] } {
  const conflicts: Conflict[] = [];
  const genres = genreNamesOf(show);
  const fields = showFields(show);
  const plan: Plan = {
    show: show.name,
    externalId: externalIdOf(show),
    showId: row?.id ?? null,
    createShow: row ? null : fields,
    updateShow: row && findChanges(row, fields),
    addGenres: genres.filter((name) => !row?.genres.includes(name)),
    // No genres in the download means "unknown".
    removeGenres: genres.length === 0 ? [] : (row?.genres.filter((name) => !genres.includes(name)) ?? []),
    removeSeasons: [], removeEpisodes: [], updateSeasons: [], createSeasons: [], updateEpisodes: [], createEpisodes: [],
  };
  const flag = (kind: Conflict["kind"], id: string | null, title: string | null, problem: string) =>
    conflicts.push({ kind, id: id ?? "no ID", title, problem });

  for (const fault of findFaults(show)) flag("show", externalIdOf(show), show.name, `the download has ${fault}`);
  if (conflicts.length > 0) return { plan, conflicts };
  // Someone looked at the show as a whole and accepts what changed.
  const accepted = decisions.some((d) => d.kind === "show" && d.was === row?.externalId && d.is === d.was && d.title === row.title);
  if (row && !accepted && !sameTitle(row.title, fields.title) && plain(row.title) !== plain(fields.title) && !sameDay(row.premiereDate, fields.premiereDate)) {
    flag("show", row.externalId, row.title, `is now called "${fields.title}" and premiered on another date`);
  }

  const rowSeasons = row?.seasons ?? [];
  const rowEpisodes = rowSeasons.flatMap((season) => season.episodes.map((episode) => ({ ...episode, season })));
  const newSeasons = show.seasons.map((season) => ({ id: externalIdOf(season), number: season.number, fields: seasonFields(season) }));
  const newEpisodes = show.seasons.flatMap((season) =>
    season.episodes.map((episode) => ({
      id: externalIdOf(episode), season: externalIdOf(season), seasonNumber: season.number, number: episode.number!, fields: episodeFields(episode),
    })),
  );

  for (const { id, externalId, title } of [...rowSeasons, ...rowEpisodes]) {
    if (externalId === null) flag("show", row!.externalId, title, `the season or episode in row ${id} has no provider ID`);
  }
  if (conflicts.length > 0) return { plan, conflicts };

  // --- Which row is which record of the download ---------------------------

  // Matches by ID, except where someone decided otherwise. Conflicts are looked
  // for first, and decisions only used for those: once one has been dealt with,
  // its decision can't do anything again.
  function match<R extends { id: number; externalId: string | null; title: string | null; removedAt: Date | null }, N extends { id: string }>(
    kind: "season" | "episode",
    rows: R[],
    records: N[],
    problemWith: (row: R, same: N | undefined, added: N[]) => string | null,
  ) {
    const byId = new Map(records.map((record) => [record.id, record]));
    const known = new Set(rows.map((r) => r.externalId));
    const added = records.filter((record) => !known.has(record.id));
    const matched = new Map<R, N>();
    const taken = new Map<string, R>();
    for (const r of rows) {
      let same = byId.get(r.externalId!);
      const problem = problemWith(r, same, added);
      if (problem) {
        const decision = decisions.find((d) => d.kind === kind && d.was === r.externalId && d.title === r.title);
        if (!decision) {
          flag(kind, r.externalId, r.title, problem);
          continue;
        }
        same = decision.is === null ? undefined : byId.get(decision.is);
        if (decision.is !== null && !same) flag(kind, r.externalId, r.title, `the decision says it's now ${decision.is}, which isn't in the download`);
        if (decision.is === null && byId.has(r.externalId!)) flag(kind, r.externalId, r.title, "the decision says it's gone, but its ID is still in use");
      }
      if (!same) continue;
      if (taken.has(same.id)) flag(kind, r.externalId, r.title, `${same.id} would belong to two rows`);
      taken.set(same.id, r);
      matched.set(r, same);
    }
    return { matched, created: records.filter((record) => !taken.has(record.id)) };
  }

  const seasons = match("season", rowSeasons, newSeasons, (r, same, added) => {
    if (same || r.removedAt) return null;
    const twin = added.find((n) => n.number === r.seasonNumber || sameTitle(n.fields.title, r.title));
    return twin ? `season ${r.seasonNumber} is gone, but the new ${twin.id} (season ${twin.number}) may be the same one` : null;
  });

  const episodes = match("episode", rowEpisodes, newEpisodes, (r, same, added) => {
    const here = code(r.season.seasonNumber, r.episodeNumber);
    if (!same) {
      if (r.removedAt) return null;
      const twin = added.find((n) => {
        const samePlace = n.seasonNumber === r.season.seasonNumber && n.number === r.episodeNumber;
        const vague = isPlaceholder(n.fields.title) || isPlaceholder(r.title);
        return sameTitle(n.fields.title, r.title) || (samePlace && (vague || sameDay(n.fields.airDate, r.airDate)));
      });
      return twin ? `${here} is gone, but the new ${twin.id} (${code(twin.seasonNumber, twin.number)} "${twin.fields.title}") may be the same one` : null;
    }
    const { title, airDate } = same.fields;
    if (title === null || plain(title) === plain(r.title) || isPlaceholder(r.title)) return null;
    // The same ID with another episode's title: the contents were moved around
    // under IDs that stayed put.
    const other = rowEpisodes.find((o) => o !== r && sameTitle(o.title, title));
    if (other) return `${here} now has the title of ${code(other.season.seasonNumber, other.episodeNumber)}, "${title}"`;
    if (r.airDate && airDate && !sameDay(r.airDate, airDate)) return `${here} now has another title ("${title}") and another air date`;
    return null;
  });

  // --- What changes --------------------------------------------------------

  for (const r of rowSeasons) {
    const same = seasons.matched.get(r);
    if (!same) {
      if (!r.removedAt) plan.removeSeasons.push({ id: r.id, label: `Season ${r.seasonNumber}` });
      continue;
    }
    const data: Partial<SeasonData> = { ...findChanges(r, same.fields) };
    if (r.externalId !== same.id) data.externalId = same.id;
    if (r.seasonNumber !== same.number) data.seasonNumber = same.number;
    if (r.removedAt) data.removedAt = null; // it's back
    if (Object.keys(data).length > 0) plan.updateSeasons.push({ id: r.id, label: `Season ${r.seasonNumber}`, data });
  }
  plan.createSeasons = seasons.created.map((n) => ({ ...n.fields, externalId: n.id, seasonNumber: n.number, removedAt: null }));

  // Seasons whose own ratings and reviews would now be about other episodes.
  const regrouped = new Set<SeasonRow>();
  for (const r of rowEpisodes) {
    const same = episodes.matched.get(r);
    const label = code(r.season.seasonNumber, r.episodeNumber);
    if (!same) {
      if (!r.removedAt) plan.removeEpisodes.push({ id: r.id, label: `${label} "${r.title}"`, marks: r.marks, entries: r.entries });
      continue;
    }
    const data: Partial<EpisodeData> = { ...findChanges(r, same.fields) };
    if (r.externalId !== same.id) data.externalId = same.id;
    if (r.episodeNumber !== same.number) data.episodeNumber = same.number;
    if (r.removedAt) data.removedAt = null;
    const seasonNow = [...seasons.matched].find(([, n]) => n.id === same.season)?.[0];
    const moved = seasonNow !== r.season;
    if (moved && !r.removedAt) for (const s of [r.season, seasonNow]) if (s && s.entries > 0) regrouped.add(s);
    if (moved || Object.keys(data).length > 0) {
      const to = code(same.seasonNumber, same.number);
      plan.updateEpisodes.push({
        id: r.id, label: `${to} "${same.fields.title ?? r.title}"`, data, number: same.number, season: moved ? same.season : null,
        from: label === to ? null : label, marks: r.marks, entries: r.entries,
      });
    }
  }
  plan.createEpisodes = episodes.created.map((n) => ({ ...n.fields, externalId: n.id, season: n.season, episodeNumber: n.number, removedAt: null }));

  for (const s of regrouped) {
    const decided = decisions.some((d) => d.kind === "season" && d.was === s.externalId && d.title === s.title && d.is === s.externalId);
    if (!decided) flag("season", s.externalId, s.title, `season ${s.seasonNumber} has ${s.entries} diary entries, and episodes move into or out of it`);
  }

  // More likely a faulty answer than a real change.
  const listed = rowEpisodes.filter((r) => !r.removedAt).length;
  const removed = plan.removeEpisodes.length;
  if (!accepted && removed >= 3 && removed > listed / 4) flag("show", row!.externalId, row!.title, `${removed} of ${listed} episodes are gone`);

  return { plan, conflicts };
}
