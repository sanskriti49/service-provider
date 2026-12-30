const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const jwt = require("jsonwebtoken");
process.env.JWT_SECRET ||= "test-only-secret-test-only-secret-1234";
const { bulkhead } = require("../middleware/bulkhead");
const { singleFlight } = require("../utils/singleFlight");
const { isTemporaryDbError } = require("../utils/dbErrors");
const { acquireLock, releaseLock } = require("../utils/distributedLock");
const { globalLimiter, authLimiter } = require("../middleware/rateLimiter");
const errorHandler = require("../middleware/errorHandler");
const { EventQueue } = require("../utils/eventQueue");
const { metricsMiddleware, httpRequestsTotal } = require("../utils/metrics");
const cache = require("../utils/cache");

function response() {
	const res = new EventEmitter();
	return Object.assign(res, { statusCode: 200, headers: {}, headersSent: false,
		set(k, v) { this.headers[k] = v; return this; }, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; },
		status(code) { this.statusCode = code; return this; }, send(body) { this.body = body; return this; }, json(body) { this.body = body; return this; } });
}
const pass = (middleware, req) => new Promise((resolve) => {
	const res = response();
	const done = res.send.bind(res), json = res.json.bind(res);
	res.send = (body) => { done(body); resolve(res); return res; };
	res.json = (body) => { json(body); resolve(res); return res; };
	middleware(req, res, () => resolve(res));
});
const visitor = (ip, extra = {}) => ({ ip, method: "GET", originalUrl: "/api/x", headers: {}, body: {}, ...extra });

test("one busy area queues, then refuses, without exceeding its share", async () => {
	const guard = bulkhead({ max: 2, maxWaiting: 1, waitMs: 40 });
	const started = [], responses = [];
	const send = () => { const res = response(); responses.push(res); guard({ method: "GET" }, res, () => started.push(res)); return res; };
	const [first, , third, fourth] = [send(), send(), send(), send()];
	assert.equal(started.length, 2);
	assert.equal(fourth.statusCode, 503, "queue full");
	assert.equal(fourth.headers["Retry-After"], "5");
	first.emit("close");
	assert.ok(started.includes(third), "the next in line takes the free place");
	const fifth = send();
	await new Promise((resolve) => setTimeout(resolve, 80));
	assert.equal(fifth.statusCode, 503, "nobody waits forever");
	third.emit("close");
	assert.equal(started.length, 3, "a request that gave up is not started later");
	let ran = false;
	guard({ method: "POST" }, response(), () => { ran = true; });
	assert.ok(ran, "changes are never held back");
});

test("requests for the same thing at the same moment share one piece of work", async () => {
	let runs = 0;
	const work = async () => { runs++; await new Promise((resolve) => setTimeout(resolve, 10)); return runs; };
	assert.deepEqual(await Promise.all([1, 2, 3].map(() => singleFlight("k", work))), [1, 1, 1]);
	assert.equal(await singleFlight("k", work), 2, "finished work is not reused");
	await assert.rejects(singleFlight("bad", async () => { throw new Error("x"); }));
	assert.equal(await singleFlight("bad", async () => "ok"), "ok", "a failure is not remembered");
});

test("a queued lock is granted once the holder is done, and a stuck one gives up", async () => {
	const held = await acquireLock("scaling:queue", 5000);
	setTimeout(() => releaseLock(held.key, held.token), 60);
	const next = await acquireLock("scaling:queue", 5000, { waitMs: 2000 });
	assert.equal(next.acquired, true);
	const began = Date.now();
	assert.equal((await acquireLock("scaling:queue", 5000, { waitMs: 120 })).acquired, false);
	assert.ok(Date.now() - began >= 110);
	await releaseLock(next.key, next.token);
});

test("people sharing one address have separate allowances; made-up tokens don't", async () => {
	const token = (id) => ({ authorization: `Bearer ${jwt.sign({ id }, process.env.JWT_SECRET)}` });
	const left = async (headers) => Number((await pass(globalLimiter, visitor("198.51.100.7", { headers }))).headers["RateLimit-Remaining"]);
	const asha = await left(token("asha"));
	assert.equal(await left(token("asha")), asha - 1);
	assert.equal(await left(token("ravi")), asha, "a neighbour is not charged");
	const guest = await left({});
	assert.equal(await left({ authorization: "Bearer made.up.token" }), guest - 1, "a fake token counts as the address");
});

test("the payment webhook is never rate limited", async () => {
	const res = await pass(globalLimiter, visitor("198.51.100.8", { method: "POST", originalUrl: "/api/bookings/webhook" }));
	assert.equal(res.headers["RateLimit-Remaining"], undefined);
	const other = await pass(globalLimiter, visitor("198.51.100.8", { method: "POST", originalUrl: "/api/bookings/webhook-x" }));
	assert.notEqual(other.headers["RateLimit-Remaining"], undefined);
});

test("guessing one password locks that account only, for that address", async () => {
	const attempt = async (email) => {
		for (const limiter of authLimiter) {
			const res = await pass(limiter, visitor("198.51.100.9", { method: "POST", body: { email } }));
			if (res.statusCode === 429) return 429;
		}
		return 200;
	};
	for (let i = 0; i < 15; i++) assert.equal(await attempt("Target@example.com"), 200);
	assert.equal(await attempt(" target@EXAMPLE.com"), 429, "spelling the address differently doesn't help");
	assert.equal(await attempt("neighbour@example.com"), 200);
	let refused = 0;
	for (let i = 0; i < 100; i++) if (await attempt(`person${i}@example.com`) === 429) refused++;
	assert.ok(refused > 0, "one address cannot walk through every account");
});

test("a busy database is reported as busy, and driver details stay out of live responses", (t) => {
	for (const error of [{ code: "57014" }, { code: "55P03" }, { code: "ECONNREFUSED" }, new Error("timeout exceeded when trying to connect")]) assert.ok(isTemporaryDbError(error));
	assert.equal(isTemporaryDbError({ code: "23505" }), false);
	assert.equal(isTemporaryDbError({ status: 409, code: "57014" }), false);
	t.mock.method(console, "warn", () => {});
	t.mock.method(console, "error", () => {});
	const busy = response();
	errorHandler({ code: "57014", message: "canceling statement" }, { path: "/x" }, busy);
	assert.equal(busy.statusCode, 503);
	const environment = process.env.NODE_ENV;
	process.env.NODE_ENV = "production";
	try {
		const res = response();
		errorHandler(new Error('relation "secret_table" does not exist'), { path: "/x" }, res);
		assert.equal(res.statusCode, 500);
		assert.doesNotMatch(res.body.error, /secret_table/);
	} finally { process.env.NODE_ENV = environment; }
});

test("a backlog of messages is sent in one go, but not hammered while Redis refuses", async () => {
	let waiting = 450, claims = 0, refuse = false;
	const queue = new EventQueue();
	queue._store = {
		claim: async (limit) => { claims++; const n = Math.min(limit, waiting); if (!refuse) waiting -= n; return Array.from({ length: n }, (_, i) => ({ id: `${claims}-${i}`, generation: 0, event_type: "SEND_EMAIL", max_attempts: 3, attempts: 0 })); },
		dispatched: async () => {}, dispatchFailed: async () => {},
	};
	queue.redis = { isRedisReady: () => true };
	queue.bullQueue = { getJob: async () => null, add: async () => { if (refuse) throw new Error("down"); } };
	await queue.flush();
	assert.equal(waiting, 0);
	Object.assign(queue, { closing: false });
	waiting = 450; claims = 0; refuse = true;
	await queue.flush();
	assert.equal(claims, 1);
});

test("made-up addresses share one metrics label", async () => {
	httpRequestsTotal.reset();
	for (const path of ["/a.php", "/b.php"]) {
		const res = response();
		metricsMiddleware({ method: "GET", path, baseUrl: "" }, res, () => {});
		res.emit("finish");
	}
	const { values } = await httpRequestsTotal.get();
	assert.deepEqual(values.map((v) => [v.labels.route, v.value]), [["unmatched", 2]]);
});

test("a full cache makes room without forgetting who signed out", () => {
	cache.clear();
	cache.set("token_revoked:abc", true, 600000);
	for (let i = 0; i < 3500; i++) cache.set(`page_${i}`, i, 60000);
	assert.equal(cache.get("token_revoked:abc"), true);
	assert.equal(cache.get("page_3499"), 3499);
	assert.ok(cache.cache.size <= 3000);
	cache.clear();
});
