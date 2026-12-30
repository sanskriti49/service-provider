const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { assertTransition, BookingError } = require("../utils/bookingLifecycle");
const { createReconciliationRunner } = require("../utils/reconciliationLifecycle");
const { createPaymentService } = require("../services/paymentService");

function loadWithStubs(relPath, stubs) {
	const filename = path.resolve(__dirname, relPath);
	const instance = new Module(filename, module);
	instance.filename = filename;
	instance.paths = Module._nodeModulePaths(path.dirname(filename));
	const orig = instance.require.bind(instance);
	instance.require = (id) => (Object.hasOwn(stubs, id) ? stubs[id] : orig(id));
	instance._compile(fs.readFileSync(filename, "utf8"), filename);
	return instance.exports;
}

test("bookingLifecycle: system role handles unpaid hold expiry/recovery while guarding terminal states", () => {
	const unpaidExpired = {
		booking_id: "b1",
		user_id: "u1",
		provider_id: "p1",
		status: "expired",
		payment_method: "online",
		payment_status: "pending",
		razorpay_payment_id: null,
	};
	assert.doesNotThrow(() => assertTransition(unpaidExpired, { role: "system" }, "pending"));
	assert.doesNotThrow(() => assertTransition(unpaidExpired, { role: "system" }, "cancelled"));

	const paidExpired = { ...unpaidExpired, payment_status: "paid", razorpay_payment_id: "pay_123" };
	assert.throws(() => assertTransition(paidExpired, { role: "system" }, "pending"), (err) => err instanceof BookingError && err.status === 409);

	for (const terminalStatus of ["completed", "cancelled", "no_show"]) {
		assert.throws(
			() => assertTransition({ ...unpaidExpired, status: terminalStatus }, { role: "system" }, "pending"),
			(err) => err instanceof BookingError && err.status === 409,
		);
	}
});

test("eventQueue SEND_NOTIFICATION passes outboxId and suppresses duplicate socket emission on retry", async () => {
	const inserted = new Map();
	const emitted = [];
	const mockDb = {
		async query(sql, params = []) {
			if (sql.includes("INSERT INTO notifications") && sql.includes("ON CONFLICT (outbox_id)")) {
				const outboxId = params[5];
				if (inserted.has(outboxId)) return { rows: [], rowCount: 0 };
				const row = { id: "notif-1", user_id: params[0], title: params[1], message: params[2], type: params[3], data: JSON.parse(params[4]), is_read: false, created_at: new Date().toISOString() };
				inserted.set(outboxId, row);
				return { rows: [row], rowCount: 1 };
			}
			if (sql.includes("SELECT id, user_id") && sql.includes("FROM notifications WHERE outbox_id")) {
				const row = inserted.get(params[0]);
				return { rows: row ? [row] : [] };
			}
			return { rows: [] };
		},
	};
	const notifSvc = loadWithStubs("../utils/notificationService.js", {
		"../config/db": mockDb,
		"./socket": { emitToUser: (uid, ev, payload) => emitted.push({ uid, ev, payload }) },
	});
	const eq = loadWithStubs("../utils/eventQueue.js", {
		"./notificationService": notifSvc,
	});
	const queue = new eq.EventQueue({ db: mockDb });
	const handler = queue.handlers.get("SEND_NOTIFICATION");

	const job = { data: { outboxId: "outbox-uuid-1", generation: 1 } };
	await handler({ userId: "u1", title: "Hello", message: "World", notifData: { booking_id: "b1" } }, job);
	// Simulate crash before outbox.complete() and retry of the same job
	await handler({ userId: "u1", title: "Hello", message: "World", notifData: { booking_id: "b1" } }, job);

	assert.equal(inserted.size, 1);
	assert.equal(emitted.length, 1);
});

test("reconciliationLifecycle: stops new runs, signals active work, and bounds shutdown wait", async () => {
	let runs = 0;
	let stopSignalSeen = false;
	let releaseWork;
	const runner = createReconciliationRunner({
		intervalMs: 60000,
		reconcile: ({ shouldStop }) => new Promise((resolve) => {
			runs++;
			releaseWork = () => {
				stopSignalSeen = shouldStop();
				resolve({ ok: true });
			};
		}),
	});
	runner.start();
	const active = runner.runNow();
	assert.equal(runner.isRunning(), true);
	// Second concurrent trigger must not start another run
	assert.equal(runner.runNow(), active);
	assert.equal(runs, 1);

	// Drain when work finishes within timeout
	setTimeout(() => releaseWork(), 20);
	const drainedResult = await runner.stopAndDrain(500);
	assert.equal(drainedResult.drained, true);
	assert.equal(stopSignalSeen, true);
	assert.equal(runner.isStopped(), true);
	// Subsequent trigger after stop is ignored
	assert.equal(runner.runNow(), null);
	assert.equal(runs, 1);

	// Bounded timeout when work hangs
	const stuckRunner = createReconciliationRunner({
		reconcile: () => new Promise(() => {}),
	});
	stuckRunner.runNow();
	const start = Date.now();
	const timeoutResult = await stuckRunner.stopAndDrain(40);
	assert.equal(timeoutResult.drained, false);
	assert.ok(Date.now() - start < 500);
});

test("paymentService.reconcile: stops between items on shutdown and releases lease cleanly", async () => {
	const queries = [];
	const mockDb = {
		async query(sql, params = []) {
			queries.push({ sql, params });
			if (sql.includes("INSERT INTO booking_reconciliation_health")) return { rowCount: 1, rows: [{ singleton: true }] };
			if (sql.includes("UPDATE booking_reconciliation_health SET lease_until")) return { rowCount: 1, rows: [] };
			if (sql.includes("SELECT booking_id, razorpay_order_id, price FROM bookings")) {
				return {
					rows: [
						{ booking_id: "b1", razorpay_order_id: "order_1", price: 500 },
						{ booking_id: "b2", razorpay_order_id: "order_2", price: 500 },
					],
				};
			}
			return { rowCount: 0, rows: [] };
		},
		async connect() {
			return { query: mockDb.query, release() {} };
		},
	};
	let inspectCalls = 0;
	let stop = false;
	const svc = createPaymentService({
		db: mockDb,
		gateway: {
			orders: {
				fetch: async (id) => {
					inspectCalls++;
					if (inspectCalls === 1) stop = true;
					return { id, currency: "INR", amount: 50000, attempts: 0, status: "created", amount_paid: 0 };
				},
				fetchPayments: async () => ({ items: [] }),
			},
		},
	});
	const res = await svc.reconcile({ shouldStop: () => stop });
	assert.equal(res.stopped, true);
	assert.equal(inspectCalls, 1);
	assert.ok(queries.some((q) => q.sql.includes("lease_token=NULL, lease_until=NULL")));
});

test("interrupted reconciliation recovers remaining work on subsequent run without unhandled rejections", async () => {
	let leaseHeld = false;
	let poolClosed = false;
	const processed = [];
	const remaining = new Set(["order_1", "order_2"]);
	const mockDb = {
		async query(sql, params = []) {
			if (poolClosed) throw new Error("Cannot use a pool after calling end on the pool");
			if (sql.includes("INSERT INTO booking_reconciliation_health")) {
				if (leaseHeld) return { rowCount: 0, rows: [] };
				leaseHeld = true;
				return { rowCount: 1, rows: [{ singleton: true }] };
			}
			if (sql.includes("UPDATE booking_reconciliation_health SET lease_until")) return { rowCount: 1, rows: [] };
			if (sql.includes("lease_token=NULL, lease_until=NULL")) {
				leaseHeld = false;
				return { rowCount: 1, rows: [] };
			}
			if (sql.includes("SELECT booking_id, razorpay_order_id, price FROM bookings")) {
				return {
					rows: [...remaining].map((o, i) => ({ booking_id: `b_${i}`, razorpay_order_id: o, price: 500 })),
				};
			}
			return { rowCount: 0, rows: [] };
		},
		async connect() {
			return { query: mockDb.query, release() {} };
		},
	};
	const svc = createPaymentService({
		db: mockDb,
		gateway: {
			orders: {
				fetch: async (id) => {
					processed.push(id);
					remaining.delete(id);
					return { id, currency: "INR", amount: 50000, attempts: 0, status: "created", amount_paid: 0 };
				},
				fetchPayments: async () => ({ items: [] }),
			},
		},
	});

	let unhandled = [];
	const onUnhandled = (err) => unhandled.push(err);
	process.on("unhandledRejection", onUnhandled);
	try {
		// Run 1: stops after first item and releases lease
		let stop = false;
		const runner = createReconciliationRunner({
			reconcile: ({ shouldStop }) => svc.reconcile({
				shouldStop: () => {
					if (processed.length >= 1) stop = true;
					return stop || shouldStop();
				},
			}),
		});
		await runner.runNow();
		assert.deepEqual(processed, ["order_1"]);
		assert.equal(leaseHeld, false);

		// Run 2: recovers remaining item
		const second = await svc.reconcile();
		assert.equal(second.paymentChecks, 1);
		assert.deepEqual(processed, ["order_1", "order_2"]);
		assert.equal(leaseHeld, false);

		// Run 3: forced shutdown timeout when gateway hangs and pool closes mid-flight -> zero unhandled rejections
		remaining.add("order_hang");
		let releaseHang;
		const hungSvc = createPaymentService({
			db: mockDb,
			gateway: {
				orders: {
					fetch: () => new Promise((resolve) => { releaseHang = resolve; }),
					fetchPayments: async () => ({ items: [] }),
				},
			},
		});
		const hungRunner = createReconciliationRunner({
			reconcile: ({ shouldStop }) => hungSvc.reconcile({ shouldStop }),
		});
		hungRunner.runNow();
		await new Promise((r) => setTimeout(r, 15));
		const drain = await hungRunner.stopAndDrain(25);
		assert.equal(drain.drained, false);
		poolClosed = true;
		releaseHang({ id: "order_hang", currency: "INR", amount: 50000, attempts: 0, status: "created", amount_paid: 0 });
		await new Promise((r) => setTimeout(r, 30));
		assert.deepEqual(unhandled, []);
	} finally {
		process.off("unhandledRejection", onUnhandled);
	}
});
