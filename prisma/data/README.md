# TV catalog

The catalog comes from [TVmaze](https://www.tvmaze.com). The running app never contacts
it: we download shows, look at what would change, and then update the database.

| File | |
| --- | --- |
| `catalog-selection.json` | which shows we have |
| `catalog-decisions.json` | what was decided about conflicts (see below) |
| `catalog.json` | the first 40 shows as first imported: used by tests, and to give those rows their TVmaze IDs |
| `downloads/` | everything downloaded; not in Git, as it can be downloaded again |

```bash
npx prisma migrate deploy                                 # if migrations are missing
npx tsx prisma/scripts/download-catalog.mts               # about 11 minutes; add --refresh to download again
npx tsx prisma/scripts/download-titles.mts                # translated titles and nicknames, for search
npx tsx prisma/scripts/update-catalog.ts                  # preview: changes nothing
npx tsx prisma/scripts/update-catalog.ts --apply <code>   # makes exactly the previewed changes
```

To add a show, add a line to `catalog-selection.json`: its TVmaze ID, IMDb ID and premiere
year. The download refuses a show if those don't match. Then run all of the above: both
downloads only fetch what's missing.

## How updates work

- Shows, seasons and episodes are recognized by their TVmaze ID, **never by title or
  number**. When an episode is renumbered or moves to another season, its row, and so
  everyone's marks, ratings and reviews of it, moves along.
- What TVmaze no longer lists gets a `removedAt` date. It isn't shown or counted in
  anyone's progress, but diary entries about it stay, labelled "no longer listed". If it
  comes back, so does the row. Shows are never removed.
- A `null` in the download never erases a value in the database.
- Everything happens in one transaction. It's undone if the changes aren't exactly those
  previewed, if the result doesn't match the download, or if any mark, entry,
  Watchlist, interest or account would change. A backup is saved to `../Afterwatch-backups` first.
- Running it again does nothing.

**Conflicts.** Where the ID can't settle what's what, the whole show is left as it is, and
the preview says why:

- something is gone, and something new looks just like it (perhaps deleted and recreated);
- an ID has another episode's title, or both a new title and a new date;
- episodes move into or out of a season that has ratings or reviews of its own;
- over a quarter of a show's episodes are gone, or the show has another name and date;
- an ID belongs to another show, or the download has something twice.

Look at TVmaze, then add a decision to `catalog-decisions.json`:

```json
{ "kind": "episode", "was": "tvmaze:12", "title": "Banana", "is": "tvmaze:99", "why": "Recreated, same episode" }
```

`is` says what the row really is now: another ID, the same ID (nothing but its details
changed), or `null` (it's gone, and the new one is something else). `title` is its title in
our database. `kind` can also be `season`, or
`show` (with the same ID as `is`) to accept what changed about a show as a whole. A decision
is only used for a conflict, so it can stay in the file.

**Addresses.** Our links have a season's or episode's number and database ID:
`/shows/1/seasons/2-45/episodes/3-678`. The ID never changes, so after renumbering such a
link still finds the same episode, and moves on to its new address. Links with only numbers
(`/shows/1/seasons/2/episodes/3`) keep working, and lead to whatever has that number now.

**Going back.** Restore the backup into an empty database with `pg_restore`.

## Which shows

`select-catalog.mts` chose them from TVmaze's list of all shows (`download-index.mts`, 5 min):

- They have a title, description, artwork, language and format, and have premiered. Not
  news, sports broadcasts, award shows or pornography.
- Minimum numbers per language, format, country, genre and decade, so that no kind of
  television is missing. These are targets, not strict quotas.
- Within each, the most popular on TVmaze. **There's no minimum rating**: it only decides
  between equally popular shows, for half of the picks. One in six is a lesser-known show.
- 38 landmarks that these rules missed were picked by hand (`HAND_PICKED`).
- *The Price is Right* is left out until TVmaze fixes its list, which has some episodes
  twice under one number.

TVmaze's popularity reflects its mostly English-speaking visitors, so non-English shows are
the ones known abroad rather than those most watched at home.

## What gets stored

| Catalog field (TVmaze) | Database column |
| --- | --- |
| `id` of a show, season or episode | `externalId`, as `tvmaze:<id>` |
| show `name`, `summary`, `image.original` | `Show.title`, `description`, `posterUrl` |
| `country` and `name` of the show's network or streaming service | `Show.country`, `network` |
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
- Every new column is optional, because TVmaze leaves some values out.
- TVmaze's dates can include specials: for example, Breaking Bad's `ended` is
  2019-10-11, the release of *El Camino*.

## What the source leaves open

TVmaze has seasons without episodes, episodes without dates, and years nobody filled in. The
catalog keeps all of it as it is; `src/lib/catalog/listing.ts` decides what the pages say:

- A season without episodes is only upcoming if TVmaze gives a date for it. Being in the list
  doesn't mean it was announced: the Indian *24* has a season 8, and ended after two.
- An episode without a date counts towards progress if the show has ended or a later season
  has aired. Otherwise it may still be on its way, and doesn't.
- If season or episode numbers are skipped, progress says "listed episodes".
- When a season aired comes from its episodes. TVmaze's own dates for seasons often differ.
- Seasons numbered by year (30 shows or so) keep those numbers.
- Some season names are only a range of episodes ("#9 - #52", in One Piece and five other
  shows). They're stored, but not shown.

## Other titles

`src/lib/search/otherTitles.json` has the shows' titles in other languages and alphabets,
and nicknames such as "HIMYM", so that search finds them. `download-titles.mts` collects
them from TVmaze's titles per country, and from the names and aliases on
[Wikidata](https://www.wikidata.org) of the item with the show's IMDb ID. Nothing is
translated or made up. Anyone can edit both, so look over the changes before committing.
Names of characters and places are written by hand, in `references.ts`.

## Posters, colors and wide photos

`src/lib/catalog/showLooks.json` has a color for every show, worked out from its poster in the catalog, and
the address of a wide photo if TVmaze has one. A show that isn't in the file gets a neutral
color and its poster.

`src/lib/catalog/showPosters.json` lists the posters that aren't shown as they are in the
catalog: those with a better one on TVmaze (chosen by eye, in the script), and small ones,
which are enlarged. The catalog itself keeps TVmaze's own choice.

`npx tsx prisma/scripts/download-looks.mts` makes both files, and fetches what's missing. Run
it after adding or updating shows.

## Format

A file in `downloads/shows`, and each show in `catalog.json`:

```
(TVmaze show fields)
seasons[]
  (TVmaze season fields)
  episodes[]     regular episodes, always numbered
specials[]       specials, always number: null
```

- Field names and values are TVmaze's own. `id` is the TVmaze ID and `url` is the
  TVmaze page, on every show, season and episode.
- `null` means TVmaze has no value. Nothing is guessed or filled in.
- `summary` contains HTML (`<p>`, `<b>`, `<i>`, `<br>`). The update converts it to plain text.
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

**Other titles:** `otherTitles.json` mixes TVmaze's titles (CC BY-SA 4.0) with Wikidata's
([CC0](https://creativecommons.org/publicdomain/zero/1.0/)), so treat the whole file as
CC BY-SA 4.0.

**Artwork:** the file stores image URLs only. TVmaze allows linking directly to its
images but recommends caching them. Images are uploaded by TVmaze users, and posters
and stills may belong to their studios, so check the rights before any public or
commercial launch.
