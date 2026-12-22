# Before public deployment

Afterwatch runs locally without any of this. **Everything in the "Required" list must be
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

Emails (address verification, password resets) are only saved to a local folder for
now. In production the app refuses to send them until a provider is added and
`EMAIL_TRANSPORT` is set (see `src/lib/email/send.ts`). Without it, nobody can confirm
an email address, so nobody can sign in.

### 3. Set the secrets and address

- `BETTER_AUTH_SECRET`: a new random value for each environment, never reused from
  development (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`).
  It signs session cookies and email links, and keys the sign-in counters; changing it
  signs everyone out and makes sent links stop working.
- `BETTER_AUTH_URL`: the public `https://` address. With an `https` address, session
  cookies are only ever sent over HTTPS.
- `DATABASE_URL`: the production database.

### 4. Bring the database up to date

Run `npx prisma migrate deploy` with the production `DATABASE_URL` before starting the
new version.

## Sign-in protection (for reference)

- **Per IP address:** sign-in 5 per minute; sign-up 5 per 10 minutes; reset and
  verification emails 3 per 15 minutes (`src/lib/auth/auth.ts`).
- **Per account, from any IP address:** after 4 unsuccessful sign-ins, a 1-minute wait;
  each further one waits 5, 15, then 30 minutes (never longer). The count starts again
  after a successful sign-in, a password reset, or a day without unsuccessful attempts.
  Email addresses without an account are treated the same, so this doesn't reveal who
  has one (`src/lib/auth/signInThrottle.ts`).
- When both apply, the answer names both, and the sign-in form waits for the longer one
  (`src/lib/auth/signInLimits.ts`).
- Someone who knows a person's email can keep their account waiting by guessing wrong
  every half hour. Resetting the password always works, ends the wait at once, and lets
  them sign in straight away.
