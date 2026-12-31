# Backend interview guide

What an interviewer is likely to push on, what TaskGenie does, why, and where to point.
Every answer has code behind it and most have a test that fails without it. Read
[the honest limits](#honest-limits) too: saying where a design stops is what makes the
rest believable.

**The 30-second version.** "TaskGenie is a home-services marketplace on Express, PostgreSQL
and Redis. The hard parts are that two people can want the same slot, and that payments
arrive late, twice, or not at all. PostgreSQL is the source of truth for both: an exclusion
constraint makes double booking impossible, and payments and refunds are recorded as
intents that a reconciler finishes. Redis only makes things faster. If it dies, nothing
becomes wrong."

**A two-minute demo.** Open `/api/docs`, sign in on two browsers, change the password in one
and watch the other get signed out. Then run the test that fires 50 bookings at one slot.

## Bookings and concurrency

**Two people book the same slot at the same millisecond. What happens?**
One gets it, the other gets `409`. There are three layers. A Redis lock turns most losers
away early. A transaction-level advisory lock per provider and day makes the check and the
insert one step. A GiST exclusion constraint on the time range refuses an overlap even from
someone typing SQL by hand. Only the last one is a guarantee; the others save work.
*Code:* `createBooking`, `20261011_booking_integrity.sql`. *Library:* `btree_gist`.
*Proof:* 50 simultaneous HTTP requests, one booking, Redis switched off on purpose.

**Why not just `SELECT … FOR UPDATE`?** You can't lock a row that doesn't exist yet. Both
people look, both see a free slot, both insert. Lock something they share, or let a
constraint decide.

**Why not `SERIALIZABLE`?** It would work, with retries everywhere. The advisory lock limits
waiting to one provider's day, and I can say exactly what waits for what.

**The customer's phone loses signal after tapping Book and retries.** The client sends an
`Idempotency-Key`. The same key returns the same booking. The same key with a different body
is refused, because a hash of the request is stored with it.

**Who may move a booking from one state to another?** A table of allowed transitions per
role, checked under a row lock (`utils/bookingLifecycle.js`). Starting and finishing need
codes only the customer sees, and wrong codes lock.

## Payments

**The browser says paid, the webhook says paid, and the reconciler finds it paid.** All
three call one function that locks the booking and checks order, amount, currency and
capture. Whoever comes first wins; the rest change nothing. Webhook events are also stored
by id, so a repeat is recognised.

**Why verify the signature over the raw body?** Parsing and re-serialising JSON can change a
byte, and then the HMAC no longer matches. The comparison is constant-time.

**The money arrives after the five-minute hold ran out and someone else has the slot.** The
capture and a refund intent are saved in one transaction. The new booking is untouched.

**You call the refund API and the connection drops. Do you retry?** No. It may have worked,
and a second call could pay twice. The intent becomes `unknown` and a job looks it up at
Razorpay by our own receipt. If it can't be found, a person decides.

**How do you store money?** In whole paise, in a ledger that is only ever added to. A balance
is a sum, so it can always be explained. Floats can't hold 0.1 exactly.

## Sign-in and security

**JWTs can't be revoked. How do you log someone out?**
The token carries a session id that points at a row in `user_sessions`. The signature lets
us refuse made-up tokens without a query; the row makes sign-out, password changes and
account deletion real. The lookup is cached for 30 seconds and cleared on every instance
through Redis pub/sub, and open sockets for that session are closed.
*Code:* `services/sessions.js`. *Proof:* `accountSecurity.integration.test.js`.

**So it's stateful. Why use a JWT at all?** Mostly because the app already used them, and old
ones had to keep working through the deploy. A random id would do the same job. What the
signature adds is that junk never reaches the database.

**Why not access and refresh tokens?** They exist so that an API can skip the lookup and
still log people out within minutes. My lookup is a cached read, so I'd gain little. They
would also have to live somewhere: the site (Vercel) and API (Render) are on different
domains, so a refresh cookie is a third-party cookie that browsers block, and a refresh token
in `localStorage` is as easy to steal as an access token. On one domain I'd choose an
`HttpOnly` session cookie.

**`localStorage` can be read by XSS.** Yes. That's the cost of the two domains. It's limited
by short caching, a visible device list with remote sign-out, and by a stolen session not
being enough to take the account: changing the password needs the old one, and changing the
email needs a code sent to the new address, after which the old address is told.

**CSRF? CORS?** The API reads a header, not a cookie, so another site can't make your browser
send it. CORS isn't access control; anyone can call the API with `curl`.

**Someone registers with my email before I do.** This is called pre-hijacking. They wait for
me to join with Google, then use their password. Here, when Google proves the address and
nobody had before, the old password is removed and its sessions end.

**How do you stop guessing?** Wrong password and unknown address get the same answer in the
same time, because a bcrypt comparison runs either way. "Forgot password" answers before it
looks. Attempts are limited by address and account, with a captcha.

**A six-digit code with five tries. What if I send 100 guesses at once?** That used to work:
each request read "0 attempts" before any of them wrote. Now one `UPDATE … SET attempts =
attempts + 1 WHERE attempts < 5 RETURNING` counts the guess *before* checking it. Reset
links use the same idea and work once even when used eight times together.

**Why bcrypt, and what's its catch?** It's slow on purpose and salted. It ignores everything
after 72 bytes, so longer passwords are refused instead of silently cut. Codes are short, so
they're stored with a keyed HMAC; reset tokens are 256 random bits, so SHA-256 is enough.

**An admin's password leaks. Then what?** It isn't enough: admins also need a code from an
authenticator app (TOTP, RFC 6238). After the password the API returns a five-minute
challenge, not a session, and it can't be used as one. The rule sits in the shared sign-in
check and in the socket handshake, so a new route can't forget it.
*Code:* `services/twoFactor.js`. *Libraries:* `otpauth`, `qrcode`.

**Someone sees the code over my shoulder.** It's already used. The database remembers the
newest 30-second step and accepts only a later one, in the same `UPDATE`, so five requests with
one code let one in. Five wrong tries lock it for 15 minutes.

**Why encrypt that secret when you hash passwords?** A hash only lets you compare. Making the
expected code needs the secret itself, so it's encrypted (AES-256-GCM) with a key that isn't
in the database, and tied to its owner so it can't be copied to another row. Recovery codes
are only compared, so they're hashed.

**Why not SMS?** Numbers get hijacked and every message costs money. Passkeys would be better
still, because a fake site can't collect them the way it can a code.

**What stops an admin from abusing access?** Every change an admin makes is written to
`admin_audit_log` *before* it runs, and doesn't run if that fails. A trigger refuses edits
and deletes. Passwords and codes are hidden.

**A user asks you to delete their data.** Bookings and ledger entries belong to two people and
the accounts, so the row stays as an empty shell and the personal parts are erased: name,
email, phone, addresses, documents. It's refused while a booking, refund, dispute or balance
is open.

## Data and performance

**Offset or cursor pagination?** Both. Chat and the audit log use a cursor: new rows can't
shift a page and page 1,000 costs the same as page 1. Booking history uses page numbers
because people jump around in it. Sizes are capped at 100.

**How do you choose an index?** By measuring. With 200,000 users, a reset link took 20 ms and
read the whole table; a partial index over just the rows that have a token made it 0.01 ms. I
also tried indexes for booking history and reviews. They saved about 0.3 ms with 200
bookings per person and would have slowed every insert, so I left them out.

**A popular page's cache expires and 500 requests arrive.** One rebuilds it and the rest wait
for that one (`utils/singleFlight.js`). This is per instance, so three instances rebuild it
at most three times, which is fine.

**How do you find providers nearby?** PostGIS with a spatial index. Without PostGIS the app
calculates every distance itself (haversine), which is fine for thousands of providers and not
for millions. With a day given, only people who are really free then count, travel time
included.

**How do you change the schema without downtime?** Migrations only add, so the old version
keeps running. They have checksums and take a lock, so two deploys can't race. The new
version reports "not ready" until the schema matches, so the platform keeps the old one.

## Queues and real time

**You save a booking, then the process dies before the email is queued.** The message is
saved in the same transaction, in an outbox table. A dispatcher moves it to BullMQ. Several
dispatchers can run because each claims rows with `FOR UPDATE SKIP LOCKED`.

**Can an email be sent twice?** Yes, if we crash between sending and recording it. That's
at-least-once, and SMTP allows nothing better. What matters (bookings, notifications, money)
has unique keys, so a repeat changes nothing.

**How does chat survive a lost connection?** Save first, push second. Each message has an id
made by the client, so resending is safe. After reconnecting, the client asks for everything
after the last id it has. Redis carries pushes between instances.

## When things break

| If this breaks | People notice | Why |
| --- | --- | --- |
| Redis | Little. Emails wait in PostgreSQL; limits are counted per instance | Redis holds nothing we can't lose |
| Razorpay | "Try again" at once, not after 30 seconds | Circuit breaker (`opossum`) |
| Maps | Slots with plenty of travel time stay bookable | Breaker, then a careful estimate |
| One slow query | Other pages keep working | Timeouts, and a bulkhead that limits what one area may use |
| PostgreSQL | `503` with `Retry-After`. Nobody is signed out | "Can't check the token" is not "bad token" |
| A deploy | Nothing. Work in progress finishes | Graceful shutdown |

**A customer says "it failed at 3 pm". Now what?** Every response has an `X-Request-Id`, and
the error shows it. Every log line of that request carries it (`AsyncLocalStorage` and
`pino`), including the audit log. Routes are logged as patterns, never with ids or tokens.

**How would you know before they tell you?** Prometheus: latency and errors by route, pool
waits, queue age, breaker state. `/metrics` needs a token in production.

**Liveness and readiness?** Liveness asks "should I be restarted?" and never checks the
database, or an outage would restart every instance for nothing. Readiness asks "should I get
traffic?" and does.

## Scaling

**How much can it take?** Measured with `server/scripts/loadTest.js`: one instance with
PostgreSQL, Redis and the load generator sharing 4 cores, 2,000 providers, 5,000 customers.

| | At once | Requests/s | Middle | 99th percentile |
| --- | ---: | ---: | ---: | ---: |
| Search nearby | 50 | 1,305 | 35 ms | 64 ms |
| Make a booking | 50 | 351 | 138 ms | 208 ms |
| Mixed visit | 100 | 940 | 126 ms | 211 ms |
| Mixed visit | 400 | 620 | 71 ms | 3,686 ms |

It levels off near 940 a second. At 400 at once it's past its limit: about two in three
requests got a quick `503` with `Retry-After`, nothing crashed, and there were no double
bookings. "At once" means requests with no pause between them, not people. A small hosted
instance will manage less, so run it yourself and quote your own numbers.

**10x the traffic?** Add API instances; they share nothing but PostgreSQL and Redis. The limit
is database connections (instances x `DB_POOL_MAX`), so next a pooler, then a read replica for
search.

**100x?** Partition bookings by month and give search its own store, fed from the outbox. I
wouldn't split into microservices first: a booking and its payment need one transaction.

## Testing

**What do you mock?** Only what costs money or leaves the machine: Razorpay, Google, email,
captcha. Races are tested against a real PostgreSQL, because a mock can't lose a race.

## Honest limits

- Ending a session is immediate on instances that hear the message. If Redis drops it, or a
  lookup was already running, a stopped session can last up to 30 seconds more.
- New email addresses aren't confirmed at sign-up, only when Google, a reset link or an email
  change proves them.
- One admin can do everything. The log shows it afterwards; it doesn't prevent it.
- A code from an app can still be phished by a fake site that passes it on at once.
- Viewing sensitive data isn't in the audit log, only changing it.
- The API docs cover the main routes. A test checks that every documented route exists, not
  that every field matches.
- The load test ran on one machine with everything on it, not on production, and real Razorpay
  money has not moved through the app.
