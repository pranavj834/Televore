# Televore

Televore is a web app for discovering television shows and keeping track of the ones you
watch. It combines a browsable catalog with a personal record: what you've seen, when you
saw it, what you thought of it, and what you want to watch next.

It's an independently developed project and **currently in development**. It runs locally
and isn't deployed anywhere yet.

## Features

**Catalog**
- 1,041 selected shows, with their seasons and episodes, descriptions, artwork and dates
- Search that understands titles in other languages, nicknames, references and small typos
- Pages for shows, seasons and episodes, open to visitors without an account

**Personal tracking**
- Mark episodes, seasons and shows as watched, and continue with the next episode from Home
- Log viewings with a date, a rating and a review, including rewatches and undated viewings
- **Diary:** a calendar of your entries, with search and filters across all of it
- **Library:** every show you've watched or started, by status, with its own search and three views
- **Watchlist:** save shows and put them in your own order
- Drop a show, and resume it later with its progress intact

**Accounts**
- Sign-up by confirmed email address, password recovery, sessions and account settings
- Rate limits and sign-in protection, and personal data only available to its owner

**Interface**
- A desktop design with an opening animation and animated page transitions, which respect
  the system's reduced-motion setting

## Status

| | |
| --- | --- |
| Desktop app, catalog, accounts and personal tracking | Implemented |
| Mobile | Pages work on small screens; the finished mobile design is still to come |
| TMDB as an additional data source | Planned, not implemented |
| Personalized recommendations | Planned, not implemented |
| Email delivery | Local development inbox only; no email provider yet |
| Public deployment | Not yet; see [what has to be done first](docs/deployment.md) |

## Technology

- [Next.js](https://nextjs.org) 16 (App Router), [React](https://react.dev) 19 and TypeScript
- [PostgreSQL](https://www.postgresql.org) with [Prisma](https://www.prisma.io) 7
- [Better Auth](https://www.better-auth.com) for accounts and sessions
- [Tailwind CSS](https://tailwindcss.com) 4 and custom CSS
- [three.js](https://threejs.org) for the opening animation
- Node.js's test runner, with browser tests in Chrome or Edge

## Running it locally

You need **Node.js** 20.19 or later in version 20, 22.12 or later in version 22, or 24 and
up, and **PostgreSQL** with its command-line tools. Development uses PostgreSQL 17. The
catalog update makes a backup with `pg_dump`, so that has to be on your `PATH` (on Windows,
the default PostgreSQL 17 folder is found by itself).

1. **Install the dependencies**

   ```bash
   git clone https://github.com/pranavj834/Televore.git
   cd Televore
   npm install
   ```

2. **Create a database**, for example with `createdb televore_dev`.

3. **Configure the environment.** Copy `.env.example` to `.env`, then fill in
   `DATABASE_URL` and `BETTER_AUTH_SECRET`. The file explains each value. `.env` is ignored
   by Git: never commit it.

4. **Set up the database and generate its client**

   ```bash
   npx prisma migrate deploy
   npx prisma generate
   ```

5. **Load the catalog** from TVmaze

   ```bash
   npx tsx prisma/scripts/download-catalog.mts               # about 11 minutes
   npx tsx prisma/scripts/update-catalog.ts                  # a preview, which ends with a code
   npx tsx prisma/scripts/update-catalog.ts --apply <code>   # makes the previewed changes
   ```

   Backups are saved to `Afterwatch-backups` (the project's former name), next to the
   project folder. [The catalog's documentation](prisma/data/README.md) has the details.

6. **Start the app**

   ```bash
   npm run dev
   ```

   Open [http://localhost:4321](http://localhost:4321). When you create an account, the
   confirmation email appears at [/dev-inbox](http://localhost:4321/dev-inbox) instead of
   being sent.

For a production build, use `npm run build` and `npm start -- -H localhost -p 4321`.
Creating accounts there needs `EMAIL_TRANSPORT="dev-inbox"`, for local use only.

## Checks

| Command | |
| --- | --- |
| `npx tsc --noEmit` | Types |
| `npm run lint` | Lint |
| `npm test` | Unit tests |
| `npm run test:integration` | Tests against temporary databases |
| `npm run test:e2e` | Tests in a browser, against temporary databases; slow |

The last two create and remove databases of their own, so the PostgreSQL user in
`DATABASE_URL` must be allowed to create databases. They don't change your development data.

## Documentation

- [The catalog](prisma/data/README.md): its source, how updates work, and its license
- [Before public deployment](docs/deployment.md): requirements, security and known limitations
- [Third-party notices](THIRD_PARTY_NOTICES.md): data, fonts, models and artwork
- [The opening's files](public/opening/README.md)

## Data sources

- Show information and artwork come from [TVmaze](https://www.tvmaze.com), whose API is
  licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- Some alternative titles come from [Wikidata](https://www.wikidata.org)
  ([CC0](https://creativecommons.org/publicdomain/zero/1.0/)).

Televore isn't affiliated with or endorsed by either of them, or by the makers of the shows.

## License

No license has been chosen for Televore's own source code, so all rights to it are
reserved for now. Third-party data and assets keep their own licenses, which are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
