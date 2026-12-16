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

The import can be re-run safely: it adds missing rows, updates rows that differ from
the catalog, and never deletes. Specials are skipped, and only the fields in our Prisma
models are stored. Seasons and episodes are matched by number, so check the changes
before importing a newer download in which TVmaze has renumbered episodes.

To add a show, add it to the `SHOWS` list in `prepare-catalog.ts` with its
TVmaze ID, IMDb ID and premiere year, and update `EXPECTED_SHOWS` in
`verify-catalog.ts`.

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
- `summary` contains HTML (`<p>`, `<b>`, `<i>`). Strip or sanitize it before display.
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
