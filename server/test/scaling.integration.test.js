// Many people at once, through the real routes and a freshly migrated PostgreSQL.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const { Client } = require("pg");

const serverUrl = process.env.BOOKING_TEST_DATABASE_URL;
if (process.env.REQUIRE_INTEGRATION_TESTS === "1" && !serverUrl) throw new Error("BOOKING_TEST_DATABASE_URL is required");

test("behaviour with many people at once", { skip: !serverUrl, timeout: 100000 }, async (t) => {
	const name = `taskgenie_scaling_${crypto.randomUUID().replaceAll("-", "")}`;
	const admin = new Client({ connectionString: serverUrl });
	await admin.connect();
	await admin.query(`CREATE DATABASE ${name}`);
	const url = new URL(serverUrl); url.pathname = `/${name}`;
	// Fewer connections than requests: anything that needs a second one while holding the first would hang.
	Object.assign(process.env, { DATABASE_URL: url.href, DB_SSL_MODE: "disable", JWT_SECRET: "scaling-test-secret", DB_POOL_MAX: "4", DB_LOCK_TIMEOUT_MS: "700", DB_QUERY_TIMEOUT_MS: "900" });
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
	const { bulkhead } = require("../middleware/bulkhead");
	const app = express();
	app.use(express.json());
	app.use("/api/reviews", bulkhead({ max: 1 }), require("../routes/reviewRoutes"));
	app.use("/api/bookings", require("../routes/bookingRoutes"));
	app.use("/api/providers", require("../routes/providerRoutes"));
	app.use("/api/users", require("../routes/usersRoutes"));
	app.use(require("../middleware/errorHandler"));
	server = http.createServer(app);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

	const person = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000001`;
	const code = (role, n) => `${role === "provider" ? "SRV" : "CUS"}${String(n).padStart(20, "0")}`;
	const service = crypto.randomUUID();
	await db.query("INSERT INTO services(id,name,description,price,slug) VALUES($1,'House Cleaning','Test',500,'house-cleaning')", [service]);
	// 1-30 customers, 101-160 providers a few hundred metres apart
	for (const [from, to, role] of [[1, 30, "customer"], [101, 160, "provider"]]) for (let n = from; n <= to; n++) {
		await db.query("INSERT INTO users(id,name,email,phone,password,role,custom_id,lat,lng) VALUES($1,$2,$3,'+919876543210','x',$4,$5,$6,77)", [person(n), `Person ${n}`, `p${n}@example.com`, role, code(role, n), 12 + (n - 101) * 0.003 * (role === "provider")]);
		if (role === "customer") continue;
		await db.query("INSERT INTO providers(user_id,status,rating) VALUES($1,'approved',$2)", [person(n), 3 + (n % 20) / 10]);
		await db.query("INSERT INTO provider_services(provider_id,service_id,price) VALUES($1,$2,$3)", [person(n), service, 300 + (n % 7) * 50]);
		await db.query("INSERT INTO provider_master_availability(provider_id,day_of_week,start_time,end_time) SELECT $1,d,'08:00','20:00' FROM generate_series(0,6) d", [person(n)]);
	}
	const token = (n, role = "customer") => jwt.sign({ id: person(n), role }, process.env.JWT_SECRET, { expiresIn: "1h" });
	const call = async (path, { as, role, body, headers = {} } = {}) => {
		const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: body ? "POST" : "GET", body: body && JSON.stringify(body),
			headers: { "Content-Type": "application/json", ...(as && { Authorization: `Bearer ${token(as, role)}` }), ...headers } });
		return { status: res.status, headers: res.headers, data: await res.json() };
	};
	const book = (as, provider, date, time, headers) => call("/api/bookings", { as, headers, body: { provider_id: person(provider), service_id: service, date, start_time: time, address: "Test service address", payment_method: "cod", latitude: 12, longitude: 77 } });
	const tally = (results) => results.reduce((all, { status }) => ({ ...all, [status]: (all[status] || 0) + 1 }), {});

	await t.test("30 people want one slot: one gets it, everyone gets an answer", async () => {
		const results = await Promise.all(Array.from({ length: 30 }, (_, i) => book(i + 1, 101, "2040-03-05", "10:00")));
		assert.deepEqual(tally(results), { 201: 1, 409: 29 });
		assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM bookings WHERE provider_id=$1", [person(101)])).rows[0].n, 1);
	});

	await t.test("two people booking different times with one provider both succeed", async () => {
		assert.deepEqual(tally(await Promise.all([book(1, 102, "2040-03-05", "09:00"), book(2, 102, "2040-03-05", "16:00")])), { 201: 2 });
	});

	await t.test("an impatient tapper gets one booking back every time", async () => {
		const results = await Promise.all(Array.from({ length: 8 }, () => book(3, 103, "2040-03-05", "10:00", { "Idempotency-Key": "tap-tap" })));
		assert.ok(results.every(({ status }) => status === 200 || status === 201), JSON.stringify(tally(results)));
		assert.equal(new Set(results.map(({ data }) => data.booking.booking_id)).size, 1);
	});

	await t.test("search pages cover every provider exactly once, in order, without contact details", async () => {
		const base = "/api/providers/v1?service=house-cleaning&lat=12&lng=77&radius=50&limit=25&sort_by=distance";
		const pages = [];
		for (const page of [1, 2, 3]) pages.push(await call(`${base}&page=${page}`));
		assert.deepEqual(pages.map(({ data }) => data.length), [25, 25, 10]);
		assert.deepEqual(pages.map(({ headers }) => headers.get("x-has-more")), ["true", "true", "false"]);
		assert.equal(pages[0].headers.get("x-total-count"), "60");
		const all = pages.flatMap(({ data }) => data);
		assert.equal(new Set(all.map((p) => p.user_id)).size, 60);
		assert.deepEqual(all.map((p) => p.distance_km), all.map((p) => p.distance_km).toSorted((a, b) => a - b));
		assert.ok(all.every((p) => p.name && p.service === "House Cleaning" && !("phone" in p) && !("email" in p) && !("offer_id" in p)));
	});

	await t.test("nearby searchers share a lookup but each get their own circle", async () => {
		// 0.003 degrees is 333.6 m, so a 1 km circle holds three providers either side.
		const near = async (lat) => (await call(`/api/providers/v1?service=house-cleaning&lat=${lat}&lng=77&radius=1&sort_by=distance`)).data.map((p) => Number(p.user_id.slice(0, 8)));
		const [first, second] = await Promise.all([near(12.0301), near(12.0601)]);
		assert.equal(first[0], 111);
		assert.equal(second[0], 121);
		assert.ok(first.length >= 5 && first.length <= 7 && second.length >= 5 && second.length <= 7);
	});

	await t.test("a day filter skips fully booked providers and agrees with the booking page", async () => {
		await db.query("INSERT INTO provider_date_exceptions(provider_id,date,is_available) SELECT user_id,'2040-03-06',false FROM providers WHERE user_id<>ALL($1::uuid[])", [[person(140), person(155)]]);
		const search = "/api/providers/v1?service=house-cleaning&lat=12&lng=77&radius=50&limit=10&sort_by=distance";
		const free = await call(`${search}&date=2040-03-06`);
		assert.deepEqual(free.data.map((p) => p.user_id), [person(140), person(155)]);
		assert.equal(free.headers.get("x-has-more"), "false");
		const timed = await call(`${search}&date=2040-03-06&start_time=10:00`);
		assert.deepEqual(timed.data.map((p) => p.user_id), [person(140), person(155)]);
		assert.equal((await book(4, 140, "2040-03-06", "10:00")).status, 201);
		assert.equal((await book(5, 141, "2040-03-06", "10:00")).status, 409);
		const after = await call(`${search}&date=2040-03-06&start_time=10:00`);
		assert.deepEqual(after.data.map((p) => p.user_id), [person(155)]);
	});

	await t.test("a stuck reviews table is reported as busy while others carry on", async () => {
		const blocker = new Client({ connectionString: url.href });
		await blocker.connect();
		await blocker.query("BEGIN"); await blocker.query("LOCK TABLE reviews IN ACCESS EXCLUSIVE MODE");
		const warn = console.warn, error = console.error; console.warn = console.error = () => {};
		try {
			const stuck = Array.from({ length: 6 }, () => call("/api/reviews"));
			await new Promise((resolve) => setTimeout(resolve, 100));
			assert.deepEqual(tally(await Promise.all(Array.from({ length: 6 }, (_, i) => call("/api/bookings/user/upcoming", { as: i + 1 })))), { 200: 6 });
			const results = await Promise.all(stuck);
			assert.ok(results.every(({ status, headers }) => status === 503 && headers.get("retry-after") === "5"), JSON.stringify(tally(results)));
		} finally { await blocker.query("ROLLBACK"); await blocker.end(); console.warn = warn; console.error = error; }
		assert.equal((await call("/api/reviews")).status, 200, "back to normal as soon as it clears");
	});

	await t.test("contact details are only for the person themselves and admins", async () => {
		const path = `/api/users/${code("provider", 101)}`;
		assert.equal((await call(path)).status, 401);
		const seen = async (as, role) => { const { data } = await call(path, { as, role }); return ["email", "phone"].filter((field) => data[field]); };
		assert.deepEqual(await seen(1), []);
		assert.deepEqual(await seen(101, "provider"), ["email", "phone"]);
		await db.query("UPDATE users SET role='admin',custom_id=$2 WHERE id=$1", [person(30), `ADM${"0".repeat(20)}`]);
		require("../utils/cache").clear(); // person 30 may already be remembered as a customer
		assert.deepEqual(await seen(30, "admin"), [], "an administrator who skipped the second step is refused");
		const { rows: [passed] } = await db.query("INSERT INTO user_sessions(user_id,device,expires_at,two_factor_at) VALUES($1,'t',NOW()+INTERVAL '1 hour',NOW()) RETURNING id", [person(30)]);
		const admin = jwt.sign({ id: person(30), sid: passed.id }, process.env.JWT_SECRET, { expiresIn: "1h" });
		const { data } = await call(path, { headers: { Authorization: `Bearer ${admin}` } });
		assert.ok(data.email && data.phone);
		assert.deepEqual(await seen(2, "admin"), [], "saying admin in a token is not enough");
	});

	await t.test("old delivered messages are cleared; failed and recent ones stay", async () => {
		const { NotificationOutbox } = require("../utils/notificationOutbox");
		await db.query("DELETE FROM notification_outbox");
		for (const [status, age] of [["completed", 20], ["completed", 2], ["failed", 90]]) await db.query("INSERT INTO notification_outbox(id,event_type,payload,status,completed_at,created_at) VALUES($1,'SEND_EMAIL','{}',$2,CASE WHEN $2='completed' THEN NOW()-$3*INTERVAL '1 day' END,NOW()-$3*INTERVAL '1 day')", [crypto.randomUUID(), status, age]);
		assert.equal(await new NotificationOutbox(db).purge(), 1);
		assert.deepEqual((await db.query("SELECT status FROM notification_outbox ORDER BY status")).rows.map((r) => r.status), ["completed", "failed"]);
	});
});
