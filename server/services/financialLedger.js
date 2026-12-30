const crypto = require("crypto");
const { lockBooking } = require("../utils/bookingLifecycle");

class LedgerError extends Error {
	constructor(status, message, code = "LEDGER_ERROR", details = null) {
		super(message);
		this.name = "LedgerError";
		this.status = status;
		this.code = code;
		this.details = details;
	}
}

function toPaise(value) {
	if (typeof value === "bigint") return value;
	if (typeof value === "number") {
		if (!Number.isFinite(value)) {
			throw new LedgerError(400, "Invalid monetary amount", "INVALID_AMOUNT");
		}
		return toPaise(value.toFixed(6).replace(/\.?0+$/, "") || "0");
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(trimmed);
		if (!match) {
			throw new LedgerError(400, "Invalid monetary amount format", "INVALID_AMOUNT");
		}
		const sign = match[1] ? -1n : 1n;
		const whole = BigInt(match[2]);
		const fracRaw = match[3] || "";
		const padded = fracRaw.padEnd(3, "0");
		const twoDigits = BigInt(padded.slice(0, 2) || "0");
		const roundDigit = Number(padded[2] || "0");
		let total = whole * 100n + twoDigits;
		if (roundDigit >= 5) {
			total += 1n;
		}
		return sign * total;
	}
	throw new LedgerError(400, "Unsupported monetary amount", "INVALID_AMOUNT");
}

function parsePgBigInt(value) {
	if (value === null || value === undefined || value === "") return 0n;
	if (typeof value === "bigint") return value;
	if (typeof value === "number") return BigInt(Math.trunc(value));
	return BigInt(String(value));
}

function paiseToRupeeString(paise) {
	const value = parsePgBigInt(paise);
	const sign = value < 0n ? "-" : "";
	const abs = value < 0n ? -value : value;
	const whole = abs / 100n;
	const frac = (abs % 100n).toString().padStart(2, "0");
	return `${sign}${whole.toString()}.${frac}`;
}

function paiseToRupees(paise) {
	return Number(paiseToRupeeString(paise));
}

function serializePaise(paise) {
	const value = parsePgBigInt(paise);
	const abs = value < 0n ? -value : value;
	if (abs <= BigInt(Number.MAX_SAFE_INTEGER)) {
		return Number(value);
	}
	return value.toString();
}

function computeCommissionPaise(grossPaise, commissionBps, minFeePaise = 0n) {
	const gross = parsePgBigInt(grossPaise);
	const bps = BigInt(Math.max(0, Math.min(10000, Number(commissionBps || 0))));
	const minFee = parsePgBigInt(minFeePaise) < 0n ? 0n : parsePgBigInt(minFeePaise);
	if (gross <= 0n) return 0n;
	if (bps === 0n && minFee === 0n) return 0n;
	const pctFee = (gross * bps + 5000n) / 10000n;
	const raw = pctFee > minFee ? pctFee : minFee;
	return raw > gross ? gross : raw;
}

function computeTargetCommissionReversal(originalCommissionPaise, grossPaise, cumulativeRefundPaise) {
	const orig = parsePgBigInt(originalCommissionPaise);
	const gross = parsePgBigInt(grossPaise);
	const refunded = parsePgBigInt(cumulativeRefundPaise);
	if (orig <= 0n || gross <= 0n || refunded <= 0n) return 0n;
	if (refunded >= gross) return orig;
	const proportional = (orig * refunded + gross / 2n) / gross;
	if (proportional < 0n) return 0n;
	return proportional > orig ? orig : proportional;
}

function bpsFromSettingValue(settingValue) {
	const pctRaw = settingValue?.percentage;
	const minRaw = settingValue?.min_fee;
	let pct = 15;
	if (pctRaw !== undefined && pctRaw !== null && Number.isFinite(Number(pctRaw))) {
		pct = Math.max(0, Math.min(100, Number(pctRaw)));
	}
	let minFeePaise = 5000n;
	if (minRaw !== undefined && minRaw !== null && `${minRaw}`.trim() !== "") {
		minFeePaise = toPaise(minRaw);
		if (minFeePaise < 0n) minFeePaise = 0n;
	}
	const commissionBps = Math.round(pct * 100);
	return { commissionBps, minFeePaise };
}

async function lockProvider(client, providerId) {
	const res = await client.query("SELECT id, role, name FROM users WHERE id = $1 FOR UPDATE", [providerId]);
	if (!res.rows.length) {
		throw new LedgerError(404, "Provider account not found", "PROVIDER_NOT_FOUND");
	}
	return res.rows[0];
}

async function readCommissionRateSetting(client) {
	const res = await client.query(
		"SELECT value FROM platform_settings WHERE key = 'commission_rate' LIMIT 1"
	);
	return bpsFromSettingValue(res.rows[0]?.value);
}

function normalizeSnapshot(row) {
	if (!row) return null;
	return {
		booking_id: row.booking_id,
		provider_id: row.provider_id,
		payment_method: row.payment_method,
		gross_paise: parsePgBigInt(row.gross_paise),
		commission_bps: Number(row.commission_bps),
		min_fee_paise: parsePgBigInt(row.min_fee_paise),
		snapshot_source: row.snapshot_source,
		created_at: row.created_at,
	};
}

async function ensureBookingSnapshot(client, booking, options = {}) {
	const existing = await client.query(
		"SELECT * FROM booking_financial_snapshots WHERE booking_id = $1",
		[booking.booking_id]
	);
	if (existing.rows.length) {
		return normalizeSnapshot(existing.rows[0]);
	}

	const settings = options.commissionBps !== undefined
		? {
			commissionBps: Number(options.commissionBps),
			minFeePaise: parsePgBigInt(options.minFeePaise ?? 0n),
		}
		: await readCommissionRateSetting(client);

	const grossPaise = options.grossPaise !== undefined
		? parsePgBigInt(options.grossPaise)
		: toPaise(booking.price);
	if (grossPaise <= 0n) {
		throw new LedgerError(400, "Booking gross amount must be positive", "INVALID_GROSS_AMOUNT");
	}

	const method = booking.payment_method === "cod" ? "cod" : "online";
	const source = options.snapshotSource || "booking_create";

	await client.query(
		`INSERT INTO booking_financial_snapshots
			(booking_id, provider_id, payment_method, gross_paise, commission_bps, min_fee_paise, snapshot_source)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)
		 ON CONFLICT (booking_id) DO NOTHING`,
		[
			booking.booking_id,
			booking.provider_id,
			method,
			grossPaise.toString(),
			settings.commissionBps,
			settings.minFeePaise.toString(),
			source,
		]
	);

	const saved = await client.query(
		"SELECT * FROM booking_financial_snapshots WHERE booking_id = $1",
		[booking.booking_id]
	);
	return normalizeSnapshot(saved.rows[0]);
}

async function insertLedgerEntry(client, entry) {
	const amount = parsePgBigInt(entry.amountPaise);
	if (amount === 0n) return null;

	const res = await client.query(
		`INSERT INTO provider_ledger_entries
			(provider_id, booking_id, settlement_id, idempotency_key, entry_type, account_bucket,
			 amount_paise, payment_method, commission_bps, min_fee_paise, source_event_type, source_event_id, metadata)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
		 ON CONFLICT (idempotency_key) DO NOTHING
		 RETURNING *`,
		[
			entry.providerId,
			entry.bookingId || null,
			entry.settlementId || null,
			entry.idempotencyKey,
			entry.entryType,
			entry.accountBucket,
			amount.toString(),
			entry.paymentMethod || null,
			entry.commissionBps ?? null,
			entry.minFeePaise !== undefined && entry.minFeePaise !== null
				? parsePgBigInt(entry.minFeePaise).toString()
				: null,
			entry.sourceEventType,
			String(entry.sourceEventId),
			JSON.stringify(entry.metadata || {}),
		]
	);
	return res.rows[0] || null;
}

async function getBookingLedgerRows(client, bookingId) {
	const res = await client.query(
		`SELECT * FROM provider_ledger_entries
		 WHERE booking_id = $1
		 ORDER BY created_at ASC, id ASC`,
		[bookingId]
	);
	return res.rows;
}

function summarizeBookingLedger(rows) {
	let pendingEscrow = 0n;
	let escrowCaptured = 0n;
	let earnedAvailable = 0n;
	let codEarned = 0n;
	let refundsTotal = 0n;
	let commissionChargedAvail = 0n;
	let commissionReversedAvail = 0n;
	let chargebackLossGross = 0n;
	let chargebackLossNet = 0n;

	for (const r of rows) {
		const amt = parsePgBigInt(r.amount_paise);
		if (r.account_bucket === "pending_escrow") pendingEscrow += amt;
		if (r.entry_type === "escrow_capture") escrowCaptured += amt;
		if (r.entry_type === "booking_earning" && r.account_bucket === "available_payable") {
			earnedAvailable += amt;
		}
		if (r.entry_type === "booking_earning" && r.account_bucket === "cod_memo") {
			codEarned += amt;
		}
		if (r.entry_type === "refund_debit") {
			refundsTotal += amt < 0n ? -amt : amt;
		}
		if (r.entry_type === "platform_commission" && r.account_bucket === "available_payable") {
			commissionChargedAvail += amt < 0n ? -amt : amt;
		}
		if (r.entry_type === "commission_reversal" && r.account_bucket === "available_payable") {
			commissionReversedAvail += amt;
		}
		if (r.entry_type === "chargeback_loss") {
			chargebackLossNet += amt < 0n ? -amt : amt;
			const metaGross = r.metadata?.gross_disputed_paise;
			chargebackLossGross += metaGross ? parsePgBigInt(metaGross) : (amt < 0n ? -amt : amt);
		}
	}

	return {
		pendingEscrow,
		escrowCaptured,
		earnedAvailable,
		codEarned,
		refundsTotal,
		commissionChargedAvail,
		commissionReversedAvail,
		chargebackLossNet,
		chargebackLossGross,
	};
}

async function recordOnlineCapture(client, booking, metadata = {}) {
	if (!booking || booking.payment_method !== "online" || !booking.razorpay_payment_id) {
		return { recorded: false, reason: "not_captured_online_payment" };
	}
	await lockProvider(client, booking.provider_id);
	const snapshot = await ensureBookingSnapshot(client, booking, {
		snapshotSource: "online_capture",
	});
	const inserted = await insertLedgerEntry(client, {
		providerId: booking.provider_id,
		bookingId: booking.booking_id,
		idempotencyKey: `capture:${booking.booking_id}:${booking.razorpay_payment_id}`,
		entryType: "escrow_capture",
		accountBucket: "pending_escrow",
		amountPaise: snapshot.gross_paise,
		paymentMethod: "online",
		commissionBps: snapshot.commission_bps,
		minFeePaise: snapshot.min_fee_paise,
		sourceEventType: "payment_capture",
		sourceEventId: booking.razorpay_payment_id,
		metadata: {
			razorpay_payment_id: booking.razorpay_payment_id,
			...metadata,
		},
	});
	return { recorded: Boolean(inserted), duplicate: !inserted, snapshot };
}

async function recordBookingCompletion(client, booking) {
	if (!booking) return { recorded: false, reason: "missing_booking" };
	await lockProvider(client, booking.provider_id);
	const snapshot = await ensureBookingSnapshot(client, booking, {
		snapshotSource: "lazy_completion_fallback",
	});
	const rows = await getBookingLedgerRows(client, booking.booking_id);
	const summary = summarizeBookingLedger(rows);

	if (snapshot.payment_method === "cod") {
		if (summary.codEarned > 0n) {
			return { recorded: false, duplicate: true };
		}
		const commissionPaise = computeCommissionPaise(
			snapshot.gross_paise,
			snapshot.commission_bps,
			snapshot.min_fee_paise
		);
		await insertLedgerEntry(client, {
			providerId: booking.provider_id,
			bookingId: booking.booking_id,
			idempotencyKey: `cod:earning:${booking.booking_id}`,
			entryType: "booking_earning",
			accountBucket: "cod_memo",
			amountPaise: snapshot.gross_paise,
			paymentMethod: "cod",
			commissionBps: snapshot.commission_bps,
			minFeePaise: snapshot.min_fee_paise,
			sourceEventType: "booking_completed_cod",
			sourceEventId: booking.booking_id,
		});
		if (commissionPaise > 0n) {
			await insertLedgerEntry(client, {
				providerId: booking.provider_id,
				bookingId: booking.booking_id,
				idempotencyKey: `cod:commission:${booking.booking_id}`,
				entryType: "platform_commission",
				accountBucket: "cod_memo",
				amountPaise: -commissionPaise,
				paymentMethod: "cod",
				commissionBps: snapshot.commission_bps,
				minFeePaise: snapshot.min_fee_paise,
				sourceEventType: "booking_completed_cod",
				sourceEventId: booking.booking_id,
			});
		}
		return { recorded: true, method: "cod", commissionPaise };
	}

	if (summary.escrowCaptured <= 0n || summary.pendingEscrow <= 0n) {
		return { recorded: false, reason: "no_releasable_escrow" };
	}

	const releaseAmount = summary.pendingEscrow;
	const origCommission = computeCommissionPaise(
		snapshot.gross_paise,
		snapshot.commission_bps,
		snapshot.min_fee_paise
	);
	const preRefundReversal = computeTargetCommissionReversal(
		origCommission,
		snapshot.gross_paise,
		summary.refundsTotal
	);
	const activeEscrowDisputeRes = await client.query(
		`SELECT COALESCE(SUM(
			CASE
				WHEN entry_type = 'dispute_hold_out' AND account_bucket = 'pending_escrow' THEN -amount_paise
				WHEN entry_type = 'dispute_release_in' AND account_bucket = 'pending_escrow' THEN -amount_paise
				ELSE 0
			END
		), 0) AS held_escrow
		FROM provider_ledger_entries WHERE booking_id = $1`,
		[booking.booking_id]
	);
	const heldEscrow = parsePgBigInt(activeEscrowDisputeRes.rows[0]?.held_escrow || 0);
	const totalCommissionForNetWithoutDisputeHold = computeTargetCommissionReversal(
		origCommission,
		snapshot.gross_paise,
		releaseAmount
	);
	const targetCommission = heldEscrow > 0n
		? totalCommissionForNetWithoutDisputeHold
		: origCommission - preRefundReversal;
	const currentNetCharged = summary.commissionChargedAvail - summary.commissionReversedAvail;
	const deltaCommission = targetCommission > currentNetCharged ? targetCommission - currentNetCharged : 0n;

	await insertLedgerEntry(client, {
		providerId: booking.provider_id,
		bookingId: booking.booking_id,
		idempotencyKey: `complete:escrow_release:${booking.booking_id}`,
		entryType: "escrow_release",
		accountBucket: "pending_escrow",
		amountPaise: -releaseAmount,
		paymentMethod: "online",
		sourceEventType: "booking_completed",
		sourceEventId: booking.booking_id,
	});
	await insertLedgerEntry(client, {
		providerId: booking.provider_id,
		bookingId: booking.booking_id,
		idempotencyKey: `complete:earning:${booking.booking_id}`,
		entryType: "booking_earning",
		accountBucket: "available_payable",
		amountPaise: releaseAmount,
		paymentMethod: "online",
		commissionBps: snapshot.commission_bps,
		minFeePaise: snapshot.min_fee_paise,
		sourceEventType: "booking_completed",
		sourceEventId: booking.booking_id,
	});
	if (deltaCommission > 0n) {
		await insertLedgerEntry(client, {
			providerId: booking.provider_id,
			bookingId: booking.booking_id,
			idempotencyKey: `complete:commission:${booking.booking_id}`,
			entryType: "platform_commission",
			accountBucket: "available_payable",
			amountPaise: -deltaCommission,
			paymentMethod: "online",
			commissionBps: snapshot.commission_bps,
			minFeePaise: snapshot.min_fee_paise,
			sourceEventType: "booking_completed",
			sourceEventId: booking.booking_id,
		});
	}

	return { recorded: true, method: "online", releasedPaise: releaseAmount, commissionPaise: deltaCommission };
}

async function recordProcessedRefund(client, booking, refundIntent) {
	if (!booking || !refundIntent) return { recorded: false, reason: "missing_args" };
	await lockProvider(client, booking.provider_id);

	const refundKey = `refund:debit:${booking.booking_id}:${refundIntent.id}`;
	const existingKey = await client.query(
		"SELECT id FROM provider_ledger_entries WHERE idempotency_key = $1",
		[refundKey]
	);
	if (existingKey.rows.length) {
		return { recorded: false, duplicate: true };
	}

	const rows = await getBookingLedgerRows(client, booking.booking_id);
	const summary = summarizeBookingLedger(rows);
	if (summary.escrowCaptured <= 0n && summary.earnedAvailable <= 0n) {
		return { recorded: false, reason: "no_captured_escrow" };
	}

	const snapshot = await ensureBookingSnapshot(client, booking, {
		snapshotSource: "refund_fallback",
	});
	const refundPaise = parsePgBigInt(refundIntent.amount_paise);
	if (refundPaise <= 0n) return { recorded: false, reason: "zero_refund" };

	if (summary.earnedAvailable > 0n) {
		await insertLedgerEntry(client, {
			providerId: booking.provider_id,
			bookingId: booking.booking_id,
			idempotencyKey: refundKey,
			entryType: "refund_debit",
			accountBucket: "available_payable",
			amountPaise: -refundPaise,
			paymentMethod: "online",
			sourceEventType: "refund_processed",
			sourceEventId: String(refundIntent.id),
			metadata: {
				gateway_refund_id: refundIntent.gateway_refund_id || null,
				request_key: refundIntent.request_key || null,
			},
		});

		const origComm = computeCommissionPaise(
			snapshot.gross_paise,
			snapshot.commission_bps,
			snapshot.min_fee_paise
		);
		const newCumRefund = summary.refundsTotal + refundPaise;
		const totalReversalForRefunds = computeTargetCommissionReversal(
			origComm,
			snapshot.gross_paise,
			newCumRefund
		);
		const targetNetCommission = origComm - totalReversalForRefunds;
		const currentNetCommission = summary.commissionChargedAvail - summary.commissionReversedAvail;
		const reversalDelta = currentNetCommission > targetNetCommission
			? currentNetCommission - targetNetCommission
			: 0n;

		if (reversalDelta > 0n) {
			await insertLedgerEntry(client, {
				providerId: booking.provider_id,
				bookingId: booking.booking_id,
				idempotencyKey: `refund:comm_rev:${booking.booking_id}:${refundIntent.id}`,
				entryType: "commission_reversal",
				accountBucket: "available_payable",
				amountPaise: reversalDelta,
				paymentMethod: "online",
				commissionBps: snapshot.commission_bps,
				minFeePaise: snapshot.min_fee_paise,
				sourceEventType: "refund_processed",
				sourceEventId: String(refundIntent.id),
			});
		}

		return {
			recorded: true,
			bucket: "available_payable",
			refundPaise,
			commissionReversedPaise: reversalDelta,
		};
	}

	const debitFromEscrow = summary.pendingEscrow >= refundPaise ? refundPaise : summary.pendingEscrow;
	if (debitFromEscrow > 0n) {
		await insertLedgerEntry(client, {
			providerId: booking.provider_id,
			bookingId: booking.booking_id,
			idempotencyKey: refundKey,
			entryType: "refund_debit",
			accountBucket: "pending_escrow",
			amountPaise: -debitFromEscrow,
			paymentMethod: "online",
			sourceEventType: "refund_processed",
			sourceEventId: String(refundIntent.id),
			metadata: {
				gateway_refund_id: refundIntent.gateway_refund_id || null,
				request_key: refundIntent.request_key || null,
			},
		});
	}
	const remainderOverflow = refundPaise - debitFromEscrow;
	if (remainderOverflow > 0n) {
		await insertLedgerEntry(client, {
			providerId: booking.provider_id,
			bookingId: booking.booking_id,
			idempotencyKey: `refund:debit_overflow:${booking.booking_id}:${refundIntent.id}`,
			entryType: "refund_debit",
			accountBucket: "available_payable",
			amountPaise: -remainderOverflow,
			paymentMethod: "online",
			sourceEventType: "refund_processed",
			sourceEventId: String(refundIntent.id),
		});
	}

	const remainingEscrow = summary.pendingEscrow - debitFromEscrow;
	if (booking.status === "cancelled" && remainingEscrow > 0n) {
		const outstandingRes = await client.query(
			`SELECT COUNT(*) AS cnt FROM booking_refunds
			 WHERE booking_id = $1 AND state <> 'processed'`,
			[booking.booking_id]
		);
		if (Number(outstandingRes.rows[0]?.cnt || 0) === 0) {
			const origComm = computeCommissionPaise(
				snapshot.gross_paise,
				snapshot.commission_bps,
				snapshot.min_fee_paise
			);
			const totalRefundedAfter = summary.refundsTotal + refundPaise;
			const reversedByRefund = computeTargetCommissionReversal(
				origComm,
				snapshot.gross_paise,
				totalRefundedAfter
			);
			const retainedComm = origComm > reversedByRefund ? origComm - reversedByRefund : 0n;

			await insertLedgerEntry(client, {
				providerId: booking.provider_id,
				bookingId: booking.booking_id,
				idempotencyKey: `cancel:retention_release:${booking.booking_id}`,
				entryType: "escrow_release",
				accountBucket: "pending_escrow",
				amountPaise: -remainingEscrow,
				paymentMethod: "online",
				sourceEventType: "booking_cancellation_retention",
				sourceEventId: booking.booking_id,
			});
			await insertLedgerEntry(client, {
				providerId: booking.provider_id,
				bookingId: booking.booking_id,
				idempotencyKey: `cancel:retention_earning:${booking.booking_id}`,
				entryType: "booking_earning",
				accountBucket: "available_payable",
				amountPaise: remainingEscrow,
				paymentMethod: "online",
				commissionBps: snapshot.commission_bps,
				minFeePaise: snapshot.min_fee_paise,
				sourceEventType: "booking_cancellation_retention",
				sourceEventId: booking.booking_id,
			});
			if (retainedComm > 0n) {
				await insertLedgerEntry(client, {
					providerId: booking.provider_id,
					bookingId: booking.booking_id,
					idempotencyKey: `cancel:retention_commission:${booking.booking_id}`,
					entryType: "platform_commission",
					accountBucket: "available_payable",
					amountPaise: -retainedComm,
					paymentMethod: "online",
					commissionBps: snapshot.commission_bps,
					minFeePaise: snapshot.min_fee_paise,
					sourceEventType: "booking_cancellation_retention",
					sourceEventId: booking.booking_id,
				});
			}
		}
	}

	return { recorded: true, bucket: "pending_escrow", refundPaise };
}

function getDisputeKey(dispute) {
	return String(dispute.gateway_dispute_id || dispute.id);
}

async function computeDisputeExposure(client, booking, snapshot, summary, dispute) {
	const disputeKey = getDisputeKey(dispute);
	const rawGross = dispute?.amount !== undefined && dispute?.amount !== null
		? parsePgBigInt(dispute.amount)
		: snapshot.gross_paise;
	const existingHoldRes = await client.query(
		`SELECT COALESCE(SUM(amount_paise), 0) AS active_held_gross
		 FROM (
			SELECT
				COALESCE((metadata->>'gross_disputed_paise')::bigint, ABS(amount_paise)) AS amount_paise,
				source_event_id
			FROM provider_ledger_entries
			WHERE booking_id = $1 AND entry_type = 'dispute_hold_in'
			  AND NOT EXISTS (
				SELECT 1 FROM provider_ledger_entries ple2
				WHERE ple2.booking_id = $1
				  AND ple2.source_event_id = provider_ledger_entries.source_event_id
				  AND ple2.entry_type IN ('dispute_release_out', 'chargeback_loss')
			  )
			  AND source_event_id <> $2
		 ) t`,
		[booking.booking_id, disputeKey]
	);
	const otherHeldGross = parsePgBigInt(existingHoldRes.rows[0]?.active_held_gross || 0);
	const capGross = snapshot.gross_paise - summary.refundsTotal - summary.chargebackLossGross - otherHeldGross;
	if (capGross <= 0n) return { holdAmount: 0n, grossDisputed: 0n, sourceBucket: null };

	const cappedGross = rawGross > capGross ? capGross : rawGross;
	if (cappedGross <= 0n) return { holdAmount: 0n, grossDisputed: 0n, sourceBucket: null };

	if (summary.earnedAvailable > 0n) {
		const origComm = computeCommissionPaise(
			snapshot.gross_paise,
			snapshot.commission_bps,
			snapshot.min_fee_paise
		);
		const priorReduced = summary.refundsTotal + summary.chargebackLossGross + otherHeldGross;
		const revBefore = computeTargetCommissionReversal(origComm, snapshot.gross_paise, priorReduced);
		const revAfter = computeTargetCommissionReversal(origComm, snapshot.gross_paise, priorReduced + cappedGross);
		const commPortion = revAfter - revBefore;
		const netExposure = cappedGross > commPortion ? cappedGross - commPortion : 0n;
		return {
			holdAmount: netExposure,
			grossDisputed: cappedGross,
			sourceBucket: "available_payable",
		};
	}

	if (summary.pendingEscrow > 0n) {
		const escrowHold = cappedGross > summary.pendingEscrow ? summary.pendingEscrow : cappedGross;
		return {
			holdAmount: escrowHold,
			grossDisputed: escrowHold,
			sourceBucket: "pending_escrow",
		};
	}

	return { holdAmount: 0n, grossDisputed: 0n, sourceBucket: null };
}

async function recordDisputeCreated(client, booking, dispute) {
	if (!booking || booking.payment_method !== "online" || !dispute) {
		return { recorded: false, reason: "ineligible" };
	}
	await lockProvider(client, booking.provider_id);
	const disputeKey = getDisputeKey(dispute);

	const priorForDispute = await client.query(
		`SELECT entry_type FROM provider_ledger_entries
		 WHERE idempotency_key IN ($1, $2, $3)`,
		[`dispute:hold_in:${disputeKey}`, `dispute:release_in:${disputeKey}`, `dispute:loss:${disputeKey}`]
	);
	if (priorForDispute.rows.length) {
		return { recorded: false, duplicate_or_terminal: true };
	}

	const snapshot = await ensureBookingSnapshot(client, booking, {
		snapshotSource: "dispute_fallback",
	});
	const rows = await getBookingLedgerRows(client, booking.booking_id);
	const summary = summarizeBookingLedger(rows);
	if (summary.escrowCaptured <= 0n && summary.earnedAvailable <= 0n) {
		return { recorded: false, reason: "no_ledger_exposure" };
	}

	const exposure = await computeDisputeExposure(client, booking, snapshot, summary, dispute);
	if (exposure.holdAmount <= 0n || !exposure.sourceBucket) {
		return { recorded: false, reason: "zero_exposure" };
	}

	const metadata = {
		source_bucket: exposure.sourceBucket,
		gross_disputed_paise: exposure.grossDisputed.toString(),
		dispute_id: dispute.id || null,
		gateway_dispute_id: dispute.gateway_dispute_id || null,
	};

	await insertLedgerEntry(client, {
		providerId: booking.provider_id,
		bookingId: booking.booking_id,
		idempotencyKey: `dispute:hold_out:${disputeKey}`,
		entryType: "dispute_hold_out",
		accountBucket: exposure.sourceBucket,
		amountPaise: -exposure.holdAmount,
		paymentMethod: "online",
		sourceEventType: "dispute_created",
		sourceEventId: disputeKey,
		metadata,
	});
	await insertLedgerEntry(client, {
		providerId: booking.provider_id,
		bookingId: booking.booking_id,
		idempotencyKey: `dispute:hold_in:${disputeKey}`,
		entryType: "dispute_hold_in",
		accountBucket: "disputed_hold",
		amountPaise: exposure.holdAmount,
		paymentMethod: "online",
		sourceEventType: "dispute_created",
		sourceEventId: disputeKey,
		metadata,
	});

	return { recorded: true, holdAmount: exposure.holdAmount, sourceBucket: exposure.sourceBucket };
}

async function recordDisputeWon(client, booking, dispute) {
	if (!booking || booking.payment_method !== "online" || !dispute) {
		return { recorded: false, reason: "ineligible" };
	}
	await lockProvider(client, booking.provider_id);
	const disputeKey = getDisputeKey(dispute);

	const existing = await client.query(
		`SELECT entry_type, account_bucket, amount_paise, metadata
		 FROM provider_ledger_entries
		 WHERE idempotency_key IN ($1, $2, $3)`,
		[`dispute:hold_in:${disputeKey}`, `dispute:release_in:${disputeKey}`, `dispute:loss:${disputeKey}`]
	);
	const byType = new Map(existing.rows.map((r) => [r.entry_type, r]));
	if (byType.has("chargeback_loss") || byType.has("dispute_release_in")) {
		return { recorded: false, duplicate_or_terminal: true };
	}
	const holdRow = byType.get("dispute_hold_in");
	if (!holdRow) {
		return { recorded: false, reason: "no_active_hold" };
	}

	const holdAmount = parsePgBigInt(holdRow.amount_paise);
	const rows = await getBookingLedgerRows(client, booking.booking_id);
	const summary = summarizeBookingLedger(rows);
	const holdOutRes = await client.query(
		"SELECT account_bucket FROM provider_ledger_entries WHERE idempotency_key = $1",
		[`dispute:hold_out:${disputeKey}`]
	);
	const originalBucket = holdOutRes.rows[0]?.account_bucket
		|| holdRow.metadata?.source_bucket
		|| "available_payable";

	await insertLedgerEntry(client, {
		providerId: booking.provider_id,
		bookingId: booking.booking_id,
		idempotencyKey: `dispute:release_out:${disputeKey}`,
		entryType: "dispute_release_out",
		accountBucket: "disputed_hold",
		amountPaise: -holdAmount,
		paymentMethod: "online",
		sourceEventType: "dispute_won",
		sourceEventId: disputeKey,
	});

	const completedWhileHeld = originalBucket === "pending_escrow" && booking.status === "completed";
	const targetBucket = completedWhileHeld ? "available_payable" : originalBucket;

	await insertLedgerEntry(client, {
		providerId: booking.provider_id,
		bookingId: booking.booking_id,
		idempotencyKey: `dispute:release_in:${disputeKey}`,
		entryType: "dispute_release_in",
		accountBucket: targetBucket,
		amountPaise: holdAmount,
		paymentMethod: "online",
		sourceEventType: "dispute_won",
		sourceEventId: disputeKey,
		metadata: { restored_bucket: targetBucket },
	});

	if (completedWhileHeld) {
		const snapshot = await ensureBookingSnapshot(client, booking, {
			snapshotSource: "dispute_won_release",
		});
		const origComm = computeCommissionPaise(
			snapshot.gross_paise,
			snapshot.commission_bps,
			snapshot.min_fee_paise
		);
		const targetNetComm = origComm - computeTargetCommissionReversal(
			origComm,
			snapshot.gross_paise,
			summary.refundsTotal + summary.chargebackLossGross
		);
		const alreadyCharged = summary.commissionChargedAvail - summary.commissionReversedAvail;
		const deferredComm = targetNetComm > alreadyCharged ? targetNetComm - alreadyCharged : 0n;
		if (deferredComm > 0n) {
			await insertLedgerEntry(client, {
				providerId: booking.provider_id,
				bookingId: booking.booking_id,
				idempotencyKey: `dispute:won_commission:${disputeKey}`,
				entryType: "platform_commission",
				accountBucket: "available_payable",
				amountPaise: -deferredComm,
				paymentMethod: "online",
				commissionBps: snapshot.commission_bps,
				minFeePaise: snapshot.min_fee_paise,
				sourceEventType: "dispute_won_completion_commission",
				sourceEventId: disputeKey,
			});
		}
	}

	return { recorded: true, releasedAmount: holdAmount, targetBucket };
}

async function recordDisputeLost(client, booking, dispute) {
	if (!booking || booking.payment_method !== "online" || !dispute) {
		return { recorded: false, reason: "ineligible" };
	}
	await lockProvider(client, booking.provider_id);
	const disputeKey = getDisputeKey(dispute);

	const existing = await client.query(
		`SELECT entry_type, amount_paise, metadata
		 FROM provider_ledger_entries
		 WHERE idempotency_key IN ($1, $2, $3)`,
		[`dispute:hold_in:${disputeKey}`, `dispute:release_out:${disputeKey}`, `dispute:loss:${disputeKey}`]
	);
	const byType = new Map(existing.rows.map((r) => [r.entry_type, r]));
	if (byType.has("chargeback_loss")) {
		return { recorded: false, duplicate: true };
	}

	const holdRow = byType.get("dispute_hold_in");
	const wasReleased = byType.has("dispute_release_out");

	if (holdRow && !wasReleased) {
		const holdAmount = parsePgBigInt(holdRow.amount_paise);
		const holdOutRes = await client.query(
			"SELECT account_bucket FROM provider_ledger_entries WHERE idempotency_key = $1",
			[`dispute:hold_out:${disputeKey}`]
		);
		const sourceBucket = holdOutRes.rows[0]?.account_bucket
			|| holdRow.metadata?.source_bucket
			|| "available_payable";
		await insertLedgerEntry(client, {
			providerId: booking.provider_id,
			bookingId: booking.booking_id,
			idempotencyKey: `dispute:loss:${disputeKey}`,
			entryType: "chargeback_loss",
			accountBucket: "disputed_hold",
			amountPaise: -holdAmount,
			paymentMethod: "online",
			sourceEventType: "dispute_lost",
			sourceEventId: disputeKey,
			metadata: {
				...(holdRow.metadata || {}),
				source_bucket: sourceBucket,
				settled_from_hold: true,
			},
		});
		return { recorded: true, lossAmount: holdAmount, bucket: "disputed_hold" };
	}

	const snapshot = await ensureBookingSnapshot(client, booking, {
		snapshotSource: "dispute_lost_fallback",
	});
	const rows = await getBookingLedgerRows(client, booking.booking_id);
	const summary = summarizeBookingLedger(rows);
	if (summary.escrowCaptured <= 0n && summary.earnedAvailable <= 0n) {
		return { recorded: false, reason: "no_ledger_exposure" };
	}

	const exposure = await computeDisputeExposure(client, booking, snapshot, summary, dispute);
	if (exposure.holdAmount <= 0n || !exposure.sourceBucket) {
		return { recorded: false, reason: "zero_exposure" };
	}

	await insertLedgerEntry(client, {
		providerId: booking.provider_id,
		bookingId: booking.booking_id,
		idempotencyKey: `dispute:loss:${disputeKey}`,
		entryType: "chargeback_loss",
		accountBucket: exposure.sourceBucket,
		amountPaise: -exposure.holdAmount,
		paymentMethod: "online",
		sourceEventType: "dispute_lost",
		sourceEventId: disputeKey,
		metadata: {
			source_bucket: exposure.sourceBucket,
			gross_disputed_paise: exposure.grossDisputed.toString(),
			out_of_order_direct_debit: true,
		},
	});
	return { recorded: true, lossAmount: exposure.holdAmount, bucket: exposure.sourceBucket };
}

function hashSettlementPayload(providerId, amountPaise, notes) {
	const canonical = JSON.stringify({
		provider_id: String(providerId),
		amount_paise: parsePgBigInt(amountPaise).toString(),
		notes: typeof notes === "string" ? notes.trim() : "",
	});
	return crypto.createHash("sha256").update(canonical).digest("hex");
}

function formatSettlementRow(row) {
	if (!row) return null;
	return {
		id: row.id,
		provider_id: row.provider_id,
		idempotency_key: row.idempotency_key,
		amount: paiseToRupees(row.amount_paise),
		amount_paise: serializePaise(row.amount_paise),
		status: row.status,
		payout_mode: row.payout_mode,
		simulated: true,
		reference_code: row.reference_code,
		notes: row.notes || "",
		created_by: row.created_by,
		reversed_by: row.reversed_by,
		reversed_at: row.reversed_at,
		created_at: row.created_at,
	};
}

async function createSimulatedSettlement(db, {
	providerId,
	amountPaise,
	idempotencyKey,
	notes = "",
	adminUserId = null,
}) {
	if (!idempotencyKey || typeof idempotencyKey !== "string" || !idempotencyKey.trim()) {
		throw new LedgerError(400, "Idempotency-Key is required for settlement requests", "IDEMPOTENCY_KEY_REQUIRED");
	}
	const cleanKey = idempotencyKey.trim();
	const requestedPaise = parsePgBigInt(amountPaise);
	if (requestedPaise <= 0n) {
		throw new LedgerError(400, "Settlement amount must be positive", "INVALID_AMOUNT");
	}
	const cleanNotes = typeof notes === "string" ? notes.trim().slice(0, 500) : "";
	const requestHash = hashSettlementPayload(providerId, requestedPaise, cleanNotes);

	const client = await db.connect();
	try {
		await client.query("BEGIN");

		const preCheck = await client.query(
			"SELECT * FROM provider_settlements WHERE idempotency_key = $1",
			[cleanKey]
		);
		if (preCheck.rows.length) {
			const existing = preCheck.rows[0];
			if (existing.provider_id !== providerId || existing.request_hash !== requestHash) {
				throw new LedgerError(
					409,
					"Idempotency-Key was already used with different settlement parameters",
					"IDEMPOTENCY_PAYLOAD_MISMATCH"
				);
			}
			await client.query("COMMIT");
			return { settlement: formatSettlementRow(existing), duplicate: true };
		}

		const provider = await lockProvider(client, providerId);
		if (provider.role !== "provider") {
			throw new LedgerError(400, "Target user is not a service provider", "INVALID_PROVIDER_ROLE");
		}

		// Re-check idempotency after acquiring the provider lock, before validating balance.
		const existingAfterLock = await client.query(
			"SELECT * FROM provider_settlements WHERE idempotency_key = $1 FOR UPDATE",
			[cleanKey]
		);
		if (existingAfterLock.rows.length) {
			const existing = existingAfterLock.rows[0];
			if (existing.provider_id !== providerId || existing.request_hash !== requestHash) {
				throw new LedgerError(
					409,
					"Idempotency-Key was already used with different settlement parameters",
					"IDEMPOTENCY_PAYLOAD_MISMATCH"
				);
			}
			await client.query("COMMIT");
			return { settlement: formatSettlementRow(existing), duplicate: true };
		}

		const balRes = await client.query(
			`SELECT COALESCE(SUM(amount_paise), 0) AS available_paise
			 FROM provider_ledger_entries
			 WHERE provider_id = $1 AND account_bucket = 'available_payable'`,
			[providerId]
		);
		const availablePaise = parsePgBigInt(balRes.rows[0]?.available_paise || 0);
		if (availablePaise < requestedPaise) {
			throw new LedgerError(
				409,
				availablePaise < 0n
					? `Provider has a negative available balance (${paiseToRupeeString(availablePaise)} INR); settlement blocked`
					: `Insufficient available balance (${paiseToRupeeString(availablePaise)} INR available, ${paiseToRupeeString(requestedPaise)} INR requested)`,
				"INSUFFICIENT_AVAILABLE_BALANCE",
				{
					available_paise: serializePaise(availablePaise),
					requested_paise: serializePaise(requestedPaise),
				}
			);
		}

		const refSuffix = crypto.randomBytes(4).toString("hex").toUpperCase();
		const referenceCode = `SIM-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${refSuffix}`;
		const settlementRes = await client.query(
			`INSERT INTO provider_settlements
				(provider_id, idempotency_key, request_hash, amount_paise, status, payout_mode, reference_code, notes, created_by)
			 VALUES ($1, $2, $3, $4, 'completed', 'simulated_internal', $5, $6, $7)
			 RETURNING *`,
			[
				providerId,
				cleanKey,
				requestHash,
				requestedPaise.toString(),
				referenceCode,
				cleanNotes || null,
				adminUserId,
			]
		);
		const settlement = settlementRes.rows[0];

		await insertLedgerEntry(client, {
			providerId,
			settlementId: settlement.id,
			idempotencyKey: `settlement:debit:${settlement.id}`,
			entryType: "settlement_debit",
			accountBucket: "available_payable",
			amountPaise: -requestedPaise,
			sourceEventType: "simulated_settlement_created",
			sourceEventId: settlement.id,
			metadata: {
				reference_code: referenceCode,
				payout_mode: "simulated_internal",
				notes: cleanNotes || null,
			},
		});

		await client.query("COMMIT");
		return { settlement: formatSettlementRow(settlement), duplicate: false };
	} catch (err) {
		await client.query("ROLLBACK").catch(() => {});
		throw err;
	} finally {
		client.release();
	}
}

async function reverseSimulatedSettlement(db, { settlementId, adminUserId = null, reason = "" }) {
	const client = await db.connect();
	try {
		await client.query("BEGIN");
		const lookup = await client.query(
			"SELECT id, provider_id FROM provider_settlements WHERE id = $1",
			[settlementId]
		);
		if (!lookup.rows.length) {
			throw new LedgerError(404, "Settlement record not found", "SETTLEMENT_NOT_FOUND");
		}

		await lockProvider(client, lookup.rows[0].provider_id);
		const rowRes = await client.query(
			"SELECT * FROM provider_settlements WHERE id = $1 FOR UPDATE",
			[settlementId]
		);
		const settlement = rowRes.rows[0];
		if (settlement.status === "reversed") {
			await client.query("COMMIT");
			return { settlement: formatSettlementRow(settlement), duplicate: true };
		}

		const reversalReason = typeof reason === "string" ? reason.trim().slice(0, 300) : "";
		const nextNotes = reversalReason
			? `${settlement.notes ? `${settlement.notes} | ` : ""}Reversed: ${reversalReason}`
			: settlement.notes;
		const updatedRes = await client.query(
			`UPDATE provider_settlements
			 SET status = 'reversed', reversed_by = $2, reversed_at = NOW(), notes = $3
			 WHERE id = $1
			 RETURNING *`,
			[settlement.id, adminUserId, nextNotes]
		);
		const updated = updatedRes.rows[0];

		await insertLedgerEntry(client, {
			providerId: settlement.provider_id,
			settlementId: settlement.id,
			idempotencyKey: `settlement:reversal:${settlement.id}`,
			entryType: "settlement_reversal",
			accountBucket: "available_payable",
			amountPaise: parsePgBigInt(settlement.amount_paise),
			sourceEventType: "simulated_settlement_reversed",
			sourceEventId: settlement.id,
			metadata: {
				reference_code: settlement.reference_code,
				payout_mode: "simulated_internal",
				reversal_reason: reversalReason || null,
			},
		});

		await client.query("COMMIT");
		return { settlement: formatSettlementRow(updated), duplicate: false };
	} catch (err) {
		await client.query("ROLLBACK").catch(() => {});
		throw err;
	} finally {
		client.release();
	}
}

async function getProviderLedgerSummary(db, providerId) {
	const [ledgerRes, countRes, legacyRes] = await Promise.all([
		db.query(
			`SELECT
				COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'booking_earning' AND payment_method = 'online'), 0) AS online_gross_paise,
				COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'platform_commission' AND payment_method = 'online'), 0) AS online_comm_raw_paise,
				COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'commission_reversal' AND payment_method = 'online'), 0) AS online_comm_rev_paise,
				COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'refund_debit' AND account_bucket = 'available_payable'), 0) AS post_refund_raw_paise,
				COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'refund_debit' AND account_bucket = 'pending_escrow'), 0) AS escrow_refund_raw_paise,
				COALESCE(SUM(amount_paise) FILTER (
					WHERE entry_type = 'chargeback_loss'
					  AND (account_bucket = 'available_payable' OR (account_bucket = 'disputed_hold' AND COALESCE(metadata->>'source_bucket', 'available_payable') = 'available_payable'))
				), 0) AS chargeback_raw_paise,
				COALESCE(SUM(amount_paise) FILTER (
					WHERE entry_type = 'chargeback_loss'
					  AND (account_bucket = 'pending_escrow' OR (account_bucket = 'disputed_hold' AND metadata->>'source_bucket' = 'pending_escrow'))
				), 0) AS escrow_chargeback_raw_paise,
				COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'manual_adjustment'), 0) AS adjustments_net_paise,
				COALESCE(SUM(amount_paise) FILTER (WHERE account_bucket = 'pending_escrow'), 0) AS pending_funds_paise,
				COALESCE(SUM(amount_paise) FILTER (WHERE account_bucket = 'available_payable'), 0) AS available_balance_paise,
				COALESCE(SUM(amount_paise) FILTER (WHERE account_bucket = 'disputed_hold'), 0) AS disputed_funds_paise,
				COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'booking_earning' AND account_bucket = 'cod_memo'), 0) AS cod_gross_paise,
				COALESCE(SUM(amount_paise) FILTER (WHERE entry_type = 'platform_commission' AND account_bucket = 'cod_memo'), 0) AS cod_comm_raw_paise,
				COALESCE(SUM(amount_paise) FILTER (WHERE entry_type IN ('settlement_debit', 'settlement_reversal')), 0) AS settlement_raw_paise,
				COALESCE(SUM(
					CASE
						WHEN entry_type = 'booking_earning' THEN amount_paise
						WHEN entry_type IN ('platform_commission', 'commission_reversal', 'manual_adjustment') THEN amount_paise
						WHEN entry_type = 'chargeback_loss' AND (account_bucket = 'available_payable' OR (account_bucket = 'disputed_hold' AND COALESCE(metadata->>'source_bucket', 'available_payable') = 'available_payable')) THEN amount_paise
						WHEN entry_type = 'refund_debit' AND account_bucket = 'available_payable' THEN amount_paise
						ELSE 0
					END
				) FILTER (WHERE date_trunc('month', created_at AT TIME ZONE 'Asia/Kolkata') = date_trunc('month', NOW() AT TIME ZONE 'Asia/Kolkata')), 0) AS this_month_paise,
				COALESCE(SUM(
					CASE
						WHEN entry_type = 'booking_earning' THEN amount_paise
						WHEN entry_type IN ('platform_commission', 'commission_reversal', 'manual_adjustment') THEN amount_paise
						WHEN entry_type = 'chargeback_loss' AND (account_bucket = 'available_payable' OR (account_bucket = 'disputed_hold' AND COALESCE(metadata->>'source_bucket', 'available_payable') = 'available_payable')) THEN amount_paise
						WHEN entry_type = 'refund_debit' AND account_bucket = 'available_payable' THEN amount_paise
						ELSE 0
					END
				) FILTER (WHERE date_trunc('month', created_at AT TIME ZONE 'Asia/Kolkata') = date_trunc('month', (NOW() AT TIME ZONE 'Asia/Kolkata') - INTERVAL '1 month')), 0) AS last_month_paise
			 FROM provider_ledger_entries
			 WHERE provider_id = $1`,
			[providerId]
		),
		db.query(
			`SELECT COUNT(*) AS completed_jobs
			 FROM bookings
			 WHERE provider_id = $1 AND status = 'completed'`,
			[providerId]
		),
		db.query(
			`SELECT COUNT(*) AS legacy_completed_jobs, COALESCE(SUM(ROUND(b.price::numeric * 100))::bigint, 0) AS legacy_gross_paise
			 FROM bookings b
			 WHERE b.provider_id = $1
			   AND b.status = 'completed'
			   AND NOT EXISTS (
					SELECT 1 FROM provider_ledger_entries ple
					WHERE ple.booking_id = b.booking_id AND ple.entry_type = 'booking_earning'
			   )`,
			[providerId]
		),
	]);

	const r = ledgerRes.rows[0] || {};
	const onlineGross = parsePgBigInt(r.online_gross_paise);
	const onlineCommission = (-parsePgBigInt(r.online_comm_raw_paise)) - parsePgBigInt(r.online_comm_rev_paise);
	const refundsDeducted = -parsePgBigInt(r.post_refund_raw_paise);
	const escrowRefunds = -parsePgBigInt(r.escrow_refund_raw_paise);
	const chargebacksDeducted = -parsePgBigInt(r.chargeback_raw_paise);
	const escrowChargebacks = -parsePgBigInt(r.escrow_chargeback_raw_paise);
	const adjustmentsNet = parsePgBigInt(r.adjustments_net_paise);

	const codGross = parsePgBigInt(r.cod_gross_paise);
	const codCommissionOwed = -parsePgBigInt(r.cod_comm_raw_paise);
	const codNet = codGross - codCommissionOwed;

	const grossEarnings = onlineGross + codGross;
	const commissionDeducted = onlineCommission + codCommissionOwed;
	const onlineNet = onlineGross - onlineCommission - refundsDeducted - chargebacksDeducted + adjustmentsNet;
	const netEarnings = onlineNet + codNet;

	const pendingFunds = parsePgBigInt(r.pending_funds_paise);
	const availableBalance = parsePgBigInt(r.available_balance_paise);
	const disputedFunds = parsePgBigInt(r.disputed_funds_paise);
	const settledTotal = -parsePgBigInt(r.settlement_raw_paise);
	const thisMonthPaise = parsePgBigInt(r.this_month_paise);
	const lastMonthPaise = parsePgBigInt(r.last_month_paise);

	const legacyGross = parsePgBigInt(legacyRes.rows[0]?.legacy_gross_paise || 0);
	const legacyCompletedJobs = Number(legacyRes.rows[0]?.legacy_completed_jobs || 0);
	const completedJobs = Number(countRes.rows[0]?.completed_jobs || 0);

	const thisMonthNum = paiseToRupees(thisMonthPaise);
	const lastMonthNum = paiseToRupees(lastMonthPaise);
	let growthPct = 0;
	if (lastMonthPaise > 0n) {
		growthPct = Number((((thisMonthPaise - lastMonthPaise) * 1000n) / lastMonthPaise)) / 10;
	} else if (thisMonthPaise > 0n) {
		growthPct = 100;
	}

	return {
		// Backward-compatible summary fields
		total_earnings: paiseToRupees(netEarnings),
		this_month: thisMonthNum,
		last_month: lastMonthNum,
		pending_payout: paiseToRupees(availableBalance > 0n ? availableBalance : 0n),
		completed_jobs: completedJobs,
		growth_pct: Math.round(growthPct * 10) / 10,

		// Explicit Phase 3 ledger summary fields (INR numbers + exact paise integers)
		gross_earnings: paiseToRupees(grossEarnings),
		gross_earnings_paise: serializePaise(grossEarnings),
		net_earnings: paiseToRupees(netEarnings),
		net_earnings_paise: serializePaise(netEarnings),
		online_gross_earnings: paiseToRupees(onlineGross),
		online_gross_earnings_paise: serializePaise(onlineGross),
		online_net_earnings: paiseToRupees(onlineNet),
		online_net_earnings_paise: serializePaise(onlineNet),
		commission_deducted: paiseToRupees(commissionDeducted),
		commission_deducted_paise: serializePaise(commissionDeducted),
		online_commission_deducted: paiseToRupees(onlineCommission),
		online_commission_deducted_paise: serializePaise(onlineCommission),
		refunds_deducted: paiseToRupees(refundsDeducted),
		refunds_deducted_paise: serializePaise(refundsDeducted),
		escrow_refunds_total: paiseToRupees(escrowRefunds),
		escrow_refunds_total_paise: serializePaise(escrowRefunds),
		chargebacks_deducted: paiseToRupees(chargebacksDeducted),
		chargebacks_deducted_paise: serializePaise(chargebacksDeducted),
		escrow_chargebacks_total: paiseToRupees(escrowChargebacks),
		escrow_chargebacks_total_paise: serializePaise(escrowChargebacks),
		adjustments_net: paiseToRupees(adjustmentsNet),
		adjustments_net_paise: serializePaise(adjustmentsNet),
		pending_funds: paiseToRupees(pendingFunds),
		pending_funds_paise: serializePaise(pendingFunds),
		available_balance: paiseToRupees(availableBalance),
		available_balance_paise: serializePaise(availableBalance),
		disputed_funds: paiseToRupees(disputedFunds),
		disputed_funds_paise: serializePaise(disputedFunds),
		cod_gross_earnings: paiseToRupees(codGross),
		cod_gross_earnings_paise: serializePaise(codGross),
		cod_commission_owed: paiseToRupees(codCommissionOwed),
		cod_commission_owed_paise: serializePaise(codCommissionOwed),
		cod_net_earnings: paiseToRupees(codNet),
		cod_net_earnings_paise: serializePaise(codNet),
		settled_total: paiseToRupees(settledTotal),
		settled_total_paise: serializePaise(settledTotal),
		legacy_gross_earnings: paiseToRupees(legacyGross),
		legacy_gross_earnings_paise: serializePaise(legacyGross),
		legacy_completed_jobs: legacyCompletedJobs,
		settlement_mode: "simulated_internal",
	};
}

async function getProviderMonthlyLedger(db, providerId, monthsCount = 6) {
	const res = await db.query(
		`WITH months AS (
			SELECT generate_series(
				date_trunc('month', (NOW() AT TIME ZONE 'Asia/Kolkata') - (($2 - 1) || ' months')::interval),
				date_trunc('month', NOW() AT TIME ZONE 'Asia/Kolkata'),
				'1 month'::interval
			) AS month_start
		)
		SELECT
			to_char(m.month_start, 'Mon') AS label,
			to_char(m.month_start, 'YYYY-MM') AS month_order,
			COALESCE(SUM(
				CASE
					WHEN ple.entry_type = 'booking_earning' THEN ple.amount_paise
					WHEN ple.entry_type IN ('platform_commission', 'commission_reversal', 'manual_adjustment') THEN ple.amount_paise
					WHEN ple.entry_type = 'chargeback_loss' AND (ple.account_bucket = 'available_payable' OR (ple.account_bucket = 'disputed_hold' AND COALESCE(ple.metadata->>'source_bucket', 'available_payable') = 'available_payable')) THEN ple.amount_paise
					WHEN ple.entry_type = 'refund_debit' AND ple.account_bucket = 'available_payable' THEN ple.amount_paise
					ELSE 0
				END
			), 0) AS net_paise,
			COALESCE(SUM(CASE WHEN ple.entry_type = 'booking_earning' THEN ple.amount_paise ELSE 0 END), 0) AS gross_paise
		FROM months m
		LEFT JOIN provider_ledger_entries ple
			ON ple.provider_id = $1
			AND date_trunc('month', ple.created_at AT TIME ZONE 'Asia/Kolkata') = m.month_start
		GROUP BY m.month_start
		ORDER BY m.month_start ASC`,
		[providerId, monthsCount]
	);

	return res.rows.map((r) => ({
		label: r.label,
		month_order: r.month_order,
		amount: paiseToRupees(r.net_paise),
		net_paise: serializePaise(r.net_paise),
		gross_amount: paiseToRupees(r.gross_paise),
		gross_paise: serializePaise(r.gross_paise),
	}));
}

async function getProviderLedgerTransactions(db, providerId, { page = 1, limit = 10 } = {}) {
	const safePage = Math.max(1, parseInt(page, 10) || 1);
	const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
	const offset = (safePage - 1) * safeLimit;

	const [countRes, rowsRes] = await Promise.all([
		db.query("SELECT COUNT(*) AS total FROM provider_ledger_entries WHERE provider_id = $1", [providerId]),
		db.query(
			`SELECT
				ple.id,
				ple.booking_id,
				ple.settlement_id,
				ple.entry_type,
				ple.account_bucket,
				ple.amount_paise,
				ple.payment_method,
				ple.commission_bps,
				ple.min_fee_paise,
				ple.source_event_type,
				ple.source_event_id,
				ple.metadata,
				ple.created_at,
				b.date,
				b.start_time,
				s.name AS service_name,
				cu.name AS customer_name,
				ps.reference_code AS settlement_reference,
				ps.status AS settlement_status
			 FROM provider_ledger_entries ple
			 LEFT JOIN bookings b ON ple.booking_id = b.booking_id
			 LEFT JOIN services s ON b.service_id = s.id
			 LEFT JOIN users cu ON b.user_id = cu.id
			 LEFT JOIN provider_settlements ps ON ple.settlement_id = ps.id
			 WHERE ple.provider_id = $1
			 ORDER BY ple.created_at DESC, ple.id DESC
			 LIMIT $2 OFFSET $3`,
			[providerId, safeLimit, offset]
		),
	]);

	const totalItems = parseInt(countRes.rows[0]?.total || "0", 10);
	const totalPages = Math.ceil(totalItems / safeLimit);

	return {
		meta: {
			current_page: safePage,
			items_per_page: safeLimit,
			total_items: totalItems,
			total_pages: totalPages,
			has_next_page: safePage < totalPages,
		},
		data: rowsRes.rows.map((r) => ({
			id: r.id,
			booking_id: r.booking_id,
			settlement_id: r.settlement_id,
			entry_type: r.entry_type,
			account_bucket: r.account_bucket,
			amount: paiseToRupees(r.amount_paise),
			amount_paise: serializePaise(r.amount_paise),
			payment_method: r.payment_method,
			commission_bps: r.commission_bps,
			source_event_type: r.source_event_type,
			source_event_id: r.source_event_id,
			service_name: r.service_name || (r.settlement_id ? `Simulated Settlement (${r.settlement_reference || "Internal"})` : r.entry_type),
			customer_name: r.customer_name || (r.settlement_id ? "Platform Treasury (Simulated)" : "System"),
			date: r.date || r.created_at,
			booking_date: r.date || null,
			type: parsePgBigInt(r.amount_paise) < 0n ? "deduction" : "credit",
			settlement_reference: r.settlement_reference || null,
			settlement_status: r.settlement_status || null,
			created_at: r.created_at,
		})),
	};
}

async function getProviderSettlements(db, providerId, { page = 1, limit = 10 } = {}) {
	const safePage = Math.max(1, parseInt(page, 10) || 1);
	const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
	const offset = (safePage - 1) * safeLimit;
	const [countRes, rowsRes] = await Promise.all([
		db.query("SELECT COUNT(*) AS total FROM provider_settlements WHERE provider_id = $1", [providerId]),
		db.query(
			`SELECT * FROM provider_settlements
			 WHERE provider_id = $1
			 ORDER BY created_at DESC, id DESC
			 LIMIT $2 OFFSET $3`,
			[providerId, safeLimit, offset]
		),
	]);
	const totalItems = parseInt(countRes.rows[0]?.total || "0", 10);
	return {
		meta: {
			current_page: safePage,
			items_per_page: safeLimit,
			total_items: totalItems,
			total_pages: Math.ceil(totalItems / safeLimit),
			has_next_page: safePage * safeLimit < totalItems,
		},
		data: rowsRes.rows.map(formatSettlementRow),
	};
}

async function getAdminSettlementBalances(db) {
	const res = await db.query(
		`SELECT
			u.id AS provider_id,
			u.name AS provider_name,
			u.email AS provider_email,
			COALESCE(SUM(ple.amount_paise) FILTER (WHERE ple.account_bucket = 'available_payable'), 0) AS available_paise,
			COALESCE(SUM(ple.amount_paise) FILTER (WHERE ple.account_bucket = 'pending_escrow'), 0) AS pending_paise,
			COALESCE(SUM(ple.amount_paise) FILTER (WHERE ple.account_bucket = 'disputed_hold'), 0) AS disputed_paise,
			COALESCE(-SUM(ple.amount_paise) FILTER (WHERE ple.entry_type IN ('settlement_debit', 'settlement_reversal')), 0) AS settled_paise,
			COALESCE(SUM(ple.amount_paise) FILTER (WHERE ple.entry_type = 'platform_commission' AND ple.account_bucket = 'cod_memo'), 0) AS cod_comm_raw_paise
		 FROM users u
		 LEFT JOIN provider_ledger_entries ple ON ple.provider_id = u.id
		 WHERE u.role = 'provider'
		 GROUP BY u.id, u.name, u.email
		 HAVING
			COALESCE(SUM(ple.amount_paise) FILTER (WHERE ple.account_bucket = 'available_payable'), 0) <> 0
			OR COALESCE(SUM(ple.amount_paise) FILTER (WHERE ple.account_bucket = 'pending_escrow'), 0) <> 0
			OR COALESCE(SUM(ple.amount_paise) FILTER (WHERE ple.account_bucket = 'disputed_hold'), 0) <> 0
			OR COALESCE(SUM(ple.amount_paise) FILTER (WHERE ple.entry_type IN ('settlement_debit', 'settlement_reversal')), 0) <> 0
			OR COALESCE(SUM(ple.amount_paise) FILTER (WHERE ple.account_bucket = 'cod_memo'), 0) <> 0
		 ORDER BY available_paise DESC, u.name ASC`
	);

	return res.rows.map((r) => ({
		provider_id: r.provider_id,
		provider_name: r.provider_name,
		provider_email: r.provider_email,
		available_balance: paiseToRupees(r.available_paise),
		available_balance_paise: serializePaise(r.available_paise),
		pending_funds: paiseToRupees(r.pending_paise),
		pending_funds_paise: serializePaise(r.pending_paise),
		disputed_funds: paiseToRupees(r.disputed_paise),
		disputed_funds_paise: serializePaise(r.disputed_paise),
		settled_total: paiseToRupees(r.settled_paise),
		settled_total_paise: serializePaise(r.settled_paise),
		cod_commission_owed: paiseToRupees(-parsePgBigInt(r.cod_comm_raw_paise)),
		cod_commission_owed_paise: serializePaise(-parsePgBigInt(r.cod_comm_raw_paise)),
		settlement_mode: "simulated_internal",
	}));
}

async function listAdminSettlements(db, { page = 1, limit = 20 } = {}) {
	const safePage = Math.max(1, parseInt(page, 10) || 1);
	const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
	const offset = (safePage - 1) * safeLimit;
	const [countRes, rowsRes] = await Promise.all([
		db.query("SELECT COUNT(*) AS total FROM provider_settlements"),
		db.query(
			`SELECT ps.*, u.name AS provider_name, u.email AS provider_email
			 FROM provider_settlements ps
			 JOIN users u ON u.id = ps.provider_id
			 ORDER BY ps.created_at DESC, ps.id DESC
			 LIMIT $1 OFFSET $2`,
			[safeLimit, offset]
		),
	]);
	const totalItems = parseInt(countRes.rows[0]?.total || "0", 10);
	return {
		meta: {
			current_page: safePage,
			items_per_page: safeLimit,
			total_items: totalItems,
			total_pages: Math.ceil(totalItems / safeLimit),
			has_next_page: safePage * safeLimit < totalItems,
		},
		data: rowsRes.rows.map((r) => ({
			...formatSettlementRow(r),
			provider_name: r.provider_name,
			provider_email: r.provider_email,
		})),
	};
}

module.exports = {
	LedgerError,
	toPaise,
	parsePgBigInt,
	paiseToRupeeString,
	paiseToRupees,
	serializePaise,
	computeCommissionPaise,
	computeTargetCommissionReversal,
	bpsFromSettingValue,
	lockProvider,
	readCommissionRateSetting,
	ensureBookingSnapshot,
	recordOnlineCapture,
	recordBookingCompletion,
	recordProcessedRefund,
	recordDisputeCreated,
	recordDisputeWon,
	recordDisputeLost,
	createSimulatedSettlement,
	reverseSimulatedSettlement,
	getProviderLedgerSummary,
	getProviderMonthlyLedger,
	getProviderLedgerTransactions,
	getProviderSettlements,
	getAdminSettlementBalances,
	listAdminSettlements,
};
