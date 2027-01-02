# Before public deployment

Televore runs locally without any of this. **Everything in the "Required" list must be
done before the app is open to the public.** The hosting provider hasn't been chosen
yet, so the exact values depend on that choice.

## Required

### 1. Tell the app where to find each visitor's real IP address

**Why:** sign-in, sign-up and password-reset requests are rate-limited per IP address
(see "Sign-in protection" below). The app learns a visitor's address from a request
header. Unless it's told which header the hosting provider sets, it reads
`X-Forwarded-For`, which **anyone can make up**: a visitor can send a different made-up
address with every request and avoid the per-IP limits entirely. This was confirmed
on a production build during development.

**What to do:** set exactly one of these environment variables, based on how the host
passes on the visitor's address:

| Variable | Use when | Example |
| --- | --- | --- |
| `AUTH_IP_ADDRESS_HEADERS` | The host (or a CDN in front of it) puts the visitor's address in a header of its own, **replacing** any value the visitor sent. | `AUTH_IP_ADDRESS_HEADERS="cf-connecting-ip"` |
| `AUTH_TRUSTED_PROXIES` | Requests pass through proxies you know the addresses of, which each **add** to `X-Forwarded-For`. The app then uses the last address that isn't one of these proxies. | `AUTH_TRUSTED_PROXIES="10.0.0.0/8"` |

Both take a comma-separated list. Which header or proxy addresses are right depends
on the provider: check its documentation for the header that holds the client's IP
address and whether it overwrites what the client sends. Never use a header that
reaches the app unchanged from the visitor.

**How to check:** after deploying, sign in once with a wrong password while sending a
made-up header, for example
`curl -X POST https://<site>/api/auth/sign-in/email -H "Origin: https://<site>" -H "Content-Type: application/json" -H "X-Forwarded-For: 203.0.113.9" -d "{\"email\":\"test@example.com\",\"password\":\"wrong-wrong-wrong\"}"`.
Then look at the `RateLimit` table: the newest `key` must start with your real IP
address, not `203.0.113.9`.

While neither variable is set, the production server logs a warning when it starts:
`AUTH_IP_ADDRESS_HEADERS or AUTH_TRUSTED_PROXIES is not set ...`.

### 2. Choose an email provider

Emails (finishing a registration, password resets) are only saved to a local folder for
now. In production the app refuses to send them until a provider is added and
`EMAIL_TRANSPORT` is set (see `src/lib/email/send.ts`). Without it, nobody can create
an account. Never set `EMAIL_TRANSPORT="dev-inbox"` on a
public server: it writes sign-in links to files on the disk.

The provider's code must also:

- **Send in the background** (for example with Next.js's `after()`), so the answer
  doesn't wait for it. Only addresses with an account get an email, so if the answer
  waits, slow answers show who has one. The pages hide differences up to half a second,
  not more.
- **Limit password-reset emails per recipient.** For now they're only limited per
  sender's IP address, so many computers together could flood one person's inbox.
  (Registration emails already have such a limit.)
- **Make failures visible to us.** People see the same message whether or not an email
  could be sent (an error would show who has an account). Failures are only in the log,
  as `"where":"auth/email"`: set up an alert for them.

### 3. Set the secrets and address

- `BETTER_AUTH_SECRET`: a new random value for each environment, never reused from
  development (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`).
  It signs session cookies and email links, and keys the sign-in counters; changing it
  signs everyone out and makes sent links stop working.
- `BETTER_AUTH_URL`: the public `https://` address. With an `https` address, session
  cookies are only ever sent over HTTPS. With `http`, the production server logs a
  warning when it starts.
- `DATABASE_URL`: the production database.
- `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`: only if the app runs on several servers. They need
  the same value, or saving fails when a page and its request reach different ones.

### 4. Bring the database up to date

Run `npx prisma migrate deploy` with the production `DATABASE_URL` before starting the
new version.

### 5. Settings at the hosting provider

- **HTTPS only:** redirect `http` to `https`, and send a `Strict-Transport-Security`
  header once that works.
- **Limit the size of requests** to, say, 100 KB for `/api/auth`. The app reads a
  request completely before refusing it, so very large ones cost memory.
- **Keep the log private**, and alert on `"level":"error"`. Passwords, tokens and email
  addresses are removed from it, but it still shows what people do.
- **Database:** not reachable from the internet, encrypted connections, a user with only
  the rights the app needs, and backups that have been tried out.

### 6. Known vulnerabilities in dependencies

`npm audit` reports 4 high-severity entries (checked on 22 December 2026), from two causes. Both come
with the Prisma 7 command-line tool, and there's no fix for them within Prisma 7 yet:

- `effect` (a slow regular expression): only used by the Prisma tool to read its own
  settings, never with visitors' data.
- `mysql2` (SQL injection): a driver for MySQL. Televore uses PostgreSQL.

Neither is part of the built app. Don't use `npm audit fix --force`, which installs an
unfinished Prisma 8. Check again before deploying, and update when Prisma 7 has a fix.

### 7. Decisions and legal requirements

These are missing on purpose, but a public site needs an answer to them:

- **Deleting an account** and getting a copy of one's data. Many countries' privacy laws
  require both. For now it has to be done by hand in the database.
- **A privacy policy.** Besides what people enter, the app stores IP addresses and browser
  details of each session (until it ends or expires) and IP addresses for the rate limits
  (at least 15 minutes, until the next clean-up).
- **Unfinished registrations** hold the email address of someone who may never have asked
  for one, for up to 7 days. Mention that in the privacy policy.
- **Bots:** sign-up has no CAPTCHA, only limits per IP address.
- **The figure in the opening** (`public/opening/man.glbz`) is a Ready Player Me avatar
  under CC BY-NC 4.0: it needs a credit, and has to be replaced before any commercial use.
- **Show artwork** belongs to the shows' owners, and TVmaze's license for its data doesn't say
  that it covers pictures. Check the rights first, also for the four posters in `public/opening`.
  See [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

### 8. Limit how much one person can save

Marking episodes as watched needs an account, but has no limit on how often it can be done.
Add one per person before the site is public, also for diary entries once they exist.

## Known limitations

- **Updating the catalog.** Watched marks, ratings and reviews stay with their episode when
  TVmaze renumbers it. Always read the preview first, and decide its conflicts: see
  `prisma/data/README.md`. Pages that were open during an update refuse to save to an
  episode whose number changed, until they're reloaded.

- **Registration emails can be used up by a stranger.** Three requests for someone's
  address stop further emails to it for a day. The links in those three work, so its
  owner can still create the account with one of them.
- **A registration lasts 7 days, even if its owner didn't start it.** If a stranger
  started one, a link sent on its last day stops working when the 7 days are over. The
  owner can then ask for a new one, or, if 3 emails were sent that day, has to wait until
  the first of them is 24 hours old.
- **A finished registration can't be undone.** An address can't be changed, and accounts
  can't be deleted by their owner yet.
- **Sessions don't have a maximum age.** They end after 30 days without use, but one that's
  used regularly continues until signing out, a password change or a reset.
- **No second factor**, and no email when the password is changed.
- **An old tab notices only when it's looked at** that its session was ended on another
  device. The server refuses such a session at once, so only what was already on screen
  stays visible.
- **No full Content Security Policy.** Being shown inside other sites is blocked, but a
  policy for scripts would add a second line of defence against injected code. Next.js
  needs some setup for it (see its guide).
- **Clean-up runs when someone uses `/api/auth`**, at most once a minute. On a site without
  any visitors, expired records stay until the next one.

## Sign-in protection (for reference)

- **Per IP address:** sign-in 5 per minute; starting and finishing
  a registration 5 per 10 minutes each; reset emails 3 per 15 minutes (`src/lib/auth/auth.ts`).
- **Per account, from any IP address:** after 4 unsuccessful sign-ins, a 1-minute wait;
  each further one waits 5, 15, then 30 minutes (never longer). The count starts again
  after a successful sign-in, a password reset, or a day without unsuccessful attempts.
  Email addresses without an account are treated the same, so this doesn't reveal who
  has one (`src/lib/auth/signInThrottle.ts`).
- **Creating an account** starts with the email address (`src/lib/auth/registration.ts`).
  Links work once, for 24 hours; registrations end after 7 days; at most 3 emails in 24
  hours go to one address. Asking again never stops an earlier link from working.
- **Changing the password:** wrong current passwords are counted in the same way, but
  separately, so strangers can't keep someone from changing theirs.
- **Only the endpoints the app uses are open** (the list is in `src/lib/auth/handler.ts`).
  A new feature that needs another one has to add it there.
- When both apply, the answer names both, and the sign-in form waits for the longer one
  (`src/lib/auth/signInLimits.ts`).
- Someone who knows a person's email can keep their account waiting by guessing wrong
  every half hour. Resetting the password always works, ends the wait at once, and lets
  them sign in straight away.
