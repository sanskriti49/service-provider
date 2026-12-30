const { test } = require("node:test");
const assert = require("node:assert/strict");
const { rateLimit } = require("express-rate-limit");
const { ResilientRateStore } = require("../middleware/resilientRateStore");

function fixture(overrides) {
	let clock = 1000;
	const store = new ResilientRateStore({ getClient: () => ({ call: () => new Promise(() => {}) }), isReady: () => true, timeoutMs: 20, now: () => clock, ...overrides });
	store.init({ windowMs: 60000 });
	return { store, advance: (ms) => { clock += ms; } };
}

test("a Redis that never answers can't hold a request open, and isn't asked again straight away", async (t) => {
	t.mock.method(console, "warn", () => {});
	let calls = 0;
	const { store, advance } = fixture({ getClient: () => ({ call: () => { calls++; return new Promise(() => {}); } }) });
	t.after(() => store.shutdown());
	const began = Date.now();
	assert.equal((await store.increment("a")).totalHits, 1);
	assert.ok(Date.now() - began < 500);
	const afterFirst = calls;
	assert.equal((await store.increment("a")).totalHits, 2, "the limit still counts locally");
	assert.equal(calls, afterFirst);
	advance(5001);
	await store.increment("a");
	assert.ok(calls > afterFirst, "Redis is tried again after the pause");
});

test("counts in Redis once it recovers, even if it was down at startup", async (t) => {
	let ready = false, hits = 0;
	const { store } = fixture({ isReady: () => ready, getClient: () => ({ call: async (command) => (command === "SCRIPT" ? "sha" : [++hits, 60000]) }) });
	t.after(() => store.shutdown());
	await store.increment("a");
	assert.equal(hits, 0);
	ready = true;
	assert.equal((await store.increment("a")).totalHits, 1);
	assert.equal(hits, 1);
});

test("the limiter still blocks excess requests while Redis is down", async (t) => {
	const { store } = fixture({ isReady: () => false });
	t.after(() => store.shutdown());
	const limiter = rateLimit({ windowMs: 60000, limit: 2, store, validate: false, keyGenerator: () => "one" });
	const statuses = [];
	for (let i = 0; i < 3; i++) {
		await new Promise((resolve) => {
			const res = { statusCode: 200, headersSent: false, setHeader() {}, getHeader() {}, on() {}, status(code) { this.statusCode = code; return this; }, send() { statuses.push(this.statusCode); resolve(); } };
			limiter({ headers: {}, ip: "1.1.1.1", app: { get() {} } }, res, () => { statuses.push(200); resolve(); });
		});
	}
	assert.deepEqual(statuses, [200, 200, 429]);
});
