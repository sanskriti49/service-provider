// What the admin pages rely on, through the real routes and a real PostgreSQL database.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const { Client } = require("pg");

const serverUrl = process.env.BOOKING_TEST_DATABASE_URL;
if (process.env.REQUIRE_INTEGRATION_TESTS === "1" && !serverUrl) throw new Error("BOOKING_TEST_DATABASE_URL is required");

test("admin dashboard", { skip: !serverUrl, timeout: 100000 }, async (t) => {
	const name = `taskgenie_admin_${crypto.randomUUID().replaceAll("-", "")}`;
	const admin = new Client({ connectionString: serverUrl });
	await admin.connect();
	await admin.query(`CREATE DATABASE ${name}`);
	const url = new URL(serverUrl); url.pathname = `/${name}`;
	Object.assign(process.env, { DATABASE_URL: url.href, DB_SSL_MODE: "disable", JWT_SECRET: "admin-test-secret", NODE_ENV: "test" });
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
	app.use(express.json());
	app.use("/api/admin", require("../routes/adminRoutes"));
	app.use(require("../middleware/errorHandler"));
	server = http.createServer(app);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

	const person = async (label, role, providerStatus) => {
		const id = crypto.randomUUID(), prefix = { provider: "SRV", admin: "ADM", customer: "CUS" }[role];
		await db.query("INSERT INTO users(id,name,email,password,role,custom_id) VALUES($1,$2,$3,'unused',$4,$5)", [id, label, `${id}@example.com`, role, prefix + id.replaceAll("-", "").slice(0, 20).toUpperCase()]);
		if (providerStatus) await db.query("INSERT INTO providers(user_id, rating, availability, status) VALUES($1, NULL, '[]', $2)", [id, providerStatus]);
		return id;
	};
	const boss = await person("Boss", "admin"), customer = await person("Customer", "customer");
	const { rows: [session] } = await db.query("INSERT INTO user_sessions(user_id,device,expires_at,two_factor_at) VALUES($1,'t',NOW()+INTERVAL '1 hour',NOW()) RETURNING id", [boss]);
	const token = jwt.sign({ id: boss, role: "admin", sid: session.id }, process.env.JWT_SECRET, { expiresIn: "1h" });
	const call = async (method, route, body) => {
		const res = await fetch(`http://127.0.0.1:${server.address().port}/api/admin${route}`, { method, body: body && JSON.stringify(body), headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` } });
		return { status: res.status, data: await res.json().catch(() => null) };
	};
	const provider = (id) => db.query("SELECT status, rejection_reason, is_verified FROM providers WHERE user_id=$1", [id]).then(({ rows }) => rows[0]);
	const names = async (query) => (await call("GET", `/providers?${query}`)).data.data.map((p) => p.name).sort();

	const waiting = await person("Waiting", "provider", "pending"), working = await person("Working", "provider", "approved");
	const neverApplied = await person("Never applied", "provider");
	const gone = await person("Gone", "provider", "pending");
	await db.query("UPDATE users SET deleted_at=NOW() WHERE id=$1", [gone]);

	await t.test("someone who never applied isn't shown as approved, and deleted accounts aren't shown", async () => {
		assert.deepEqual(await names("status=all"), ["Never applied", "Waiting", "Working"]);
		assert.deepEqual(await names("status=approved"), ["Working"]);
		assert.deepEqual(await names("status=not_applied"), ["Never applied"]);
		const { status, data } = await call("PUT", `/providers/${neverApplied}/status`, { status: "approved" });
		assert.equal(status, 409, JSON.stringify(data));
		assert.equal((await call("PUT", `/providers/${gone}/status`, { status: "approved" })).status, 404);
	});

	await t.test("only documents waiting for a check are listed as IDs to check", async () => {
		assert.deepEqual(await names("status=id_check"), []);
		await db.query("UPDATE providers SET kyc_status='pending', kyc_doc_front='x' WHERE user_id=$1", [working]);
		assert.deepEqual(await names("status=id_check"), ["Working"]);
		assert.equal((await call("GET", "/overview")).data.overview.pending_id_checks, 1);
		await db.query("UPDATE providers SET kyc_status='verified', is_verified=TRUE WHERE user_id=$1", [working]);
	});

	await t.test("suspending needs a reason, and the counts follow at once", async () => {
		assert.equal((await call("GET", "/overview")).data.overview.pending_approvals, 1);
		assert.equal((await call("PUT", `/providers/${waiting}/status`, { status: "rejected", rejection_reason: "  " })).status, 400);
		assert.equal((await provider(waiting)).status, "pending");
		assert.equal((await call("PUT", `/providers/${waiting}/status`, { status: "rejected", rejection_reason: "No experience given" })).status, 200);
		assert.deepEqual(await provider(waiting), { status: "rejected", rejection_reason: "No experience given", is_verified: false });
		assert.equal((await call("GET", "/overview")).data.overview.pending_approvals, 0);
		await call("PUT", `/providers/${waiting}/status`, { status: "approved" });
		assert.equal((await provider(waiting)).rejection_reason, null, "an old reason doesn't outlive the decision");
	});

	const { rows: [service] } = await db.query("INSERT INTO services(name,description,price,slug) VALUES('Plumbing','Test',400,'admin-plumbing') RETURNING id");
	const booking = async (status, hour, price = 1000) => (await db.query(
		"INSERT INTO bookings(provider_id,user_id,service_id,date,start_time,end_time,status,price) VALUES($1,$2,$3,CURRENT_DATE,make_time($4,0,0),make_time($4+1,0,0),$5,$6) RETURNING booking_id", [working, customer, service.id, hour, status, price])).rows[0].booking_id;

	await t.test("the overview counts every booking once and reports the fees really kept", async () => {
		const statuses = ["completed", "completed", "confirmed", "in_progress", "pending", "cancelled", "expired", "no_show"], ids = [];
		for (const [i, status] of statuses.entries()) ids.push(await booking(status, 8 + i));
		for (const [type, paise] of [["booking_earning", 100000], ["platform_commission", -12000]]) {
			await db.query("INSERT INTO provider_ledger_entries(provider_id,booking_id,idempotency_key,entry_type,account_bucket,amount_paise,payment_method,source_event_type,source_event_id) VALUES($1,$2,$3,$4,'available_payable',$5,'online','t','t')", [working, ids[0], type, type, paise]);
		}
		await call("PUT", "/settings", { commission_rate: { percentage: 0, min_fee: 0 } });
		const { data } = await call("GET", "/overview");
		assert.deepEqual(data.status_distribution, { completed: 2, pending: 1, active: 2, cancelled: 1, no_show: 1, expired: 1 });
		assert.equal(data.overview.commission_percentage, 0, "a 0% fee isn't shown as 15%");
		assert.equal(data.overview.platform_commission, 120, "changing today's fee doesn't rewrite what was earned");
		assert.deepEqual([data.overview.older_completed_jobs, data.overview.older_completed_value], [1, 1000]);
	});

	await t.test("a fee that makes no sense changes nothing", async () => {
		const fee = async () => (await call("GET", "/settings")).data.settings.commission_rate;
		const before = await fee();
		for (const [percentage, min_fee] of [[101, 0], [-1, 0], ["", 0], [10, -5], [10, null], ["10abc", 5]]) assert.equal((await call("PUT", "/settings", { commission_rate: { percentage, min_fee } })).status, 400, `${percentage}/${min_fee}`);
		assert.equal((await call("PUT", "/settings", { commission_rate: { percentage: 12, min_fee: 5 }, cancellation_fee: { customer_fee: "x", provider_penalty: 1 } })).status, 400);
		assert.deepEqual(await fee(), before);
		assert.equal((await call("PUT", "/settings", { commission_rate: { percentage: 12.5, min_fee: 40 } })).status, 200);
		assert.deepEqual(await fee(), { percentage: 12.5, min_fee: 40 });
	});

	await t.test("open disputes include the ones a bank is deciding", async () => {
		const id = await booking("completed", 18);
		for (const status of ["opened", "reviewing", "rejected"]) await db.query("INSERT INTO disputes(booking_id,raised_by,provider_id,reason,status) VALUES($1,$2,$3,'Test',$4)", [id, customer, working, status]);
		const { data } = await call("GET", "/disputes?status=active");
		assert.deepEqual(data.data.map((d) => d.status).sort(), ["opened", "reviewing"]);
	});

	await t.test("a ticket can be answered, resolved and opened again", async () => {
		await call("GET", "/support/tickets");
		const { rows: [ticket] } = await db.query("INSERT INTO support_tickets(ticket_number,user_id,name,email,category,subject,message) VALUES('TK1',$1,'Customer','c@example.com','other','Help','Please') RETURNING id", [customer]);
		const url = `/support/tickets/${ticket.id}`;
		assert.equal((await call("POST", `${url}/replies`, { message: "On it", status: "in_progress" })).data.ticket.status, "in_progress");
		const resolved = await call("PUT", `${url}/resolve`, { status: "resolved", resolution_notes: "Fixed" });
		assert.equal(resolved.status, 200, JSON.stringify(resolved.data));
		assert.deepEqual([resolved.data.ticket.status, resolved.data.ticket.resolved_by], ["resolved", boss]);
		const reopened = await call("PUT", `${url}/resolve`, { status: "open" });
		assert.deepEqual([reopened.status, reopened.data.ticket.resolved_by, reopened.data.ticket.resolved_at], [200, null, null]);
	});

	await t.test("suspending from a chat report hides the ID verified mark too", async () => {
		await call("GET", "/moderation/reports");
		const id = await booking("completed", 20);
		const report = async () => (await db.query("INSERT INTO chat_reports(booking_id,reporter_id,reported_user_id,reason) VALUES($1,$2,$3,'other') RETURNING id", [id, customer, working])).rows[0].id;
		assert.equal((await provider(working)).is_verified, true);
		assert.equal((await call("POST", `/moderation/reports/${await report()}/action`, { action: "suspend", notes: "Asked for cash" })).status, 200);
		assert.deepEqual(await provider(working), { status: "suspended", rejection_reason: "Asked for cash", is_verified: false });
		const closed = await call("PUT", `/moderation/reports/${await report()}/resolve`, { status: "dismissed" });
		assert.equal(closed.status, 200, JSON.stringify(closed.data));
	});
});
