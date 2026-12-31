# Sandbox deployment and recovery

This runbook describes operating the existing single API deployment. A Dockerfile
or Terraform plan does not prove that EC2, TLS, backup or real gateway delivery has
been exercised. Record those separately after an actual sandbox drill.

## Configuration and access

Use `server/.env.example` as the inventory. Keep `.env` out of Git and images
(the Docker ignore files exclude it). Inject runtime values via a secret manager
or a restricted environment file outside the checkout. Do not paste secrets,
JWTs, OTPs, addresses or payment payloads into screenshots or reports.

Required: PostgreSQL settings and a strong random `JWT_SECRET` (`openssl rand -hex 32`). In
production the API refuses to start without one, or with an example value. For online
payments set Razorpay **test-mode** key ID/secret plus a separate webhook secret;
subscribe the dashboard webhook to `/api/bookings/webhook`. Signature verification
uses the exact raw JSON bytes before parsing. Use HTTPS for gateway callbacks.
Email, cloud storage and Redis have their own configuration; blank values do not
prove those integrations work. Set `CLIENT_URL`/`FRONTEND_URL` explicitly.

Use an EC2 IAM role for AWS access rather than long-lived access keys. Keep
PostgreSQL/Redis and `/metrics` private. Restrict inbound access to HTTPS and
administrative access to an approved route. The current local compose file exposes
DB/Redis/LocalStack ports and uses test credentials: it is a local emulator setup,
not the production security configuration. Do not deploy it unchanged publicly.

PostgreSQL requires an explicit `DB_SSL_MODE`: `disable` for a trusted local
PostGIS connection, or `verify-full` for TLS with certificate chain and hostname
verification. With `verify-full`, Node's default trust store is used unless
`DB_SSL_CA_FILE` names a readable PEM CA bundle. A custom bundle replaces Node's
default roots for this connection. Mount the file read-only into the API container
if needed, and use the database hostname covered by the server certificate.

Migration: before restarting an existing deployment, set `DB_SSL_MODE=verify-full`
and configure its CA if required. Remove `sslmode=require`, `prefer`, `verify-ca`,
and other SSL parameters from `DATABASE_URL`; these modes are rejected. A URL may
instead specify `sslmode=verify-full` or `sslmode=disable`, provided it agrees with
`DB_SSL_MODE` when both are set. `PGSSLMODE` is rejected. Do not use plaintext for
a remote connection just to work around a certificate failure. Local Compose sets
`DB_SSL_MODE=disable` for its internal PostGIS instance. Restart the API only
after validating settings against the intended database in a sandbox.

For a TLS failure, verify DNS and the database port, the hostname in DATABASE_URL,
and the CA bundle path and permissions. A certificate can be inspected with
`openssl s_client -starttls postgres -connect db.example.com:5432 -servername db.example.com -verify_hostname db.example.com -verify_return_error -CAfile postgres-ca.pem`.
Use the actual hostname and CA file for your environment. Do not print database
URLs or credentials in logs or screenshots.

Current CORS also accepts Vercel subdomains and local/private origins; restrict deployment
origins if you require a strict public origin allowlist. JWT authorization remains
the access boundary; CORS is not authorization.

## Migrate before starting the API

Take a backup, stop booking writers, and confirm the target environment. Existing DB:

```powershell
npm run migrate:integrity --prefix server
npm run migrate:chat --prefix server
```

Then apply everything newer than that baseline:

```powershell
npm run migrate:status --prefix server
npm run migrate:pending --prefix server
```

`migrate:status` only reads. `migrate:pending` applies the missing files listed in
`server/migrations/pending.js` in one transaction, records each in `schema_migrations`
with a checksum, and takes an advisory lock so two deploys can't run it at once. A file
edited after it was applied is refused: add a new one instead. The current files are
additive, so the previous API version keeps working after them. Migrate first, then deploy.

Fresh DB uses `npm run migrate --prefix server` and `npm run migrate:chat --prefix
server`. The integrity migration requires `btree_gist`; do not delete conflicting
legacy records to force it through. Resolve overlaps/duplicate payment IDs with
an explicit audit. Migration success checks new writes but does not validate every
historical row.

The main migration runs its current schema steps on one connection in a single
transaction. PostgreSQL rolls back those steps if a statement fails or the
connection ends before commit. Locks can therefore remain held for the entire
migration; stop writers and plan for the lock time. The current extension creation
and non-concurrent indexes can run inside the transaction. Any future operation
that PostgreSQL requires outside a transaction, such as `CREATE INDEX CONCURRENTLY`,
needs a separate explicitly managed step. If connection loss occurs during commit,
inspect the database before retrying because the commit outcome may be uncertain.
Earlier partial migrations from older runner versions are not automatically undone.
The runner skips only its designated spatial setup when PostgreSQL reports PostGIS
is neither installed nor available; permission errors and failures in an available
PostGIS installation fail the migration. `btree_gist` remains required.

After reviewing historical issues:

```powershell
npm run validate:integrity --prefix server
```

For a sandbox API image, from the repository root:

```powershell
docker build -t taskgenie-api:sandbox ./server
# Create /secure/taskgenie-api.env outside the repository on the deployment host.
docker run -d --name taskgenie-api --restart unless-stopped --env-file /secure/taskgenie-api.env -p 127.0.0.1:5000:5000 taskgenie-api:sandbox
```

Put an HTTPS reverse proxy in front of loopback port 5000. The API Dockerfile sets
`PORT=5000` and runs as `node`; its health check uses liveness. A custom port must
also update the container health check. Never put payment secrets in Vite's public
`VITE_*` variables. The browser's API URL is public and should use the HTTPS API.

## Probes and logs

- `/health/live`: process responds; it does not check dependencies.
- `/health/ready`: PostgreSQL SELECT with a two-second query timeout, plus the
  pool's connection-acquisition timeout. Returns 503 if the DB check fails. Error
  responses omit driver details. Notification intent is stored in the PostgreSQL
  outbox; `waiting-for-redis` means delivery is paused while intent stays durable.
  An unavailable outbox (including a missing migration) returns 503 and reports
  `outbox-unavailable` separately from database connectivity.
- `checks.schema`: `behind` lists migrations the code needs and the database lacks.
  With `NODE_ENV=production` this returns 503, so a rolling deploy keeps the old
  version serving. Elsewhere it returns 200 and `npm run dev` prints the command to run.
- `eventQueue.engine=bullmq`: Redis-backed mode is configured; this is not an
  end-to-end delivery check. Counts and `oldestPendingSeconds` come from the shared
  outbox, not a complete Redis backlog or payment-worker health check.
- `/health`: compatibility process probe; use `/health/ready` for DB readiness.
- `/metrics`: HTTP latency/status, booking transitions, pool and queue counters.
  In production it answers 404 unless the request carries `Authorization: Bearer <METRICS_TOKEN>`.
  `/health/ready` then shows only the verdict; the same token shows pool and breaker detail.
- Logs are one JSON line per request (`LOG_LEVEL`, default `info`). To follow one report, search
  for its `request_id`, which is also the `X-Request-Id` response header.

Inspect logs with `docker logs --since 15m taskgenie-api`. Watch 5xx/conflict
rates, DB pool waits, reconciliation failures and queue retries. Payment provider
error messages may include external identifiers; restrict log access and retention.
Do not interpret a green liveness probe as proof that payment reconciliation works.

## Limits you can tune

| Variable | Default | Meaning |
| --- | --- | --- |
| `DB_POOL_MAX` | 20 | Connections per instance. Instances x this must stay under the database's limit |
| `DB_QUERY_TIMEOUT_MS` | 10000 | Longest single read outside a transaction |
| `DB_STATEMENT_TIMEOUT_MS`, `DB_LOCK_TIMEOUT_MS`, `DB_IDLE_TRANSACTION_TIMEOUT_MS` | 15000, 8000, 30000 | The same inside a transaction. Migrations lift them |
| `RATE_LIMIT_USER`, `RATE_LIMIT_ADDRESS` | 600, 1500 | Requests per 15 minutes per signed-in person, and per address for visitors |
| `TRUST_PROXY_HOPS` | 1 | Proxies in front of the API. If rate limits hit unrelated visitors together, this is too low |
| `EVENT_QUEUE_CONCURRENCY` | 10 | Messages one instance delivers at once |
| `OSRM_URL` | public demo server | Travel times. The public server allows only light use; run your own before real traffic |

Delivered messages are removed from `notification_outbox` after 14 days; failed ones stay.

## Background booking work

Every API instance runs `services/bookingAutomation.js` once a minute. It lapses
unanswered cash requests, sends reminders a day and two hours before a job, and releases
escrow for customer no-shows. Rows are claimed with `FOR UPDATE SKIP LOCKED` and messages
enter the outbox in the same transaction, so instances can overlap and a crash neither
loses nor repeats a message. It waits while the schema is behind. Set
`BOOKING_AUTOMATION_ENABLED=false` to stop it. Watch for `booking_automation_finished`
and `booking_automation_failed`; a step that failed reports `-1`.

`GET /api/bookings/recovery/health` lists `unfinished_paid_bookings`: paid jobs still open
two days after they should have ended. Their money stays in escrow until an administrator
settles them, because the system can't know whether the work was done.

If Redis stops answering, rate limiting falls back to per-instance counters within 750 ms
and tries Redis again every five seconds. Requests are not held up.

## Accounts and administrators

`20270101_account_security` must be applied **before** this version starts: every sign-in
writes a session. People who are signed in stay signed in.

`20270102_admin_two_factor` goes in before its version too. After that, administrators must
use two-step sign-in: the first visit to `/admin` shows a QR code to scan, and everything
else is refused until it's done. **Set it up right after deploying**, because until then a
stolen password is enough to connect someone else's phone.

- Lost phone: sign in with a recovery code. Lost both:
  `node server/scripts/resetTwoFactor.js EMAIL`, after checking who is asking.
- Authenticator secrets are encrypted with `TWO_FACTOR_KEY`, or `JWT_SECRET` if that is
  empty. Changing the one in use means administrators must be reset and set up again.
- To end every session of one person: `UPDATE user_sessions SET revoked_at=now() WHERE user_id=… AND revoked_at IS NULL;`
  and `UPDATE users SET tokens_valid_after=now() WHERE id=…;`. It takes effect within 30 seconds.
- To end everyone's sessions, change `JWT_SECRET` and restart.
- `GET /api/admin/audit` lists what administrators changed. An entry without `status_code`
  means the server stopped before the action finished.
- `node scripts/ensureAdmin.js` makes an administrator. Set `ADMIN_PASSWORD`, or it prints a random
  one once. **Earlier versions used a password written in this repository: if you ever ran one
  without `ADMIN_PASSWORD`, change that password now.** Demo accounts from the seed scripts
  used `password123`. `node server/scripts/publishedPasswords.js` finds and fixes both.

## Load test

`node server/scripts/loadTest.js` measures one API instance. Set `LOAD_TEST_DATABASE_URL` to a
PostgreSQL server on your own computer; it creates a separate database there, fills it with
2,000 providers and 5,000 customers, and removes it afterwards. It refuses any other machine
and blanks the settings in `.env`, so it can't touch the live site.

## Payment/refund incident procedure

1. Read booking/order/payment identifiers from authorized tools. Compare gateway
   test dashboard status, stored booking state, and `booking_refunds` intent.
2. Correct credentials/connectivity first. The API scanner runs every 30 seconds
   when configured and locally avoids overlapping runs; DB locks/claims protect
   concurrent processes. If scheduling it separately, disable the API scanner with
   `PAYMENT_RECONCILIATION_ENABLED=false`.
3. `npm run reconcile:payments --prefix server` contacts the configured gateway
   and can submit pending refunds. It is an operational command, not an offline
   test. Confirm test/live environment before running it.
4. For `submitting`/`unknown`, search the gateway by intent receipt UUID and
   payment ID. Reconcile a discovered result. **Never reset unknown to pending or
   call refund again solely because an HTTP response was lost.**
5. A failed refund is not automatically resubmitted. Review it in the gateway
   dashboard with the configured account. Record resolution and reconcile.

Read-only inspection, through a restricted PostgreSQL session:

```sql
SELECT state, count(*) FROM booking_refunds GROUP BY state;
SELECT id, booking_id, state, gateway_refund_id, updated_at
FROM booking_refunds WHERE state IN ('submitting','unknown','failed')
ORDER BY updated_at;
```

If Redis is unavailable, booking DB correctness remains enforced. Booking-status
email intents are now written in the booking transaction. Apply
`npm run migrate:outbox --prefix server` before running this version. Redis outages
leave email work in the outbox. Exhausted jobs are retained there for inspection
and explicit replay; see [notification architecture and recovery](NOTIFICATION-QUEUE.md).
There is no separate Redis DLQ. Do not promise exactly-once SMTP delivery or replay
external sends without considering duplicates.

## Backup and restore drill

Use PostgreSQL client tools compatible with the server. Supply PGHOST, PGPORT,
PGDATABASE, PGUSER and a restricted `.pgpass`/PGPASSFILE outside Git. Avoid passwords
in CLI arguments. In PowerShell, verify every native command's exit code:

```powershell
$taskgenieBackup = Join-Path $env:TEMP ('taskgenie-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.dump')
pg_dump --format=custom --no-owner --no-acl --file "$taskgenieBackup"
if ($LASTEXITCODE -ne 0) { throw 'Backup failed' }
pg_restore --list "$taskgenieBackup"
if ($LASTEXITCODE -ne 0) { throw 'Archive validation failed' }
# Use a new, isolated database name; do not restore over the application DB.
createdb taskgenie_restore_drill
if ($LASTEXITCODE -ne 0) { throw 'Restore DB creation failed' }
pg_restore --exit-on-error --single-transaction --no-owner --no-acl --dbname taskgenie_restore_drill "$taskgenieBackup"
if ($LASTEXITCODE -ne 0) { throw 'Restore failed' }
```

Listing an archive is not a restore test. After restore, compare row counts,
payment identifiers, constraints and a read-only booking/chat sample with the
source. To test the restored API, use a separate environment with payment scanner
disabled and no email, storage or payment credentials. A restored database alone
does not restore Redis jobs or S3/Cloudinary assets. Back up assets independently;
encrypt and restrict backups because they contain personal data.

The evidence tests do not back up or restore your application data. Record a
deployment restore drill separately before claiming tested disaster recovery.

## Rollback and sandbox verification record

Keep the previous image and a verified backup. The integrity migration adds
columns/constraints without deleting records; an older writer may no longer meet
the stricter constraints. Validate compatibility before switching images. Do not
drop constraints blindly to make rollback work. Stop reconciliation/writers before
restoring a snapshot and reconcile any gateway events occurring since the backup.

Record commit/image, environment, migration result, readiness, browser booking and
chat check, signed real test-mode payment/webhook/refund results, and backup/restore
duration. Mark each untested item **not verified**. The current local evidence
does not certify EC2 deployment or real payment delivery.
