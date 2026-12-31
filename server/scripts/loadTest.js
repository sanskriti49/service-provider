// How much traffic one API instance handles, on a throwaway database on this computer:
//   LOAD_TEST_DATABASE_URL=postgresql://postgres:PASSWORD@localhost:5432/postgres node server/scripts/loadTest.js
// Add LOAD_TEST_REDIS_URL to include Redis. It creates its own database and removes it, and it
// refuses any other computer: a load test against the live site is an outage you cause yourself.
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { Client } = require("pg");
const autocannon = require("autocannon");
const dotenv = require("dotenv");
const jwt = require("jsonwebtoken");

const SECONDS = Number(process.env.LOAD_TEST_SECONDS) || 6;
const CUSTOMERS = 5000, PROVIDERS = 2000;
const server = path.join(__dirname, "..");
const local = (value) => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname);

const person = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000001`;
const provider = (n) => person(100000 + n);
const pick = (count) => 1 + Math.floor(Math.random() * count);

async function seed(db) {
	const service = crypto.randomUUID();
	await db.query("INSERT INTO services(id,name,description,price,slug) VALUES($1,'House Cleaning','Load test',500,'house-cleaning')", [service]);
	await db.query(`INSERT INTO users(id,name,email,phone,password,role,custom_id,lat,lng)
		SELECT (LPAD(n::text,8,'0')||'-0000-4000-8000-000000000001')::uuid, 'Customer '||n, 'c'||n||'@example.com', '+919876543210', 'x', 'customer', 'CUS'||LPAD(n::text,20,'0'), 12.9, 77.6
		FROM generate_series(1,$1::int) n`, [CUSTOMERS]);
	// Spread over about 40 km, like a city.
	await db.query(`INSERT INTO users(id,name,email,phone,password,role,custom_id,lat,lng)
		SELECT (LPAD(n::text,8,'0')||'-0000-4000-8000-000000000001')::uuid, 'Provider '||n, 'p'||n||'@example.com', '+919876543210', 'x', 'provider', 'SRV'||LPAD(n::text,20,'0'), 12.8+random()*0.4, 77.4+random()*0.4
		FROM generate_series(100001,100000+$1::int) n`, [PROVIDERS]);
	await db.query("INSERT INTO providers(user_id,status,rating) SELECT id,'approved',3+random()*2 FROM users WHERE role='provider'");
	await db.query("INSERT INTO provider_services(provider_id,service_id,price) SELECT id,$1,300+(random()*400)::int FROM users WHERE role='provider'", [service]);
	await db.query("INSERT INTO provider_master_availability(provider_id,day_of_week,start_time,end_time) SELECT id,d,'08:00','20:00' FROM users, generate_series(0,6) d WHERE role='provider'");
	const { rows } = await db.query("INSERT INTO user_sessions(user_id,device,expires_at) SELECT id,'Load test',NOW()+INTERVAL '1 hour' FROM users WHERE role='customer' RETURNING id,user_id");
	await db.query("ANALYZE");
	return { service, sessions: rows };
}

const freePort = () => new Promise((resolve) => {
	const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

async function startApi(databaseUrl, secret) {
	const port = await freePort();
	// Blank every setting in .env first, so this can't reach your real Redis, email or Razorpay.
	const file = path.join(server, ".env");
	const names = Object.keys({ ...dotenv.parse(fs.readFileSync(path.join(server, ".env.example"))), ...(fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {}) });
	const env = {
		...process.env, ...Object.fromEntries(names.map((name) => [name, ""])),
		NODE_ENV: "production", PORT: String(port), DATABASE_URL: databaseUrl, DB_SSL_MODE: "disable", JWT_SECRET: secret, LOG_LEVEL: "error",
		REDIS_URL: process.env.LOAD_TEST_REDIS_URL || "", REDIS_HOST: "", BOOKING_AUTOMATION_ENABLED: "false", PAYMENT_RECONCILIATION_ENABLED: "false",
		// All of this comes from one address, which the limiter would rightly stop.
		RATE_LIMIT_ADDRESS: "100000000", RATE_LIMIT_USER: "100000000",
	};
	let log = "";
	const child = spawn(process.execPath, ["index.js"], { cwd: server, env, stdio: ["ignore", "pipe", "pipe"] });
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { log = (log + chunk).slice(-4000); });
	const url = `http://127.0.0.1:${port}`;
	for (let i = 0; i < 150; i++) {
		if (child.exitCode !== null) break;
		if ((await fetch(`${url}/health/ready`).catch(() => null))?.ok) return { child, url, log: () => log };
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
	child.kill();
	throw new Error(`The API didn't start:\n${log}`);
}

function run(url, connections, next, seconds = SECONDS) {
	return new Promise((resolve, reject) => autocannon({
		url, connections, duration: seconds, timeout: 15, excludeErrorStats: true, // times are for real answers only
		requests: [{ setupRequest: (request) => ({ ...request, ...next() }) }],
	}, (error, result) => (error ? reject(error) : resolve(result))));
}

async function main() {
	const base = process.env.LOAD_TEST_DATABASE_URL;
	if (!base) throw new Error("Set LOAD_TEST_DATABASE_URL to a PostgreSQL server on this computer.");
	if (![base, process.env.LOAD_TEST_REDIS_URL].filter(Boolean).every(local)) throw new Error("Only a database and Redis on this computer are allowed.");
	const name = `taskgenie_load_${crypto.randomBytes(6).toString("hex")}`;
	const target = new URL(base); target.pathname = `/${name}`;
	const admin = new Client({ connectionString: base });
	await admin.connect();
	await admin.query(`CREATE DATABASE ${name}`);
	let db, api;
	try {
		Object.assign(process.env, { DATABASE_URL: target.href, DB_SSL_MODE: "disable" });
		db = require("../config/db");
		const { log } = console; console.log = () => {};
		await require("../migrations/create_tables").runMigration().finally(() => { console.log = log; });
		const secret = crypto.randomBytes(32).toString("hex");
		const { service, sessions } = await seed(db);
		const tokens = sessions.map(({ id, user_id }) => jwt.sign({ id: user_id, sid: id }, secret, { expiresIn: "1h" }));
		api = await startApi(target.href, secret);
		const signedIn = () => ({ Authorization: `Bearer ${tokens[pick(CUSTOMERS) - 1]}` });

		const search = () => ({ method: "GET", path: `/api/providers/v1?service=house-cleaning&lat=${(12.8 + Math.random() * 0.4).toFixed(4)}&lng=${(77.4 + Math.random() * 0.4).toFixed(4)}&radius=10&limit=20&sort_by=distance` });
		const profile = () => ({ method: "GET", path: `/api/providers/v1/SRV${String(100000 + pick(PROVIDERS)).padStart(20, "0")}` });
		const mine = () => ({ method: "GET", path: "/api/bookings/user/upcoming", headers: signedIn() });
		// Every booking is a different provider, day and hour, so this measures writing, not losing races.
		let made = 0;
		const book = () => {
			const n = made++, day = new Date(Date.UTC(2040, 0, 2 + Math.floor(n / PROVIDERS / 3)));
			return { method: "POST", path: "/api/bookings", headers: { ...signedIn(), "Content-Type": "application/json" }, body: JSON.stringify({
				provider_id: provider(1 + (n % PROVIDERS)), service_id: service, date: day.toISOString().slice(0, 10), start_time: ["09:00", "13:00", "17:00"][Math.floor(n / PROVIDERS) % 3],
				address: "Load test address", payment_method: "cod", latitude: 12.9, longitude: 77.6 }) };
		};
		// Roughly what people do: look a lot, book a little.
		const visit = () => { const roll = Math.random(); return roll < 0.45 ? search() : roll < 0.75 ? profile() : roll < 0.95 ? mine() : book(); };

		await run(api.url, 20, visit, 3); // let the code and caches warm up
		console.log(`One API instance, ${os.cpus().length} CPU cores (${os.cpus()[0].model.trim()}), Redis ${process.env.LOAD_TEST_REDIS_URL ? "on" : "off"}. ${PROVIDERS} providers, ${CUSTOMERS} customers, ${SECONDS} seconds each.\n`);
		console.log("| Test | At once | Requests/s | Middle | 99th percentile | Refused | Failed |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
		for (const [label, connections, next] of [
			["Search nearby", 50, search], ["Open a provider", 50, profile], ["My bookings (signed in)", 50, mine], ["Make a booking", 50, book],
			["Mixed visit", 25, visit], ["Mixed visit", 100, visit], ["Mixed visit", 400, visit],
		]) {
			const result = await run(api.url, connections, next);
			const busy = result.statusCodeStats?.["503"]?.count || 0; // turned away on purpose, with Retry-After
			const failed = result.non2xx - busy + result.errors;
			console.log(`| ${label} | ${connections} | ${Math.round(result["2xx"] / result.duration)} | ${result.latency.p50} ms | ${result.latency.p99} ms | ${busy} | ${failed} |`);
			if (failed) { process.exitCode = 1; console.error("  Answers:", JSON.stringify(result.statusCodeStats), "connection errors:", result.errors); }
		}
		const { rows: [{ clashes }] } = await db.query(`SELECT COUNT(*)::int AS clashes FROM bookings a JOIN bookings b ON a.provider_id=b.provider_id AND a.date=b.date AND a.booking_id<b.booking_id
			AND a.status NOT LIKE '%cancel%' AND b.status NOT LIKE '%cancel%' AND a.start_time<b.end_time AND b.start_time<a.end_time`);
		console.log(`\nDouble bookings afterwards: ${clashes}`);
		if (clashes) process.exitCode = 1;
	} catch (error) {
		if (api) console.error(api.log());
		throw error;
	} finally {
		if (api) { const gone = new Promise((resolve) => api.child.once("exit", resolve)); api.child.kill("SIGKILL"); await gone; }
		await db?.end();
		await new Promise((resolve) => setTimeout(resolve, 200)); // the last connections are still closing
		await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
		await admin.end();
	}
}

main().catch((error) => { console.error("Load test stopped:", error.message); process.exitCode = 1; });
