// Real routes, real JWTs and a freshly migrated PostgreSQL. Only Razorpay is replaced.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const { Client } = require("pg");

const serverUrl = process.env.BOOKING_TEST_DATABASE_URL;
if (process.env.REQUIRE_INTEGRATION_TESTS === "1" && !serverUrl) throw new Error("BOOKING_TEST_DATABASE_URL is required");

test("booking workflows end to end", { skip: !serverUrl, timeout: 100000 }, async (t) => {
	const name = `taskgenie_workflow_${crypto.randomUUID().replaceAll("-", "")}`;
	const admin = new Client({ connectionString: serverUrl });
	await admin.connect();
	await admin.query(`CREATE DATABASE ${name}`);
	const url = new URL(serverUrl); url.pathname = `/${name}`;
	Object.assign(process.env, {
		DATABASE_URL: url.href, DB_SSL_MODE: "disable", JWT_SECRET: "workflow-test-secret",
		RAZORPAY_KEY_ID: "rzp_test_fixture", RAZORPAY_KEY_SECRET: "fixture-secret", RAZORPAY_WEBHOOK_SECRET: "fixture-webhook",
	});
	const payments = new Map();
	require.cache[require.resolve("razorpay")] = { exports: class { constructor() { this.orders = {}; this.payments = { fetch: async (id) => payments.get(id) }; } } };

	const db = require("../config/db");
	let server;
	t.after(async () => {
		if (server) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
		await db.end();
		await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
		await admin.end();
	});
	const log = console.log; console.log = () => {};
	await require("../migrations/create_tables").runMigration().finally(() => { console.log = log; });

	const express = require("express"), jwt = require("jsonwebtoken");
	const app = express();
	app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
	app.use("/api/bookings", require("../routes/bookingRoutes"));
	app.use("/api/dashboard", require("../routes/dashboardRoutes"));
	app.use("/api/reviews", require("../routes/reviewRoutes"));
	app.use("/api/auth", require("../routes/authRoutes"));
	app.use(require("../middleware/errorHandler"));
	server = http.createServer(app);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

	const customer = crypto.randomUUID(), stranger = crypto.randomUUID(), provider = crypto.randomUUID(), service = crypto.randomUUID();
	for (const [id, role] of [[customer, "customer"], [stranger, "customer"], [provider, "provider"]]) {
		await db.query("INSERT INTO users(id,name,email,password,role,custom_id,lat,lng) VALUES($1,$2,$3,'unused',$4,$5,12,77)",
			[id, role, `${id}@example.com`, role, `${role === "provider" ? "SRV" : "CUS"}${id.replaceAll("-", "").slice(0, 20).toUpperCase()}`]);
	}
	await db.query("INSERT INTO services(id,name,description,price,slug) VALUES($1,'House Cleaning','Test',1200,'house-cleaning-test')", [service]);
	await db.query("INSERT INTO providers(user_id,status) VALUES($1,'approved')", [provider]);
	await db.query("INSERT INTO provider_services(provider_id,service_id,price) VALUES($1,$2,1200)", [provider, service]);
	for (let day = 0; day < 7; day++) await db.query("INSERT INTO provider_master_availability(provider_id,day_of_week,start_time,end_time) VALUES($1,$2,'08:00','20:00')", [provider, day]);

	const tokenFor = (id, role) => jwt.sign({ id, role, n: crypto.randomUUID() }, process.env.JWT_SECRET, { expiresIn: "1h" });
	const tokens = { customer: tokenFor(customer, "customer"), stranger: tokenFor(stranger, "customer"), provider: tokenFor(provider, "provider") };
	const call = async (who, method, path, body, headers = {}) => {
		const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
			method, body: body && (typeof body === "string" ? body : JSON.stringify(body)),
			headers: { "Content-Type": "application/json", ...(who && { Authorization: `Bearer ${tokens[who] || who}` }), ...headers },
		});
		return { status: res.status, data: await res.json() };
	};
	let day = 0;
	const book = () => call("customer", "POST", "/api/bookings", { provider_id: provider, service_id: service,
		date: `2040-01-${String(++day).padStart(2, "0")}`, start_time: "10:00", address: "Test service address", payment_method: "cod", latitude: 12, longitude: 77 });
	const row = async (id) => (await db.query("SELECT * FROM bookings WHERE booking_id=$1", [id])).rows[0];
	// A booking at a chosen distance from now, stored in India time like the API stores it.
	const insert = async (fields = {}) => {
		const b = { starts: "3 days", status: "confirmed", method: "cod", payment: "pending", action: null, paid: null, provider, ...fields };
		return (await db.query(`INSERT INTO bookings (user_id,provider_id,service_id,date,start_time,end_time,address,price,status,payment_method,payment_status,otp,completion_otp,latitude,longitude,action_by,razorpay_order_id,razorpay_payment_id)
			SELECT $1,$2,$3,t::date,date_trunc('minute',t)::time,LEAST(date_trunc('minute',t)::time + INTERVAL '1 minute', '23:59:59'::time),'Test service address',1200,$5,$6,$7,'1111','2222',12,77,$8,$9,$10
			FROM (SELECT (NOW() AT TIME ZONE 'Asia/Kolkata') + $4::interval AS t) x RETURNING *`,
			[customer, b.provider, service, b.starts, b.status, b.method, b.payment, b.action, b.paid && `order_${b.paid}`, b.paid && `pay_${b.paid}`])).rows[0];
	};
	const messages = async (id, type) => (await db.query(`SELECT event_type, payload->>'userId' AS user_id, payload->>'title' AS title, payload->>'message' AS message
		FROM notification_outbox WHERE payload->'notifData'->>'booking_id'=$1 AND payload->>'type'=$2 ORDER BY created_at`, [id, type])).rows;

	await t.test("a booking whose notification can't be saved is reported as failed, not as a phantom success", async () => {
		await db.query("CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture failure'; END $$");
		for (const table of ["notifications", "notification_outbox"]) await db.query(`CREATE TRIGGER refuse BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION refuse()`);
		const res = await book();
		for (const table of ["notifications", "notification_outbox"]) await db.query(`DROP TRIGGER refuse ON ${table}`);
		const stored = (await db.query("SELECT COUNT(*)::int AS n FROM bookings")).rows[0].n;
		assert.deepEqual({ status: res.status, stored }, { status: 500, stored: 0 });
		const retry = await book();
		assert.equal(retry.status, 201, JSON.stringify(retry.data));
		assert.equal((await messages(retry.data.booking.booking_id, "booking_created")).length, 2);
	});

	await t.test("wrong codes are counted across requests and lock the booking; a new code unlocks it", async () => {
		const { booking_id: id } = await insert({ status: "in_progress", starts: "-1 hour" });
		const finish = (otp) => call("provider", "PUT", `/api/bookings/${id}/status`, { status: "completed", otp_provided: otp });
		const statuses = [];
		for (const guess of ["3001", "3002", "3003", "3004", "3005", "2222"]) statuses.push((await finish(guess)).status);
		assert.deepEqual(statuses, [400, 400, 400, 400, 429, 429], "the right code must not work while locked");
		assert.equal((await row(id)).status, "in_progress");
		const view = await call("provider", "GET", `/api/bookings/${id}`);
		assert.ok(!("otp_failed_attempts" in view.data) && !("otp_locked_until" in view.data));
		const fresh = await call("customer", "POST", `/api/bookings/${id}/regenerate-otp`);
		assert.equal((await finish(fresh.data.completion_otp)).status, 200);
		assert.equal((await row(id)).status, "completed");
	});

	await t.test("the timeline records each change, and only for the people on the booking", async () => {
		const id = (await book()).data.booking.booking_id;
		await call("provider", "PUT", `/api/bookings/${id}/status`, { status: "confirmed" });
		await call("customer", "PUT", `/api/bookings/${id}/status`, { status: "cancelled" });
		const { data } = await call("customer", "GET", `/api/bookings/${id}/timeline`);
		assert.deepEqual(data.events.map((e) => [e.kind, e.to_value, e.actor]),
			[["created", "pending", "customer"], ["status", "confirmed", "provider"], ["status", "cancelled", "customer"]]);
		assert.equal((await call("provider", "GET", `/api/bookings/${id}/timeline`)).status, 200);
		assert.equal((await call("stranger", "GET", `/api/bookings/${id}/timeline`)).status, 404);
		assert.equal((await call(null, "GET", `/api/bookings/${id}/timeline`)).status, 401);
	});

	const { createBookingAutomation } = require("../services/bookingAutomation");
	const eventQueue = require("../utils/eventQueue");
	const automation = createBookingAutomation({ db, publish: (...args) => eventQueue.publish(...args) });

	await t.test("an unanswered request lapses once, frees the slot and offers a replacement", async () => {
		const stale = await insert({ status: "pending", starts: "5 days" });
		await db.query("UPDATE bookings SET created_at = NOW() - INTERVAL '25 hours' WHERE booking_id=$1", [stale.booking_id]);
		const soon = await insert({ status: "pending", starts: "5 minutes" });
		const waiting = await insert({ status: "pending", starts: "6 days" });
		// Two API instances sweeping together.
		const counts = await Promise.all([automation.lapseUnanswered(), automation.lapseUnanswered()]);
		assert.equal(counts[0] + counts[1], 2);
		assert.equal((await row(stale.booking_id)).status, "expired");
		assert.equal((await row(soon.booking_id)).status, "expired");
		assert.equal((await row(waiting.booking_id)).status, "pending");
		assert.equal((await messages(stale.booking_id, "booking_status")).length, 2);
		const { data } = await call("customer", "GET", "/api/bookings/recovery/replacements");
		const offer = data.items.find((item) => item.booking_id === stale.booking_id);
		assert.equal(offer.unanswered, true);
		const accept = await call("provider", "PUT", `/api/bookings/${stale.booking_id}/status`, { status: "confirmed" });
		assert.equal(accept.status, 409, "a late acceptance can't revive it");
	});

	await t.test("reminders go out once per booking, even with two instances running", async () => {
		const tomorrow = await insert({ starts: "20 hours" }), soon = await insert({ starts: "100 minutes" }), later = await insert({ starts: "3 days 2 hours" });
		const unpaid = await insert({ starts: "21 hours", status: "pending" });
		await Promise.all([automation.remind("day_before", 180, 1440), automation.remind("day_before", 180, 1440), automation.remind("soon", 0, 120), automation.remind("soon", 0, 120)]);
		await automation.run();
		assert.deepEqual((await messages(tomorrow.booking_id, "booking_reminder")).map((m) => m.title), ["Coming up", "Coming up"]);
		assert.deepEqual((await messages(soon.booking_id, "booking_reminder")).map((m) => m.title), ["Starting soon", "Starting soon"]);
		assert.equal((await messages(later.booking_id, "booking_reminder")).length, 0);
		assert.equal((await messages(unpaid.booking_id, "booking_reminder")).length, 0);
	});

	await t.test("escrow from a customer no-show reaches the provider after review, unless disputed", async () => {
		const ledger = require("../services/financialLedger");
		const make = async (paid, hours) => {
			const booking = await insert({ starts: `-${hours + 5} hours`, status: "no_show", method: "online", payment: "paid", action: "provider", paid });
			const client = await db.connect();
			try { await client.query("BEGIN"); await ledger.recordOnlineCapture(client, booking); await client.query("COMMIT"); } finally { client.release(); }
			await db.query("UPDATE bookings SET updated_at = NOW() - $2 * INTERVAL '1 hour' WHERE booking_id=$1", [booking.booking_id, hours]);
			return booking.booking_id;
		};
		const ready = await make("ready", 30), recent = await make("recent", 2), disputed = await make("disputed", 40);
		await db.query("INSERT INTO disputes(booking_id,raised_by,provider_id,reason,status) VALUES($1,$2,$3,'I was home','opened')", [disputed, customer, provider]);
		const balance = async (id) => Object.fromEntries((await db.query("SELECT account_bucket, SUM(amount_paise)::int AS n FROM provider_ledger_entries WHERE booking_id=$1 GROUP BY 1", [id])).rows.map((r) => [r.account_bucket, r.n]));
		assert.deepEqual(await balance(ready), { pending_escrow: 120000 }, "stuck in escrow before the sweep");
		const counts = await Promise.all([automation.releaseNoShows(), automation.releaseNoShows()]);
		assert.equal(counts[0] + counts[1], 1);
		assert.equal(await automation.releaseNoShows(), 0);
		assert.deepEqual(await balance(ready), { pending_escrow: 0, available_payable: 102000 });
		assert.deepEqual(await balance(recent), { pending_escrow: 120000 });
		assert.deepEqual(await balance(disputed), { pending_escrow: 120000 });
	});

	await t.test("dashboards count real work only", async () => {
		const other = crypto.randomUUID();
		await db.query("INSERT INTO users(id,name,email,password,role,custom_id) VALUES($1,'p2',$2,'unused','provider',$3)", [other, `${other}@example.com`, `SRV${other.replaceAll("-", "").slice(0, 20).toUpperCase()}`]);
		tokens.other = tokenFor(other, "provider");
		await insert({ provider: other, status: "booked", method: "online", payment: "paid", paid: "dash1", starts: "10 days" });
		const abandoned = await insert({ provider: other, status: "pending", method: "online", payment: "pending", starts: "11 days", paid: "dash2" });
		await db.query("UPDATE bookings SET razorpay_payment_id=NULL WHERE booking_id=$1", [abandoned.booking_id]);
		const { data } = await call("other", "GET", "/api/dashboard/provider");
		assert.equal(data.stats.active_jobs, 1, "a paid booking is active work; an abandoned checkout isn't");
		assert.equal(data.stats.pending_jobs, 0);
		const mine = await call("customer", "GET", "/api/bookings/my-bookings");
		assert.ok(mine.data.length > 0);
		assert.ok(mine.data.every((b) => ["pending", "booked", "confirmed", "in_progress"].includes(b.status) && !("request_hash" in b)), "finished bookings aren't upcoming");
	});

	await t.test("reviews can be filtered by rating", async () => {
		assert.equal((await call(null, "GET", "/api/reviews?rating=5")).status, 200);
	});

	await t.test("signing out ends the session everywhere", async () => {
		const session = tokenFor(customer, "customer");
		assert.equal((await call(session, "GET", "/api/bookings/my-bookings")).status, 200);
		assert.equal((await call(session, "POST", "/api/auth/logout")).status, 200);
		assert.equal((await call(session, "GET", "/api/bookings/my-bookings")).status, 401);
		assert.equal((await call("customer", "GET", "/api/bookings/my-bookings")).status, 200, "other sessions continue");
	});

	await t.test("a payment that isn't for one of our bookings is recorded and accepted", async () => {
		payments.set("pay_foreign", { id: "pay_foreign", order_id: "order_foreign", amount: 100, currency: "INR", status: "captured", captured: true });
		const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_foreign" } } } });
		const signature = crypto.createHmac("sha256", "fixture-webhook").update(body).digest("hex");
		const res = await call(null, "POST", "/api/bookings/webhook", body, { "x-razorpay-signature": signature, "x-razorpay-event-id": "evt_foreign" });
		assert.equal(res.status, 200, JSON.stringify(res.data));
		assert.equal((await db.query("SELECT outcome FROM payment_webhook_events WHERE event_key='rzp:evt_foreign'")).rows[0].outcome, "booking_not_found");
	});

	await t.test("pending migrations: an old database is detected, upgraded once, and edits are refused", async () => {
		const { pendingMigrations, applyPending, migrations } = require("../migrations/pending");
		assert.deepEqual(await pendingMigrations(db), []);
		await db.query("DROP TABLE booking_events CASCADE; DROP TABLE booking_reminders; ALTER TABLE bookings DROP COLUMN otp_locked_until; DROP TABLE provider_ledger_entries");
		assert.deepEqual(await pendingMigrations(db), ["20261211_provider_ledger", "20261230_booking_lifecycle"]);
		const runs = await Promise.all([applyPending(db, { log() {} }), applyPending(db, { log() {} })]);
		assert.deepEqual(runs.map((r) => r.length).sort(), [0, migrations.length]);
		assert.deepEqual(await pendingMigrations(db), []);
		await db.query("UPDATE schema_migrations SET checksum='edited' WHERE name=$1", [migrations[0].name]);
		await assert.rejects(applyPending(db, { log() {} }), /was edited after it was applied/);
		await db.query("UPDATE schema_migrations SET checksum=$2 WHERE name=$1", [migrations[0].name, migrations[0].checksum]);
	});

	await t.test("a database whose action_by is an older enum is detected and repaired", async () => {
		const { pendingMigrations, applyPending } = require("../migrations/pending");
		const booking = await insert({ status: "pending", starts: "5 days" });
		await db.query("UPDATE bookings SET created_at = NOW() - INTERVAL '25 hours' WHERE booking_id=$1", [booking.booking_id]);
		const cancelled = await insert({ status: "cancelled", starts: "6 days", action: "provider" });
		await db.query("CREATE TYPE actor_role AS ENUM ('customer', 'provider', 'admin')");
		await db.query("ALTER TABLE bookings ALTER COLUMN action_by TYPE actor_role USING NULLIF(action_by, 'system')::actor_role");
		await db.query("DELETE FROM schema_migrations WHERE name='20261231_booking_actor_text'");
		await assert.rejects(db.query("UPDATE bookings SET status='confirmed', action_by='provider' WHERE booking_id=$1", [booking.booking_id]), /invalid input value for enum/);
		assert.deepEqual(await pendingMigrations(db), ["20261231_booking_actor_text"]);
		assert.deepEqual(await applyPending(db, { log() {} }), ["20261231_booking_actor_text"]);
		assert.deepEqual(await pendingMigrations(db), []);
		assert.equal((await row(cancelled.booking_id)).action_by, "provider", "existing values are kept");
		assert.equal(await automation.lapseUnanswered(), 1);
		assert.equal((await row(booking.booking_id)).status, "expired");
	});
});
