const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");

const {
	LedgerError,
	toPaise,
	paiseToRupeeString,
	paiseToRupees,
	computeCommissionPaise,
	computeTargetCommissionReversal,
	bpsFromSettingValue,
	createSimulatedSettlement,
	reverseSimulatedSettlement,
	recordBookingCompletion,
} = require("../services/financialLedger");

function loadWithStubs(filename, stubs) {
	const resolved = require.resolve(filename);
	const m = new Module(resolved, module);
	m.filename = resolved;
	m.paths = Module._nodeModulePaths(path.dirname(resolved));
	const original = m.require.bind(m);
	m.require = (id) => (Object.hasOwn(stubs, id) ? stubs[id] : original(id));
	m._compile(fs.readFileSync(resolved, "utf8"), resolved);
	return m.exports;
}

test("financialLedger: exact BigInt paise parsing, formatting, and commission rounding prevent float drift", () => {
	assert.equal(toPaise("19.99"), 1999n);
	assert.equal(toPaise(19.99), 1999n);
	assert.equal(toPaise("1001.555"), 100156n);
	assert.equal(toPaise("-850.5"), -85050n);
	assert.equal(toPaise("0"), 0n);
	assert.throws(() => toPaise("12.34.56"), LedgerError);
	assert.throws(() => toPaise(Number.NaN), LedgerError);

	assert.equal(paiseToRupeeString(1999n), "19.99");
	assert.equal(paiseToRupeeString(-85005n), "-850.05");
	assert.equal(paiseToRupees(85050n), 850.5);

	// 15% of ₹100.10 (10010 paise) with 0 min_fee = 1501.5 -> half-up = 1502 paise
	assert.equal(computeCommissionPaise(10010n, 1500, 0n), 1502n);
	// Min fee applies when percentage fee is lower (15% of ₹200 = ₹30 < ₹50 min fee)
	assert.equal(computeCommissionPaise(20000n, 1500, 5000n), 5000n);
	// Commission is capped at gross if booking price is below min fee
	assert.equal(computeCommissionPaise(3000n, 1500, 5000n), 3000n);
	// 0% and 0 min fee produces 0
	assert.equal(computeCommissionPaise(100000n, 0, 0n), 0n);

	assert.deepEqual(bpsFromSettingValue({ percentage: 17.5, min_fee: 45 }), {
		commissionBps: 1750,
		minFeePaise: 4500n,
	});
});

test("financialLedger: cumulative partial refund commission reversal yields zero 1-paise drift", () => {
	const gross = 10010n;
	const origComm = computeCommissionPaise(gross, 1500, 0n); // 1502n

	// 3 partial refunds summing exactly to 10010n: 3337 + 3337 + 3336
	const r1 = computeTargetCommissionReversal(origComm, gross, 3337n);
	const r2 = computeTargetCommissionReversal(origComm, gross, 6674n);
	const r3 = computeTargetCommissionReversal(origComm, gross, 10010n);

	const delta1 = r1 - 0n;
	const delta2 = r2 - r1;
	const delta3 = r3 - r2;

	assert.equal(delta1, 501n);
	assert.equal(delta2, 500n);
	assert.equal(delta3, 501n);
	assert.equal(delta1 + delta2 + delta3, origComm);
});

test("financialLedger: rollback after partial ledger write failure leaves transaction rolled back", async () => {
	const queries = [];
	const client = {
		async query(sql) {
			queries.push(sql.split(/\s+/).slice(0, 5).join(" "));
			if (sql.includes("SELECT id, role, name FROM users")) {
				return { rows: [{ id: "prov-1", role: "provider", name: "Prov" }] };
			}
			if (sql.includes("SELECT * FROM booking_financial_snapshots")) {
				return {
					rows: [{
						booking_id: "b-1",
						provider_id: "prov-1",
						payment_method: "online",
						gross_paise: "100000",
						commission_bps: 1500,
						min_fee_paise: "5000",
					}],
				};
			}
			if (sql.includes("SELECT * FROM provider_ledger_entries")) {
				return {
					rows: [{
						entry_type: "escrow_capture",
						account_bucket: "pending_escrow",
						amount_paise: "100000",
					}],
				};
			}
			if (sql.includes("INSERT INTO provider_ledger_entries")) {
				// Succeed first entry (escrow_release), fail second entry (booking_earning)
				const insertCount = queries.filter((q) => q.startsWith("INSERT INTO provider_ledger_entries")).length;
				if (insertCount === 2) {
					throw new Error("Simulated mid-write disk error");
				}
				return { rows: [{ id: "entry-1" }] };
			}
			return { rows: [] };
		},
	};

	await assert.rejects(
		() => recordBookingCompletion(client, {
			booking_id: "b-1",
			provider_id: "prov-1",
			payment_method: "online",
			price: 1000,
		}),
		/Simulated mid-write disk error/,
	);
	assert.equal(
		queries.filter((q) => q.startsWith("INSERT INTO provider_ledger_entries")).length,
		2,
	);
});

test("financialLedger: settlement checks idempotency before balance validation and rejects mismatches", async () => {
	const settlementsByKey = new Map();
	let availablePaise = 100000n;
	let rolledBack = false;

	const client = {
		async query(sql, params = []) {
			if (sql === "ROLLBACK") {
				rolledBack = true;
				return { rows: [] };
			}
			if (sql.includes("SELECT * FROM provider_settlements WHERE idempotency_key")) {
				const found = settlementsByKey.get(params[0]);
				return { rows: found ? [found] : [] };
			}
			if (sql.includes("SELECT id, role, name FROM users")) {
				return { rows: [{ id: params[0], role: "provider", name: "Provider One" }] };
			}
			if (sql.includes("AS available_paise")) {
				return { rows: [{ available_paise: availablePaise.toString() }] };
			}
			if (sql.includes("INSERT INTO provider_settlements")) {
				const row = {
					id: "settle-1",
					provider_id: params[0],
					idempotency_key: params[1],
					request_hash: params[2],
					amount_paise: params[3],
					status: "completed",
					payout_mode: "simulated_internal",
					reference_code: params[4],
					notes: params[5],
					created_by: params[6],
					created_at: new Date().toISOString(),
				};
				settlementsByKey.set(params[1], row);
				return { rows: [row] };
			}
			if (sql.includes("INSERT INTO provider_ledger_entries")) {
				availablePaise += BigInt(params[6]);
				return { rows: [{ id: "ledger-settle-1" }] };
			}
			return { rows: [] };
		},
		release() {},
	};
	const dbMock = { connect: async () => client };

	const first = await createSimulatedSettlement(dbMock, {
		providerId: "11111111-1111-4111-8111-111111111111",
		amountPaise: 100000n,
		idempotencyKey: "key-1",
		notes: "Weekly test",
		adminUserId: "99999999-9999-4999-8999-999999999999",
	});
	assert.equal(first.duplicate, false);
	assert.equal(first.settlement.payout_mode, "simulated_internal");
	assert.equal(first.settlement.simulated, true);
	assert.equal(availablePaise, 0n);

	// Balance is now 0n, yet retry with SAME idempotency key succeeds instead of 409 Insufficient Balance!
	const retry = await createSimulatedSettlement(dbMock, {
		providerId: "11111111-1111-4111-8111-111111111111",
		amountPaise: 100000n,
		idempotencyKey: "key-1",
		notes: "Weekly test",
		adminUserId: "99999999-9999-4999-8999-999999999999",
	});
	assert.equal(retry.duplicate, true);
	assert.equal(retry.settlement.reference_code, first.settlement.reference_code);

	// Mismatched amount with SAME idempotency key throws 409 IDEMPOTENCY_PAYLOAD_MISMATCH
	await assert.rejects(
		() => createSimulatedSettlement(dbMock, {
			providerId: "11111111-1111-4111-8111-111111111111",
			amountPaise: 50000n,
			idempotencyKey: "key-1",
			notes: "Weekly test",
		}),
		(err) => err.status === 409 && err.code === "IDEMPOTENCY_PAYLOAD_MISMATCH",
	);
	assert.equal(rolledBack, true);

	// New key against 0n or negative balance blocks settlement
	availablePaise = -25000n;
	await assert.rejects(
		() => createSimulatedSettlement(dbMock, {
			providerId: "11111111-1111-4111-8111-111111111111",
			amountPaise: 1000n,
			idempotencyKey: "key-2",
		}),
		(err) => err.status === 409 && err.code === "INSUFFICIENT_AVAILABLE_BALANCE",
	);
});

test("financialLedger: settlement reversal is idempotent and posts compensating credit", async () => {
	let status = "completed";
	const entries = [];
	const row = {
		id: "settle-rev-1",
		provider_id: "11111111-1111-4111-8111-111111111111",
		idempotency_key: "key-rev",
		amount_paise: "50000",
		status,
		payout_mode: "simulated_internal",
		reference_code: "SIM-20261211-TEST",
		notes: "Initial",
	};
	const client = {
		async query(sql, params = []) {
			if (sql.includes("SELECT id, provider_id FROM provider_settlements")) {
				return { rows: [{ id: row.id, provider_id: row.provider_id }] };
			}
			if (sql.includes("SELECT id, role, name FROM users")) {
				return { rows: [{ id: row.provider_id, role: "provider", name: "Prov" }] };
			}
			if (sql.includes("SELECT * FROM provider_settlements WHERE id = $1 FOR UPDATE")) {
				return { rows: [{ ...row, status }] };
			}
			if (sql.includes("UPDATE provider_settlements")) {
				status = "reversed";
				row.notes = params[2];
				return { rows: [{ ...row, status }] };
			}
			if (sql.includes("INSERT INTO provider_ledger_entries")) {
				entries.push({ entryType: params[4], amountPaise: params[6], idempotencyKey: params[3] });
				return { rows: [{ id: "rev-entry" }] };
			}
			return { rows: [] };
		},
		release() {},
	};
	const dbMock = { connect: async () => client };
	const first = await reverseSimulatedSettlement(dbMock, {
		settlementId: row.id,
		adminUserId: "99999999-9999-4999-8999-999999999999",
		reason: "Mistaken payout",
	});
	assert.equal(first.duplicate, false);
	assert.equal(first.settlement.status, "reversed");
	assert.equal(entries.length, 1);
	assert.equal(entries[0].entryType, "settlement_reversal");
	assert.equal(entries[0].amountPaise, "50000");

	const replay = await reverseSimulatedSettlement(dbMock, { settlementId: row.id });
	assert.equal(replay.duplicate, true);
	assert.equal(entries.length, 1);
});

test("financialLedger: settlement and earnings routes enforce strict RBAC and label simulated payouts", async () => {
	process.env.JWT_SECRET = "unit-ledger-secret";
	const stubLedger = {
		toPaise,
		getAdminSettlementBalances: async () => [],
		listAdminSettlements: async () => ({ meta: { total_items: 0 }, data: [] }),
		createSimulatedSettlement: async () => ({
			duplicate: false,
			settlement: { id: "s1", payout_mode: "simulated_internal", simulated: true, amount: 500 },
		}),
		reverseSimulatedSettlement: async () => ({
			duplicate: false,
			settlement: { id: "s1", status: "reversed", payout_mode: "simulated_internal", simulated: true },
		}),
		getProviderLedgerSummary: async () => ({ net_earnings: 850, settlement_mode: "simulated_internal" }),
		getProviderMonthlyLedger: async () => [],
		getProviderLedgerTransactions: async () => ({ meta: {}, data: [] }),
		getProviderSettlements: async () => ({ meta: {}, data: [] }),
	};
	const adminCtrl = loadWithStubs("../controllers/adminController.js", {
		"../config/db": {},
		"../routes/supportRoutes": { ensureSupportTable: async () => {} },
		"../utils/chatService": { ensureChatReportsTable: async () => {} },
		"../utils/cache": {},
		"../services/kycStorage": {},
		"../services/financialLedger": stubLedger,
	});
	for (const [id, role] of [["33333333-3333-4333-8333-333333333333", "customer"], ["11111111-1111-4111-8111-111111111111", "provider"], ["99999999-9999-4999-8999-999999999999", "admin"]]) {
		require("../utils/cache").set(`auth_user:${id}`, { id, role }, 60000);
		require("../utils/cache").set(`auth_session:s-${id}`, { id: `s-${id}`, user_id: id, two_factor_at: new Date() }, 60000);
	}
	const adminRoutes = loadWithStubs("../routes/adminRoutes.js", {
		"../middleware/adminAudit": (_req, _res, next) => next(),
		"../controllers/adminController": adminCtrl,
	});
	const earningsCtrl = loadWithStubs("../controllers/earningsController.js", {
		"../config/db": {},
		"../services/financialLedger": stubLedger,
	});
	const earningsRoutes = loadWithStubs("../routes/earningsRoutes.js", {
		"../controllers/earningsController": earningsCtrl,
	});

	const app = express();
	app.use(express.json());
	app.use("/api/admin", adminRoutes);
	app.use("/api/earnings", earningsRoutes);

	const server = http.createServer(app);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		const { port } = server.address();
		const baseUrl = `http://127.0.0.1:${port}`;
		const customerToken = jwt.sign({ id: "33333333-3333-4333-8333-333333333333", role: "customer" }, process.env.JWT_SECRET);
		const providerToken = jwt.sign({ id: "11111111-1111-4111-8111-111111111111", role: "provider" }, process.env.JWT_SECRET);
		const adminToken = jwt.sign({ id: "99999999-9999-4999-8999-999999999999", role: "admin", sid: "s-99999999-9999-4999-8999-999999999999" }, process.env.JWT_SECRET);

		const provSettleRes = await fetch(`${baseUrl}/api/admin/settlements`, {
			method: "POST",
			headers: { Authorization: `Bearer ${providerToken}`, "Content-Type": "application/json", "Idempotency-Key": "k1" },
			body: JSON.stringify({ provider_id: "11111111-1111-4111-8111-111111111111", amount: 500 }),
		});
		assert.equal(provSettleRes.status, 403);

		const custSummaryRes = await fetch(`${baseUrl}/api/earnings/provider/summary`, {
			headers: { Authorization: `Bearer ${customerToken}` },
		});
		assert.equal(custSummaryRes.status, 403);

		const adminSettleRes = await fetch(`${baseUrl}/api/admin/settlements`, {
			method: "POST",
			headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json", "Idempotency-Key": "k1" },
			body: JSON.stringify({ provider_id: "11111111-1111-4111-8111-111111111111", amount: 500 }),
		});
		assert.equal(adminSettleRes.status, 201);
		const settleBody = await adminSettleRes.json();
		assert.equal(settleBody.simulated, true);
		assert.equal(settleBody.payout_mode, "simulated_internal");

		const provSummaryRes = await fetch(`${baseUrl}/api/earnings/provider/summary`, {
			headers: { Authorization: `Bearer ${providerToken}` },
		});
		assert.equal(provSummaryRes.status, 200);
		assert.equal((await provSummaryRes.json()).settlement_mode, "simulated_internal");
	} finally {
		await new Promise((resolve) => server.close(resolve));
	}
});
