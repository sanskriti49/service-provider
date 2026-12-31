// Real routes and a freshly migrated PostgreSQL. Only the captcha, Google and mail are replaced.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const path = require("node:path");
const { Client } = require("pg");

const serverUrl = process.env.BOOKING_TEST_DATABASE_URL;
if (process.env.REQUIRE_INTEGRATION_TESTS === "1" && !serverUrl) throw new Error("BOOKING_TEST_DATABASE_URL is required");

test("accounts, sessions and administrators", { skip: !serverUrl, timeout: 100000 }, async (t) => {
	const name = `taskgenie_accounts_${crypto.randomUUID().replaceAll("-", "")}`;
	const admin = new Client({ connectionString: serverUrl });
	await admin.connect();
	await admin.query(`CREATE DATABASE ${name}`);
	const url = new URL(serverUrl); url.pathname = `/${name}`;
	Object.assign(process.env, { NODE_ENV: "test", DATABASE_URL: url.href, DB_SSL_MODE: "disable", JWT_SECRET: "account-test-secret", CLIENT_URL: "http://client" });

	const mail = [];
	const stub = (file, exports) => { const id = require.resolve(file); require.cache[id] = { id, filename: id, loaded: true, exports }; };
	stub("../utils/sendEmail", async (message) => { mail.push(message); });
	stub("../middleware/verifyRecaptcha", (_req, _res, next) => next());
	require("google-auth-library").OAuth2Client.prototype.verifyIdToken = async ({ idToken }) => {
		if (idToken === "forged") throw new Error("bad signature");
		return { getPayload: () => JSON.parse(idToken) };
	};

	const db = require("../config/db"), cache = require("../utils/cache");
	let server, io;
	t.after(async () => {
		io?.close();
		if (server) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
		await db.end();
		await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
		await admin.end();
	});
	const log = console.log; console.log = () => {};
	await require("../migrations/create_tables").runMigration().finally(() => { console.log = log; });

	const express = require("express"), jwt = require("jsonwebtoken");
	const { io: connectSocket } = require(require.resolve("socket.io-client", { paths: [path.join(__dirname, "../../client")] }));
	const app = express();
	app.use(require("../middleware/requestLog"));
	app.use(express.json());
	for (const [at, file] of [["auth", "authRoutes"], ["users", "usersRoutes"], ["bookings", "bookingRoutes"], ["notifications", "notificationRoutes"], ["admin", "adminRoutes"], ["providers", "providerRoutes"]]) app.use(`/api/${at}`, require(`../routes/${file}`));
	app.use(require("../middleware/errorHandler"));
	server = http.createServer(app);
	io = require("../utils/socket").initSocket(server, { origin: false });
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const base = `http://127.0.0.1:${server.address().port}`;

	const call = async (method, route, body, token, headers = {}) => {
		const res = await fetch(base + route, { method, body: body ? JSON.stringify(body) : undefined, headers: { "Content-Type": "application/json", "x-test-bypass-ratelimit": "1", ...(token && { Authorization: `Bearer ${token}` }), ...headers } });
		return { status: res.status, data: await res.json(), headers: res.headers };
	};
	const PASSWORD = "correct horse battery";
	let people = 0;
	const join = async (fields = {}) => {
		const email = fields.email || `person${++people}@example.com`;
		const { status, data } = await call("POST", "/api/auth/register", { name: "Test Person", email, password: PASSWORD, role: "customer", phone: "+919876543210", ...fields });
		assert.equal(status, 201, JSON.stringify(data));
		return { ...data, id: data.user.id, email };
	};
	const login = (email, password = PASSWORD, headers) => call("POST", "/api/auth/login", { email, password }, null, headers);
	const google = (email, more = {}) => call("POST", "/api/auth/google", { googleToken: JSON.stringify({ email, name: "Google Person", email_verified: true, ...more }) });
	const works = async (token) => (await call("GET", "/api/auth/me", null, token)).status === 200;
	const until = async (check) => { for (let i = 0; i < 100; i++) { const value = await check(); if (value) return value; await new Promise((r) => setTimeout(r, 20)); } throw new Error("never happened"); };
	const resetLink = async (email) => {
		const before = mail.length;
		assert.equal((await call("POST", "/api/auth/forgot-password", { email })).status, 200);
		return /reset-password\/([\w-]+)/.exec((await until(() => mail[before])).message)[1];
	};
	const row = async (id) => (await db.query("SELECT * FROM users WHERE id=$1", [id])).rows[0];
	const legacy = (user, claims = {}) => jwt.sign({ id: user.id, role: user.role, ...claims }, process.env.JWT_SECRET, { expiresIn: "7d" });

	await t.test("signing out survives a restart that empties the cache", async () => {
		const { token } = await join();
		assert.ok(await works(token));
		assert.equal((await call("POST", "/api/auth/logout", {}, token)).status, 200);
		assert.equal(await works(token), false);
		cache.clear();
		assert.equal(await works(token), false);
	});

	await t.test("changing a password signs out other devices but not this one", async () => {
		const here = await join();
		const there = (await login(here.email)).data.token;
		const old = legacy(here.user, { iat: Math.floor(Date.now() / 1000) - 60 });
		assert.ok(await works(there) && await works(old));
		assert.equal((await call("POST", "/api/auth/update-password", { currentPassword: "wrong", newPassword: "another good one" }, here.token)).status, 401);
		assert.equal((await call("POST", "/api/auth/update-password", { currentPassword: PASSWORD, newPassword: "another good one" }, here.token)).status, 200);
		assert.deepEqual([await works(here.token), await works(there), await works(old)], [true, false, false]);
		assert.equal((await login(here.email)).status, 401);
		assert.equal((await login(here.email, "another good one")).status, 200);
		assert.equal((await db.query("SELECT 1 FROM notification_outbox WHERE payload->>'email'=$1 AND payload->>'subject' LIKE '%password was changed'", [here.email])).rowCount, 1);
	});

	await t.test("a person can see their devices and end one, but not someone else's", async () => {
		const me = await join(), other = await join();
		const phone = (await login(me.email, PASSWORD, { "User-Agent": "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36" })).data.token;
		const { sessions } = (await call("GET", "/api/auth/sessions", null, me.token)).data;
		assert.equal(sessions.length, 2);
		const remote = sessions.find((session) => !session.current);
		assert.equal(remote.device, "Chrome on Android");
		assert.equal((await call("DELETE", `/api/auth/sessions/${remote.id}`, null, other.token)).status, 404);
		assert.ok(await works(phone));
		assert.equal((await call("DELETE", `/api/auth/sessions/${remote.id}`, null, me.token)).status, 200);
		assert.deepEqual([await works(phone), await works(me.token)], [false, true]);
	});

	await t.test("ending a session closes its live chat connection", async () => {
		const me = await join();
		const socket = connectSocket(base, { auth: { token: me.token }, reconnection: false, forceNew: true });
		t.after(() => socket.disconnect());
		await new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("connect_error", reject); });
		const closed = new Promise((resolve) => socket.once("disconnect", resolve));
		await call("POST", "/api/auth/logout", {}, me.token);
		await closed;
	});

	await t.test("a borrowed session can't change the email or password through the profile", async () => {
		const me = await join();
		const profile = (body) => call("PUT", `/api/users/${me.id}`, body, me.token);
		assert.equal((await profile({ email: "thief@example.com" })).status, 400);
		assert.equal((await profile({ password: "thief password" })).status, 400);
		assert.equal((await profile({ name: "New Name", email: me.email })).status, 200, "the form may send the address it already had");
		assert.equal((await row(me.id)).email, me.email);
		const provider = await join({ role: "provider" });
		assert.equal((await call("PUT", `/api/providers/v1/${provider.id}`, { email: "thief@example.com" }, provider.token)).status, 400);
		assert.equal((await call("PUT", `/api/providers/v1/${provider.id}`, { password: "thief password" }, provider.token)).status, 400);
	});

	await t.test("a reset link works once, even when used eight times together", async () => {
		const me = await join();
		const link = await resetLink(me.email.toUpperCase());
		assert.equal(JSON.stringify((await db.query("SELECT payload FROM notification_outbox")).rows).includes(link), false, "a working link must not sit in the database");
		const tries = await Promise.all(Array.from({ length: 8 }, (_, i) => call("PUT", `/api/auth/reset-password/${link}`, { password: `new password ${i}` })));
		assert.equal(tries.filter(({ status }) => status === 200).length, 1);
		assert.equal((await login(me.email, `new password ${tries.findIndex(({ status }) => status === 200)}`)).status, 200);
		assert.equal(await works(me.token), false, "whoever was signed in before is out");
		assert.equal((await call("PUT", `/api/auth/reset-password/${link}`, { password: "one more time" })).status, 400);
	});

	await t.test("nothing reveals whether an address has an account", async () => {
		const { email } = await join();
		const [wrong, unknown] = [await login(email, "nope"), await login("nobody@example.com", "nope")];
		assert.deepEqual([wrong.status, wrong.data], [unknown.status, unknown.data]);
		const [known, missing] = [await call("POST", "/api/auth/forgot-password", { email }), await call("POST", "/api/auth/forgot-password", { email: "nobody@example.com" })];
		assert.deepEqual([known.status, known.data], [missing.status, missing.data]);
		await google("only-google@example.com");
		assert.deepEqual((await login("only-google@example.com", "google_auth_user")).data, wrong.data);
	});

	await t.test("registering someone else's address first gives no way in once they arrive", async () => {
		const squatter = await join({ email: "owner@example.com" });
		const owner = await google("owner@example.com");
		assert.equal(owner.status, 200);
		assert.equal((await login("owner@example.com")).status, 401);
		assert.deepEqual([await works(squatter.token), await works(owner.data.token)], [false, true]);
		// An owner who proved the address keeps both ways of signing in.
		const proved = await join();
		await call("PUT", `/api/auth/reset-password/${await resetLink(proved.email)}`, { password: PASSWORD });
		const device = (await login(proved.email)).data.token;
		assert.equal((await google(proved.email)).status, 200);
		assert.ok(await works(device));
		assert.equal((await login(proved.email)).status, 200);
	});

	await t.test("Google sign-in needs a real token and a confirmed address, and copes with a double tap", async () => {
		assert.equal((await google("unproved@example.com", { email_verified: false })).status, 403);
		assert.equal((await call("POST", "/api/auth/google", { googleToken: "forged" })).status, 401);
		const taps = await Promise.all([1, 2, 3].map(() => google("double@example.com")));
		assert.deepEqual(taps.map(({ status }) => status), [200, 200, 200]);
		assert.equal(new Set(taps.map(({ data }) => data.user.id)).size, 1);
		const roles = await Promise.all(["customer", "provider"].map((role) => call("POST", "/api/auth/set-role", { role }, taps[0].data.token)));
		assert.deepEqual(roles.map(({ status }) => status).sort(), [200, 403]);
	});

	await t.test("a burst of wrong codes gets five guesses, then the code is dead", async () => {
		const me = await join();
		const ask = async (newEmail) => { assert.equal((await call("POST", "/api/auth/request-email-change", { newEmail }, me.token)).status, 200); return /code is: (\d{6})/.exec(mail.at(-1).message)[1]; };
		const right = await ask("moved@example.com");
		const wrong = right === "111111" ? "222222" : "111111";
		const tries = await Promise.all(Array.from({ length: 20 }, () => call("POST", "/api/auth/verify-email-change", { otp: wrong }, me.token)));
		assert.deepEqual(tries.map(({ data }) => data.error).filter((error) => /Invalid|Too many/.test(error)).sort(), [
			"Invalid OTP. 1 attempts remaining.", "Invalid OTP. 2 attempts remaining.", "Invalid OTP. 3 attempts remaining.", "Invalid OTP. 4 attempts remaining.",
			"Too many failed attempts. This OTP has been invalidated for your security."]);
		assert.equal((await call("POST", "/api/auth/verify-email-change", { otp: right }, me.token)).status, 400);
		const again = await ask("Moved@Example.com");
		assert.equal((await call("POST", "/api/auth/verify-email-change", { otp: again }, me.token)).status, 200);
		assert.equal((await login("moved@example.com")).status, 200);
		assert.equal((await db.query("SELECT 1 FROM notification_outbox WHERE payload->>'email'=$1 AND payload->>'subject' LIKE '%email was changed'", [me.email])).rowCount, 1, "the old address hears about it");
	});

	await t.test("two people can't move to the same address", async () => {
		const pair = [await join(), await join()];
		const codes = [];
		for (const { token } of pair) { await call("POST", "/api/auth/request-email-change", { newEmail: "shared@example.com" }, token); codes.push(/code is: (\d{6})/.exec(mail.at(-1).message)[1]); }
		const results = await Promise.all(pair.map(({ token }, i) => call("POST", "/api/auth/verify-email-change", { otp: codes[i] }, token)));
		assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
	});

	await t.test("weak, missing and too-long passwords are refused with a reason", async () => {
		const attempt = (password) => call("POST", "/api/auth/register", { name: "Test Person", email: "weak@example.com", role: "customer", password });
		for (const password of ["1234567", undefined, "", { $ne: null }, "a".repeat(73), "😀".repeat(19)]) {
			const { status, data } = await attempt(password);
			assert.equal(status, 400);
			assert.doesNotMatch(data.error, /constraint|salt|relation/);
		}
		assert.equal((await call("POST", "/api/users", { name: "Robot One", email: "robot@example.com", phone: "+919876543210", password: PASSWORD, role: "customer" })).status, 401);
	});

	await t.test("the database decides who is an admin, and only our algorithm is accepted", async () => {
		const me = await join();
		assert.equal((await call("GET", "/api/admin/audit", null, legacy({ id: me.id, role: "admin" }))).status, 403);
		const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify({ id: me.id, exp: 9e9 })).toString("base64url")}.`;
		assert.equal(await works(none), false);
		assert.equal(await works(jwt.sign({ id: me.id }, process.env.JWT_SECRET, { algorithm: "HS512" })), false);
		const other = await join();
		const { sid } = jwt.decode(me.token);
		assert.equal(await works(legacy({ id: other.id }, { sid })), false, "a session belongs to one person");
	});

	await t.test("a database failure is not mistaken for a bad session", async () => {
		const { token } = await join();
		cache.clear();
		const real = db.query;
		db.query = async () => { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); };
		try { assert.equal((await call("GET", "/api/auth/me", null, token)).status, 503); }
		finally { db.query = real; }
		assert.ok(await works(token));
	});

	await t.test("bad input gets a clear answer and an id to quote", async () => {
		const { token } = await join();
		for (const query of ["page=-1", "limit=1000000", "min_price=abc", "search=%25", "page=1e9"]) {
			const { status, data } = await call("GET", `/api/bookings/user/history?${query}`, null, token);
			assert.equal(status, 200, query);
			assert.ok(data.meta.items_per_page <= 100);
		}
		assert.equal((await call("GET", "/api/bookings/not-an-id", null, token)).status, 404);
		const bad = await call("PATCH", "/api/notifications/not-an-id/read", {}, token, { "X-Request-Id": "trace-me-1234" });
		assert.equal(bad.status, 400);
		assert.equal(bad.data.request_id, "trace-me-1234");
		assert.equal(bad.headers.get("x-request-id"), "trace-me-1234");
		assert.doesNotMatch(bad.data.error, /uuid|syntax/);
		assert.notEqual((await call("GET", "/api/auth/me", null, token, { "X-Request-Id": "bad id\t{}" })).headers.get("x-request-id"), "bad id\t{}");
	});

	await t.test("deleting an account waits for open bookings, then removes the person and keeps the records", async () => {
		const me = await join(), provider = await join({ role: "provider" });
		const service = crypto.randomUUID(), booking = crypto.randomUUID();
		await db.query("INSERT INTO services(id,name,description,price,slug) VALUES($1,'Cleaning','Test',500,'cleaning-delete')", [service]);
		await db.query("INSERT INTO providers(user_id,status,kyc_doc_number) VALUES($1,'approved','1234')", [provider.id]);
		await db.query("INSERT INTO provider_services(provider_id,service_id,price) VALUES($1,$2,500)", [provider.id, service]);
		await db.query("INSERT INTO availability_slots(provider_id,date,start_time,end_time) VALUES($1,'2040-01-01','10:00','11:00')", [provider.id]);
		await db.query("INSERT INTO bookings(booking_id,user_id,provider_id,service_id,date,start_time,end_time,status,price,address,latitude,longitude) VALUES($1,$2,$3,$4,'2040-01-01','10:00','11:00','confirmed',500,'12 Home Street',12,77)", [booking, me.id, provider.id, service]);
		const remove = (who) => call("DELETE", `/api/users/${who.id}`, null, who.token);
		assert.equal((await remove(me)).status, 409);
		assert.match((await remove(provider)).data.error, /1 open booking /);
		assert.equal((await call("DELETE", `/api/providers/v1/${provider.id}`, null, provider.token)).status, 409);
		await db.query("UPDATE bookings SET status='completed' WHERE booking_id=$1", [booking]);
		await db.query("INSERT INTO provider_ledger_entries(provider_id,booking_id,idempotency_key,entry_type,account_bucket,amount_paise,payment_method,source_event_type,source_event_id) VALUES($1,$2,'k','booking_earning','available_payable',5000,'online','t','t')", [provider.id, booking]);
		assert.match((await remove(provider)).data.error, /balance/);
		assert.equal((await remove(me)).status, 200);
		assert.equal(await works(me.token), false);
		assert.equal((await login(me.email)).status, 401);
		const left = await row(me.id);
		assert.deepEqual([left.name, left.phone, left.lat, left.location], ["Deleted user", null, null, null]);
		assert.equal(JSON.stringify(left).includes(me.email), false);
		const kept = (await db.query("SELECT price,address,latitude FROM bookings WHERE booking_id=$1", [booking])).rows[0];
		assert.deepEqual([Number(kept.price), kept.address, kept.latitude], [500, null, null]);
		assert.notEqual((await join({ email: me.email })).id, me.id, "the address is free again");
	});

	await t.test("administrators' actions are recorded first, and the record can't be edited", async () => {
		const me = await join();
		await db.query("UPDATE users SET role='admin',custom_id=$2 WHERE id=$1", [me.id, `ADM${crypto.randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`]);
		await db.query("UPDATE user_sessions SET two_factor_at=NOW() WHERE user_id=$1", [me.id]);
		cache.clear();
		const settings = (percentage) => call("PUT", "/api/admin/settings", { commission_rate: { percentage, min_fee: 50 } }, me.token, { "X-Request-Id": "admin-change-1" });
		assert.equal((await settings(12)).status, 200);
		assert.equal((await settings(500)).status, 400);
		const entries = await until(async () => { const { data } = await call("GET", "/api/admin/audit?limit=1", null, me.token); return data.entries[0].status_code && data; });
		assert.equal(entries.entries[0].status_code, 400, "refused attempts are kept too");
		const older = (await call("GET", `/api/admin/audit?limit=1&before=${entries.next_cursor}`, null, me.token)).data;
		assert.deepEqual([older.entries[0].actor_id, older.entries[0].path, older.entries[0].payload.commission_rate.percentage, older.entries[0].status_code, older.entries[0].request_id, older.next_cursor],
			[me.id, "/api/admin/settings", 12, 200, "admin-change-1", null]);
		await assert.rejects(db.query("DELETE FROM admin_audit_log"), /append-only/);
		await assert.rejects(db.query("UPDATE admin_audit_log SET status_code=200"), /append-only/);
		// Also outside /api/admin, and never with a secret in it.
		assert.equal((await call("POST", "/api/users", { name: "Made By Admin", email: "made@example.com", phone: "+919876543210", password: PASSWORD, role: "customer" }, me.token)).status, 201);
		const made = (await db.query("SELECT payload FROM admin_audit_log ORDER BY id DESC LIMIT 1")).rows[0].payload;
		assert.deepEqual([made.email, made.password], ["made@example.com", "[hidden]"]);
		// No record, no change.
		await db.query("ALTER TABLE admin_audit_log RENAME TO hidden_log");
		try { assert.equal((await settings(1)).status, 500); } finally { await db.query("ALTER TABLE hidden_log RENAME TO admin_audit_log"); }
		assert.equal((await db.query("SELECT value->>'percentage' AS p FROM platform_settings WHERE key='commission_rate'")).rows[0].p, "12");
	});

	await t.test("administrators need a second step, and each code works once", async () => {
		const { TOTP, Secret } = require("otpauth");
		const me = await join();
		await db.query("UPDATE users SET role='admin',custom_id=$2 WHERE id=$1", [me.id, `ADM${crypto.randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`]);
		cache.clear();
		await db.query("UPDATE users SET email_verified_at=NOW() WHERE id=$1", [me.id]); // so Google leaves the password alone
		const audit = (token) => call("GET", "/api/admin/audit", null, token);
		const post = (route, body, token) => call("POST", `/api/auth/${route}`, body, token);
		const blocked = await audit(me.token);
		assert.deepEqual([blocked.status, blocked.data.code], [403, "TWO_FACTOR_REQUIRED"]);
		assert.equal((await call("GET", "/api/users", null, me.token)).status, 403, "on ordinary routes too");
		assert.equal((await audit(legacy(me.user))).status, 403);
		await assert.rejects(new Promise((resolve, reject) => { const s = connectSocket(base, { auth: { token: me.token }, reconnection: false, forceNew: true }); s.once("connect", () => { s.disconnect(); resolve(); }); s.once("connect_error", reject); }));

		assert.equal((await post("two-factor/setup", { password: "wrong" }, me.token)).status, 400);
		assert.equal((await post("two-factor/setup", { password: PASSWORD }, (await join()).token)).status, 403, "administrators only");
		const { secret, qr } = (await post("two-factor/setup", { password: PASSWORD }, me.token)).data;
		assert.match(qr, /^data:image\/png/);
		const stored = async () => (await db.query("SELECT * FROM user_two_factor WHERE user_id=$1", [me.id])).rows[0];
		assert.equal(JSON.stringify(await stored()).includes(secret), false, "the secret is encrypted");
		const app = new TOTP({ secret: Secret.fromBase32(secret) });
		const codeNow = (steps = 0) => app.generate({ timestamp: Date.now() + steps * 30000 });
		const wrong = () => { const near = [-2, -1, 0, 1, 2].map(codeNow); return ["000000", "111111", "222222", "333333", "444444", "555555"].find((c) => !near.includes(c)); };

		const other = (await login(me.email)).data.token;
		assert.ok(other, "not on until a code proves the app works");
		assert.equal((await post("two-factor/confirm", { code: wrong() }, me.token)).status, 400);
		const used = codeNow();
		const { recovery_codes: codes } = (await post("two-factor/confirm", { code: used }, me.token)).data;
		assert.equal(new Set(codes).size, 10);
		assert.equal((await audit(me.token)).status, 200, "this session passed");
		assert.equal(await works(other), false, "older sessions end");

		// Password and Google both stop at the second step.
		const first = await login(me.email);
		assert.deepEqual([first.data.two_factor_required, first.data.token], [true, undefined]);
		assert.equal((await google(me.email)).data.token, undefined);
		const { challenge } = first.data;
		assert.equal(await works(challenge), false, "a challenge is not a session");
		const finish = (code, ticket = challenge) => post("login/two-factor", { challenge: ticket, code });
		assert.match((await finish(used)).data.error, /code didn't work/, "a code already used to set up is spent");

		// Five phones, one code: only one gets in.
		const next = codeNow(1);
		const together = await Promise.all(Array.from({ length: 5 }, () => finish(next)));
		assert.deepEqual(together.map(({ status }) => status).filter((s) => s === 200), [200]);
		assert.equal((await audit(together.find(({ status }) => status === 200).data.token)).status, 200);

		// A recovery code works once, however it is typed.
		await db.query("UPDATE user_two_factor SET attempts=0 WHERE user_id=$1", [me.id]);
		assert.equal((await finish(codes[0].toLowerCase().replaceAll("-", " "))).status, 200);
		assert.equal((await finish(codes[0])).status, 401);
		assert.equal((await call("GET", "/api/auth/two-factor", null, me.token)).data.recovery_codes_left, 9);

		// Changing phones needs the current one, not only the password.
		assert.equal((await post("two-factor/setup", { password: PASSWORD }, me.token)).status, 400);
		assert.equal((await post("two-factor/setup", { password: PASSWORD, code: codes[1] }, me.token)).status, 200);
		assert.equal(await post("two-factor/confirm", { code: wrong() }, me.token).then(({ status }) => status), 400);
		assert.equal((await finish(codes[2])).status, 200, "the old set-up works until the new one is confirmed");

		// A burst of guesses gets five tries in all, and then even a right code has to wait.
		const guesses = await Promise.all(Array.from({ length: 20 }, () => finish(wrong())));
		assert.deepEqual([401, 429].map((status) => guesses.filter((guess) => guess.status === status).length), [5, 15]);
		assert.equal((await finish(codes[3])).status, 429);
		await db.query("UPDATE user_two_factor SET attempts_since=NOW()-INTERVAL '16 minutes' WHERE user_id=$1", [me.id]);
		assert.equal((await finish(codes[3])).status, 200);

		// Nothing secret in the audit log, and a changed password ends a half-finished sign-in.
		const logged = JSON.stringify((await db.query("SELECT payload FROM admin_audit_log WHERE actor_id=$1", [me.id])).rows);
		for (const value of [PASSWORD, used, codes[1]]) assert.equal(logged.includes(value), false);
		await db.query("UPDATE users SET tokens_valid_after=NOW()+INTERVAL '1 second' WHERE id=$1", [me.id]);
		assert.equal((await finish(codes[4])).status, 401);
		const { sub } = jwt.decode(challenge);
		assert.equal((await finish(codes[4], jwt.sign({ id: sub }, process.env.JWT_SECRET))).status, 401, "a session token is not a challenge");
	});

	await t.test("a provider can't give themselves a rating", async () => {
		const provider = await join({ role: "provider" });
		await db.query("INSERT INTO services(id,name,description,price,slug) VALUES($1,'Plumbing','Test',500,'plumbing-rating') ON CONFLICT DO NOTHING", [crypto.randomUUID()]);
		await db.query("INSERT INTO providers(user_id,status) VALUES($1,'approved') ON CONFLICT (user_id) DO NOTHING", [provider.id]);
		for (const body of [{ rating: 5 }, { bio: "Best in town", rating: 5 }]) await call("PUT", `/api/providers/v1/${provider.id}`, body, provider.token);
		assert.equal((await db.query("SELECT COALESCE(rating,0)::float AS rating FROM providers WHERE user_id=$1", [provider.id])).rows[0].rating, 0);
	});
});
