// Real routes and JWTs against a PostgreSQL database shaped like an older installation.
// Documents are synthetic and go to a temporary directory.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { Client } = require("pg");

const serverUrl = process.env.BOOKING_TEST_DATABASE_URL;
if (process.env.REQUIRE_INTEGRATION_TESTS === "1" && !serverUrl) throw new Error("BOOKING_TEST_DATABASE_URL is required");

test("KYC from sign-up to review", { skip: !serverUrl, timeout: 100000 }, async (t) => {
	const name = `taskgenie_kyc_${crypto.randomUUID().replaceAll("-", "")}`;
	const admin = new Client({ connectionString: serverUrl });
	await admin.connect();
	await admin.query(`CREATE DATABASE ${name}`);
	const url = new URL(serverUrl); url.pathname = `/${name}`;
	const files = await fs.mkdtemp(path.join(os.tmpdir(), "taskgenie-kyc-review-"));
	Object.assign(process.env, { DATABASE_URL: url.href, DB_SSL_MODE: "disable", JWT_SECRET: "kyc-test-secret", NODE_ENV: "test", KYC_STORAGE_DRIVER: "local", KYC_PRIVATE_DIRECTORY: files });
	const db = require("../config/db");
	let server;
	t.after(async () => {
		if (server) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
		await db.end();
		await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
		await admin.end();
		await fs.rm(files, { recursive: true, force: true });
	});
	const log = console.log; console.log = () => {};
	await require("../migrations/create_tables").runMigration().finally(() => { console.log = log; });

	const express = require("express"), jwt = require("jsonwebtoken");
	const app = express();
	app.use(express.json());
	app.use("/api/providers", require("../routes/providerRoutes"));
	app.use("/api/admin", require("../routes/adminRoutes"));
	app.use("/api/auth", require("../routes/authRoutes"));
	app.use(require("../middleware/errorHandler"));
	server = http.createServer(app);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

	const people = {};
	const person = async (key, role) => {
		const id = crypto.randomUUID(), prefix = { provider: "SRV", admin: "ADM" }[role];
		await db.query("INSERT INTO users(id,name,email,password,role,custom_id) VALUES($1,$2,$3,'unused',$4,$5)", [id, key, `${id}@example.com`, role, prefix + id.replaceAll("-", "").slice(0, 20).toUpperCase()]);
		// Sign-up creates this bare row and relies on the column defaults.
		if (role === "provider") await db.query("INSERT INTO providers(user_id, rating, availability) VALUES($1, NULL, '[]')", [id]);
		const { rows: [session] } = await db.query("INSERT INTO user_sessions(user_id,device,expires_at,two_factor_at) VALUES($1,'t',NOW()+INTERVAL '1 hour',NOW()) RETURNING id", [id]);
		return (people[key] = { id, email: `${id}@example.com`, token: jwt.sign({ id, role, sid: session.id }, process.env.JWT_SECRET, { expiresIn: "1h" }) });
	};
	const call = async (who, method, route, body) => {
		const form = body instanceof FormData;
		const res = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method, body: form ? body : body && JSON.stringify(body),
			headers: { ...(!form && { "Content-Type": "application/json" }), Authorization: `Bearer ${people[who].token}` } });
		return { status: res.status, data: await res.json().catch(() => null) };
	};
	const upload = async (who) => {
		const form = new FormData();
		form.append("document", new Blob([Buffer.from("%PDF-1.4\nsynthetic")], { type: "application/pdf" }), "id.pdf");
		const { status, data } = await call(who, "POST", "/api/providers/upload-kyc", form);
		assert.equal(status, 200);
		return data.url;
	};
	const submit = async (who) => call(who, "PUT", `/api/providers/v1/${people[who].id}/kyc`, { kyc_doc_type: "pan", kyc_doc_number: "ABCDE1234F", kyc_doc_front: await upload(who), kyc_declaration: true });
	const review = (who, kyc_status, kyc_version, rejection_reason, revoke) => call("boss", "PUT", `/api/admin/providers/${people[who].id}/kyc`, { kyc_status, kyc_version, rejection_reason, revoke });
	const row = async (who) => (await db.query("SELECT * FROM providers WHERE user_id=$1", [people[who].id])).rows[0];
	const history = async (who) => (await db.query("SELECT submission_version, decision FROM kyc_review_events WHERE provider_id=$1 ORDER BY submission_version", [people[who].id])).rows.map((r) => [r.submission_version, r.decision]);
	await person("boss", "admin");
	await db.query("INSERT INTO services(name,description,price,slug) VALUES('Plumbing','Test',400,'kyc-plumbing')");

	await t.test("an older database is detected and repaired, and stops verifying people on sign-up", async () => {
		const { pendingMigrations, applyPending } = require("../migrations/pending");
		await db.query(`DROP TABLE kyc_review_events;
			ALTER TABLE providers DROP COLUMN kyc_version, DROP COLUMN kyc_reviewed_by, DROP COLUMN kyc_reviewed_at, DROP COLUMN kyc_rejection_reason;
			ALTER TABLE providers ALTER COLUMN is_verified SET DEFAULT true, ALTER COLUMN kyc_status SET DEFAULT 'approved', ALTER COLUMN verification_badge SET DEFAULT 'pro', ALTER COLUMN verified_at SET DEFAULT now()`);
		await person("seeded", "provider");
		assert.equal((await row("seeded")).is_verified, true, "the old defaults verify everyone");
		assert.deepEqual(await pendingMigrations(db), ["20261113_kyc_review", "20261231_kyc_defaults"]);
		await applyPending(db, { log() {} });
		assert.deepEqual(await pendingMigrations(db), []);
		assert.equal((await row("seeded")).is_verified, true, "existing rows are left alone");
		await person("asha", "provider");
		const fresh = await row("asha");
		assert.deepEqual([fresh.is_verified, fresh.verification_badge, fresh.verified_at], [false, null, null]);
	});

	await t.test("having sent nothing isn't shown as under review", async () => {
		assert.equal((await call("asha", "GET", `/api/providers/v1/${people.asha.id}/kyc`)).data.kyc.kyc_status, "not_submitted");
		assert.equal((await call("asha", "GET", "/api/auth/me")).data.user.kyc_status, "not_submitted");
		const listed = (await call("boss", "GET", "/api/admin/providers?limit=50")).data.data.find((p) => p.user_id === people.asha.id);
		assert.equal(listed.kyc_status, "not_submitted");
		assert.equal((await review("asha", "verified", 0)).status, 409);
	});

	await t.test("reject, resubmit, verify, then take the mark away, with every decision kept", async () => {
		assert.equal((await submit("asha")).status, 200);
		assert.equal((await call("asha", "GET", "/api/auth/me")).data.user.kyc_status, "pending");
		assert.equal((await review("asha", "rejected", 1)).status, 400, "a reason is required");
		assert.equal((await review("asha", "rejected", 1, "Too blurry")).status, 200);
		assert.equal((await call("asha", "GET", "/api/auth/me")).data.user.rejection_reason, "Too blurry");
		assert.equal((await submit("asha")).status, 200);
		assert.equal((await review("asha", "verified", 1)).status, 409, "a decision on the old document is refused");
		assert.equal((await review("asha", "verified", 2)).data.is_verified, true);
		assert.equal((await review("asha", "rejected", 2, "Stale page")).status, 409, "a plain rejection can't undo an approval");
		const revoked = await review("asha", "rejected", 2, "Document expired", true);
		assert.equal(revoked.status, 200, JSON.stringify(revoked.data));
		assert.equal(revoked.data.kyc_version, 3);
		assert.equal((await row("asha")).is_verified, false);
		assert.equal((await submit("asha")).status, 200);
		assert.equal((await review("asha", "verified", 4)).status, 200);
		assert.deepEqual(await history("asha"), [[1, "rejected"], [2, "verified"], [3, "rejected"], [4, "verified"]]);
	});

	await t.test("two admins deciding at once record one decision", async () => {
		await person("ravi", "provider");
		await submit("ravi");
		const results = await Promise.all([review("ravi", "verified", 1), review("ravi", "rejected", 1, "Not readable")]);
		assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
		assert.equal((await history("ravi")).length, 1);
	});

	await t.test("lost files block approval but not rejection, so the provider can try again", async () => {
		await person("meera", "provider");
		await submit("meera");
		await fs.rm(path.join(files, "kyc", people.meera.id), { recursive: true });
		assert.equal((await review("meera", "verified", 1)).status, 409);
		assert.equal((await review("meera", "rejected", 1, "Please send it again")).status, 200);
		assert.equal((await submit("meera")).status, 200);
		assert.equal((await review("meera", "verified", 2)).status, 200);
	});

	await t.test("suspending hides the mark and reinstating restores it, only if it was earned", async () => {
		const status = (who, value) => call("boss", "PUT", `/api/admin/providers/${people[who].id}/status`, { status: value, rejection_reason: "Test" });
		await status("asha", "suspended");
		assert.equal((await row("asha")).is_verified, false);
		await status("asha", "approved");
		assert.equal((await row("asha")).is_verified, true);
		await person("nobody", "provider");
		await status("nobody", "approved");
		assert.equal((await row("nobody")).is_verified, false);
	});

	await t.test("someone who signed up or sent an ID first can still apply, once", async () => {
		const apply = async (who) => call(who, "POST", "/api/providers/v1", { name: who, email: people[who].email, service: "kyc-plumbing", price: 400, lat: 12, lng: 77, kyc_doc_type: "certificate", kyc_doc_number: "TEST1234", kyc_doc_front: await upload(who), kyc_declaration: true });
		await person("kiran", "provider");
		await submit("kiran");
		const first = await apply("kiran");
		assert.equal(first.status, 201, JSON.stringify(first.data));
		assert.equal((await row("kiran")).kyc_version, 2);
		assert.equal((await review("kiran", "verified", 1)).status, 409);
		assert.equal((await apply("kiran")).status, 409);
		await person("zoya", "provider");
		assert.deepEqual((await Promise.all([apply("zoya"), apply("zoya")])).map((r) => r.status).sort(), [201, 409]);
	});
});
