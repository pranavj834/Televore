# Development TV catalog

`catalog.json` is a snapshot of 40 shows from [TVmaze](https://www.tvmaze.com),
for local development. The running app does not call TVmaze.

```bash
node prisma/scripts/prepare-catalog.ts   # download again (about 2 minutes)
node prisma/scripts/verify-catalog.ts    # check the file and print a report (offline)
npx tsx prisma/scripts/import-catalog.ts  # add the data to the local database
```

The first two need a Node version that runs TypeScript files directly (22.18+ or 24).
Node prints a harmless `MODULE_TYPELESS_PACKAGE_JSON` warning.

Run `npx prisma migrate deploy` first if the database is missing any migrations.

The import can be re-run safely, in a single transaction:

- It adds missing rows and updates fields that differ from the catalog. A `null` in the
  catalog never erases a value already in the database.
- It never deletes a show, season, episode or genre, so their IDs never change. The only
  thing it removes is a link between a show and a genre that the catalog no longer lists
  for that show (and only when the catalog lists at least one genre for it).
- It never touches users or watch logs.
- Rows in the database that the catalog doesn't have are reported and left alone.
- Specials are skipped. Seasons and episodes are matched by number, so check the changes
  before importing a newer download in which TVmaze has renumbered episodes.

After importing, it reads everything back and checks it against the catalog.

To add a show, add it to the `SHOWS` list in `prepare-catalog.ts` with its
TVmaze ID, IMDb ID and premiere year, and update `EXPECTED_SHOWS` in
`verify-catalog.ts`.

## What gets stored

| Catalog field (TVmaze) | Database column |
| --- | --- |
| show `id` | `Show.externalId`, as `tvmaze:<id>` |
| show `name`, `summary`, `image.original` | `Show.title`, `description`, `posterUrl` |
| show `language`, `status` | `Show.language`, `status` (as TVmaze writes them, e.g. "English", "Ended") |
| show `premiered`, `ended` | `Show.premiereDate`, `endDate` |
| show `averageRuntime` | `Show.averageRuntimeMinutes` |
| show `rating.average` | `Show.externalRating` (0–10) |
| show `genres` | `Genre` rows, linked through `ShowGenre` |
| season `number`, `name`, `summary`, `image.original` | `Season.seasonNumber`, `title`, `description`, `posterUrl` |
| season `premiereDate`, `endDate` | `Season.premiereDate`, `endDate` |
| episode `number`, `name`, `airdate`, `runtime` | `Episode.episodeNumber`, `title`, `airDate`, `runtimeMinutes` |
| episode `summary`, `image.original` | `Episode.description`, `imageUrl` |
| episode `rating.average` | `Episode.externalRating` (0–10) |

- **External ratings** are TVmaze's averages. Ratings from Afterwatch users are stored
  separately, in `WatchLog.rating` (0–5), and the two are never mixed.
- **Descriptions** are converted from HTML to plain text: formatting tags are dropped but
  every word is kept, paragraphs are separated by a blank line, `<br>` becomes a line
  break, and characters such as `&amp;` are decoded. The conversion is in
  `prisma/scripts/catalogFields.ts` and tested in `catalogFields.test.ts`.
- **Dates** are calendar days (PostgreSQL `date`), except `Episode.airDate`, which is
  older and stores midnight UTC.
- Every new column is optional, because TVmaze leaves some values out (see the report
  from `verify-catalog.ts`). In this snapshot: 8 running shows have no end date,
  Panchayat has no rating, 71 seasons have no description and 18 no artwork, 5
  announced seasons have no dates, and 96 episodes (all from the four Indian shows) have
  no rating.
- TVmaze's dates can include specials: for example, Breaking Bad's `ended` is
  2019-10-11, the release of *El Camino*.

## Format

```
source, generatedAt
shows[]
  (TVmaze show fields) + requestedTitle
  seasons[]
    (TVmaze season fields)
    episodes[]     regular episodes, always numbered
  specials[]       specials, always number: null
```

- Field names and values are TVmaze's own. `id` is the TVmaze ID and `url` is the
  TVmaze page, on every show, season and episode.
- `null` means TVmaze has no value. Nothing is guessed or filled in.
- `summary` contains HTML (`<p>`, `<b>`, `<i>`, `<br>`). The import converts it to plain text.
- Specials are separate because our `Episode` table requires an episode number and
  TVmaze doesn't give them one. A special's `season` is the season it's filed under.
- A season with no `episodes` is usually announced but not yet aired.

## License and attribution

TVmaze's API data is licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
(see [Licensing](https://www.tvmaze.com/api#licensing)). In practice:

- **Attribution:** anywhere this data is shown, credit TVmaze with a link, for
  example to the record's `url`.
- **ShareAlike:** if you share this file or an adapted version of it, including in a
  public repository, it must stay under CC BY-SA 4.0 and say what was changed. This
  applies to the data, separately from the license of the app's code.
- **Changes made here:** selected shows only, episodes grouped by season with
  specials listed separately, `_links` removed, empty strings replaced with `null`.

**Artwork:** the file stores image URLs only. TVmaze allows linking directly to its
images but recommends caching them. Images are uploaded by TVmaze users, and posters
and stills may belong to their studios, so check the rights before any public or
commercial launch.
