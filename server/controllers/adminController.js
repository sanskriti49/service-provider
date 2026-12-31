const db = require("../config/db");
const { ensureSupportTable } = require("../routes/supportRoutes");
const { ensureChatReportsTable } = require("../utils/chatService");
const cache = require("../utils/cache");
const { singleFlight } = require("../utils/singleFlight");
const kycStorage = require("../services/kycStorage");
const { kycStatusSql } = require("../utils/kycStatus");
const financialLedger = require("../services/financialLedger");

function formatHourLabel(hour) {
	const h = parseInt(hour, 10);
	if (h === 0) return "12 AM";
	if (h === 12) return "12 PM";
	return h > 12 ? `${h - 12} PM` : `${h} AM`;
}

// A provider account without a providers row belongs to someone who never finished applying.
const providerStatusSql = "CASE WHEN p.user_id IS NULL THEN 'not_applied' ELSE COALESCE(p.status, 'approved') END";
const idCheckSql = "(p.kyc_status = 'pending' AND p.kyc_doc_front IS NOT NULL)";

// What the platform really kept, from the ledger. Jobs finished before the ledger existed have
// no exact fee, so they're reported on their own rather than guessed at today's rate.
async function feesEarned() {
	const [ledger, older] = await Promise.all([
		db.query("SELECT COALESCE(-SUM(amount_paise), 0) AS paise FROM provider_ledger_entries WHERE entry_type IN ('platform_commission', 'commission_reversal')"),
		db.query(`SELECT COUNT(*) AS jobs, COALESCE(SUM(b.price), 0) AS value FROM bookings b
			WHERE b.status = 'completed' AND NOT EXISTS (
				SELECT 1 FROM provider_ledger_entries e WHERE e.booking_id = b.booking_id AND e.entry_type = 'booking_earning')`),
	]);
	return {
		platform_commission: financialLedger.paiseToRupees(ledger.rows[0].paise),
		older_completed_jobs: Number(older.rows[0].jobs),
		older_completed_value: Number(older.rows[0].value),
	};
}

// These figures read every booking, so all admins share one copy for half a minute.
async function getOverviewStats(_req, res, next) {
	try {
		const cached = cache.get?.("admin_overview");
		if (cached) return res.json(cached);
		const overview = await singleFlight("admin_overview", computeOverview);
		cache.set?.("admin_overview", overview, 30000, { local: true });
		return res.json(overview);
	} catch (err) {
		next(err);
	}
}

async function computeOverview() {
	let commissionPct = 15;
	try {
		const settingsRes = await db.query(
			"SELECT value FROM platform_settings WHERE key = 'commission_rate'",
		);
		if (settingsRes.rows.length > 0 && Number.isFinite(parseFloat(settingsRes.rows[0].value?.percentage))) {
			commissionPct = parseFloat(settingsRes.rows[0].value.percentage); // 0 is a real choice
		}
	} catch (settingsErr) {
		console.warn("Could not load commission settings, using default 15%:", settingsErr.message);
	}

	const revQuery = `
		SELECT 
			COALESCE(SUM(CASE WHEN status = 'completed' THEN price ELSE 0 END), 0) AS total_gmv,
			COUNT(CASE WHEN status = 'completed' THEN 1 END) AS completed_count,
			COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending_count,
			COUNT(CASE WHEN status IN ('booked', 'confirmed', 'in_progress') THEN 1 END) AS active_count,
			COUNT(CASE WHEN status = 'cancelled' THEN 1 END) AS cancelled_count,
			COUNT(CASE WHEN status = 'no_show' THEN 1 END) AS no_show_count,
			COUNT(CASE WHEN status = 'expired' THEN 1 END) AS expired_count,
			COUNT(*) AS total_bookings
		FROM bookings
	`;
	const revRes = await db.query(revQuery);
	const revStats = revRes.rows[0] || {};
	const totalGmv = parseFloat(revStats.total_gmv || 0);
	const fees = await feesEarned();

	const userQuery = `
		SELECT 
			COUNT(CASE WHEN role = 'customer' THEN 1 END) AS customer_count,
			COUNT(CASE WHEN role = 'provider' THEN 1 END) AS total_provider_count
		FROM users
		WHERE deleted_at IS NULL
	`;
	const userRes = await db.query(userQuery);
	const userStats = userRes.rows[0] || {};

	const provStatusQuery = `
		SELECT
			COUNT(*) FILTER (WHERE p.status = 'approved') AS approved_count,
			COUNT(*) FILTER (WHERE p.status = 'pending') AS pending_count,
			COUNT(*) FILTER (WHERE ${idCheckSql}) AS id_check_count
		FROM providers p
		JOIN users u ON u.id = p.user_id
		WHERE u.role = 'provider' AND u.deleted_at IS NULL
	`;
	const provStatusStats = (await db.query(provStatusQuery)).rows[0] || {};

	const peakHoursQuery = `
		SELECT 
			EXTRACT(HOUR FROM start_time::time) AS hour_val,
			COUNT(*) AS count
		FROM bookings
		WHERE start_time IS NOT NULL
		GROUP BY hour_val
		ORDER BY hour_val ASC
	`;
	let peakHoursData = [];
	try {
		const peakRes = await db.query(peakHoursQuery);
		const hourCounts = {};
		peakRes.rows.forEach((r) => {
			const h = Math.floor(r.hour_val);
			hourCounts[h] = parseInt(r.count, 10) || 0;
		});

		for (let h = 7; h <= 22; h++) {
			peakHoursData.push({
				hour: h,
				label: formatHourLabel(h),
				bookings: hourCounts[h] || 0,
			});
		}
	} catch (peakErr) {
		console.warn("Peak hours unavailable:", peakErr.message);
		peakHoursData = []; // never invented figures: people make decisions on this page
	}

	const locationQuery = `
		SELECT 
			COALESCE(NULLIF(TRIM(u.location), ''), 'Not given') AS city,
			COUNT(b.booking_id) AS bookings,
			COALESCE(SUM(b.price) FILTER (WHERE b.status = 'completed'), 0) AS revenue
		FROM bookings b
		JOIN users u ON b.user_id = u.id
		GROUP BY city
		ORDER BY bookings DESC
		LIMIT 6
	`;
	let topLocations = [];
	try {
		const locRes = await db.query(locationQuery);
		topLocations = locRes.rows.map((r) => ({
			city: r.city,
			bookings: parseInt(r.bookings, 10) || 0,
			revenue: parseFloat(r.revenue || 0),
		}));
	} catch (locErr) {
		console.warn("Location breakdown unavailable:", locErr.message);
	}

	const statusDistribution = {
		completed: parseInt(revStats.completed_count, 10) || 0,
		pending: parseInt(revStats.pending_count, 10) || 0,
		active: parseInt(revStats.active_count, 10) || 0,
		cancelled: parseInt(revStats.cancelled_count, 10) || 0,
		no_show: parseInt(revStats.no_show_count, 10) || 0,
		expired: parseInt(revStats.expired_count, 10) || 0,
	};

	const dispCountRes = await db.query(
		"SELECT COUNT(*) AS count FROM disputes WHERE status IN ('opened', 'reviewing')",
	);
	const activeDisputesCount = parseInt(dispCountRes.rows[0].count, 10) || 0;

	await ensureSupportTable();
	const stRes = await db.query(
		"SELECT COUNT(*) AS count FROM support_tickets WHERE status IN ('open', 'in_progress')"
	);
	const openSupportTicketsCount = parseInt(stRes.rows[0].count, 10) || 0;

	await ensureChatReportsTable(db);
	const crRes = await db.query(
		"SELECT COUNT(*) AS count FROM chat_reports WHERE status IN ('pending', 'investigating')"
	);
	const pendingChatReportsCount = parseInt(crRes.rows[0].count, 10) || 0;

	return {
		success: true,
		overview: {
			total_gmv: totalGmv,
			...fees,
			commission_percentage: commissionPct,
			total_bookings: parseInt(revStats.total_bookings, 10) || 0,
			active_bookings: parseInt(revStats.active_count, 10) || 0,
			completed_bookings: parseInt(revStats.completed_count, 10) || 0,
			cancelled_bookings: parseInt(revStats.cancelled_count, 10) || 0,
			total_customers: parseInt(userStats.customer_count, 10) || 0,
			total_providers: parseInt(userStats.total_provider_count, 10) || 0,
			approved_providers: parseInt(provStatusStats.approved_count, 10) || 0,
			pending_approvals: parseInt(provStatusStats.pending_count, 10) || 0,
			pending_id_checks: parseInt(provStatusStats.id_check_count, 10) || 0,
			active_disputes: activeDisputesCount,
			open_support_tickets: openSupportTicketsCount,
			pending_chat_reports: pendingChatReportsCount,
		},
		status_distribution: statusDistribution,
		peak_hours: peakHoursData,
		top_locations: topLocations,
	};
}

async function getProviders(req, res, next) {
	try {
		const { status = "all", search = "" } = req.query;
		const page = Math.max(1, parseInt(req.query.page, 10) || 1);
		const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 15));
		const offset = (page - 1) * limit;

		const whereClauses = ["u.role = 'provider'", "u.deleted_at IS NULL"];
		const params = [];

		if (status === "id_check") {
			whereClauses.push(idCheckSql);
		} else if (status !== "all") {
			params.push(status);
			whereClauses.push(`${providerStatusSql} = $${params.length}`);
		}

		if (search.trim()) {
			params.push(`%${search.trim().toLowerCase()}%`);
			whereClauses.push(
				`(LOWER(u.name) LIKE $${params.length} OR LOWER(u.email) LIKE $${params.length} OR LOWER(u.phone) LIKE $${params.length} OR LOWER(u.custom_id) LIKE $${params.length} OR LOWER(u.location) LIKE $${params.length})`,
			);
		}

		const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(" AND ")}` : "";

		const countQuery = `
			SELECT COUNT(*) AS total
			FROM users u
			LEFT JOIN providers p ON u.id = p.user_id
			${whereSql}
		`;
		const countRes = await db.query(countQuery, params);
		const total = parseInt(countRes.rows[0]?.total || 0, 10);

		params.push(parseInt(limit, 10));
		const limitIdx = params.length;
		params.push(offset);
		const offsetIdx = params.length;

		const dataQuery = `
			SELECT 
				u.id AS user_id,
				u.name,
				u.email,
				u.phone,
				u.custom_id,
				u.location,
				u.photo,
				u.bio,
				u.created_at,
				${providerStatusSql} AS status,
				p.rating,
				(SELECT MIN(ps.price) FROM provider_services ps WHERE ps.provider_id = u.id) AS base_price,
				p.rejection_reason,
				p.approved_at,
				p.kyc_doc_type,
				p.kyc_doc_number,
				p.kyc_doc_front,
				p.kyc_doc_back,
				${kycStatusSql} AS kyc_status,
				COALESCE(p.is_verified, false) AS is_verified,
				p.verification_badge,
				p.verified_at,
				p.kyc_submitted_at,
				p.kyc_version,
				p.kyc_rejection_reason,
				(
					SELECT json_agg(json_build_object(
						'service_id', s.id,
						'name', s.name,
						'slug', s.slug,
						'price', ps.price,
						'price_unit', ps.price_unit
					))
					FROM provider_services ps
					JOIN services s ON ps.service_id = s.id
					WHERE ps.provider_id = u.id
				) AS services
			FROM users u
			LEFT JOIN providers p ON u.id = p.user_id
			${whereSql}
			ORDER BY 
				CASE WHEN p.status = 'pending' OR ${idCheckSql} THEN 0 ELSE 1 END,
				u.created_at DESC, u.id
			LIMIT $${limitIdx} OFFSET $${offsetIdx}
		`;

		const result = await db.query(dataQuery, params);

		res.json({
			success: true,
			data: result.rows.map(row => {
				for (const side of ['front', 'back']) {
					const field = `kyc_doc_${side}`;
					try { if (row[field]) kycStorage.assertKey(row[field], row.user_id); }
					catch { row[field] = null; }
				}
				return row;
			}),
			meta: {
				total,
				page: parseInt(page, 10),
				limit: parseInt(limit, 10),
				total_pages: Math.ceil(total / parseInt(limit, 10)) || 1,
			},
		});
	} catch (err) {
		next(err);
	}
}

async function updateProviderStatus(req, res, next) {
	try {
		const providerId = req.params.id;
		const { status } = req.body;
		const reason = typeof req.body.rejection_reason === "string" ? req.body.rejection_reason.trim() : "";

		const validStatuses = ["approved", "rejected", "suspended", "pending"];
		if (!validStatuses.includes(status)) {
			return res.status(400).json({ error: `Invalid status. Allowed: ${validStatuses.join(", ")}` });
		}
		const needsReason = status === "rejected" || status === "suspended";
		if (needsReason && (!reason || reason.length > 1000)) {
			return res.status(400).json({ error: "Give a reason (up to 1000 characters). The provider is told what it says." });
		}
		const rejection_reason = needsReason ? reason : null;

		const userRes = await db.query(
			"SELECT id, name, email FROM users WHERE (id::text = $1 OR custom_id = $1) AND role = 'provider' AND deleted_at IS NULL",
			[providerId],
		);
		if (userRes.rows.length === 0) {
			return res.status(404).json({ error: "Provider not found" });
		}
		const user = userRes.rows[0];

		const updated = await db.query(
			`UPDATE providers
			 SET status = $1::varchar,
			     rejection_reason = $2,
			     approved_at = (CASE WHEN $1::text = 'approved' THEN now() ELSE approved_at END),
			     -- Reinstating a provider brings back a check they had already passed.
			     is_verified = (CASE WHEN $1::text IN ('rejected', 'suspended') THEN FALSE WHEN $1::text = 'approved' AND kyc_status IN ('verified', 'approved') THEN TRUE ELSE is_verified END),
			     verification_badge = (CASE WHEN $1::text IN ('rejected', 'suspended') THEN NULL WHEN $1::text = 'approved' AND kyc_status IN ('verified', 'approved') THEN COALESCE(verification_badge, 'verified_pro') ELSE verification_badge END)
			 WHERE user_id = $3`,
			[status, rejection_reason, user.id],
		);
		if (!updated.rowCount) return res.status(409).json({ error: "This person hasn't sent an application yet, so there is nothing to decide." });

		const notificationTitle =
			status === "approved"
				? "Application Approved"
				: status === "rejected"
					? "Application Update"
					: "Account Status Update";

		const notificationMsg =
			status === "approved"
				? "Your provider application was approved. Identity verification is reviewed separately."
				: status === "rejected"
					? `Your application was not approved at this time. Reason: ${rejection_reason}`
				: status === "suspended"
					? `Your provider account has been suspended, so customers can't book you. Reason: ${rejection_reason}`
					: `Your provider account status has been updated to: ${status}.`;

		try {
			await db.query(
				`INSERT INTO notifications (user_id, title, message, type, data)
				 VALUES ($1, $2, $3, 'system', $4)`,
				[
					user.id,
					notificationTitle,
					notificationMsg,
					JSON.stringify({ status, rejection_reason }),
				],
			);
		} catch (notifErr) {
			console.warn("Could not dispatch provider status notification:", notifErr.message);
		}

		cache.delPattern("provider");

		res.json({
			success: true,
			message: `Provider status updated to ${status}`,
			provider_id: user.id,
			status,
		});
	} catch (err) {
		next(err);
	}
}

async function updateProviderKyc(req, res, next) {
	try {
		const providerId = req.params.id;
		const { kyc_status, rejection_reason = null, kyc_version, revoke = false } = req.body;

		const validKycStatuses = ["verified", "rejected"];
		if (!validKycStatuses.includes(kyc_status)) {
			return res.status(400).json({ error: `Invalid kyc_status. Allowed: ${validKycStatuses.join(", ")}` });
		}
		if (!Number.isInteger(kyc_version) || kyc_version < 0) return res.status(400).json({ error: "A submitted document version is required" });
		if (kyc_status === "rejected" && (typeof rejection_reason !== "string" || !rejection_reason.trim() || rejection_reason.length > 1000)) return res.status(400).json({ error: "Provide a rejection reason (up to 1000 characters)" });

		const userRes = await db.query(
			"SELECT id, name, email FROM users WHERE (id::text = $1 OR custom_id = $1) AND role = 'provider' AND deleted_at IS NULL",
			[providerId],
		);
		if (userRes.rows.length === 0) {
			return res.status(404).json({ error: "Provider not found" });
		}
		const user = userRes.rows[0];
		const { rows: [current] } = await db.query("SELECT kyc_doc_front, kyc_doc_back, kyc_version, kyc_status, is_verified FROM providers WHERE user_id=$1", [user.id]);
		const isVerified = kyc_status === "verified";
		// Asked for by name, so rejecting from an out-of-date page can't undo a colleague's approval.
		const revoking = revoke === true && !isVerified && Boolean(current?.is_verified) && current.kyc_status !== "pending";
		if (!current || current.kyc_version !== kyc_version || (current.kyc_status !== "pending" && !revoking) || (revoke === true && !revoking)) return res.status(409).json({ error: "The submission changed. Refresh before reviewing." });
		if (!revoking && !current.kyc_doc_front) return res.status(409).json({ error: "This provider hasn't sent any documents yet." });
		// Only approval depends on the files. A rejection must still work when they are gone,
		// because that is how the provider gets to send them again.
		if (isVerified) {
			try {
				for (const key of [current.kyc_doc_front, current.kyc_doc_back].filter(Boolean)) {
					if (!(await kycStorage.documentExists(key, user.id))) return res.status(409).json({ error: "The submitted documents are unavailable. Reject them so the provider can send new ones." });
				}
			} catch (error) {
				if (error.message === "Invalid document reference") return res.status(409).json({ error: "These documents are in an old format. Reject them so the provider can send new ones." });
				return res.status(503).json({ error: "Private document storage is unavailable. Please try again later." });
			}
		}

		const badge = isVerified ? "verified_pro" : null;

		const client = await db.connect();
		let review;
		try {
			await client.query('BEGIN');
			review = await client.query(
			`UPDATE providers
			 SET kyc_status = $1::varchar,
			     is_verified = $2::boolean,
			     verification_badge = $3,
			     verified_at = (CASE WHEN $2::boolean THEN now() ELSE NULL END),
			     kyc_rejection_reason = (CASE WHEN $1::text = 'rejected' THEN $4 ELSE NULL END),
			     kyc_reviewed_by = $7, kyc_reviewed_at = now(),
			     -- The history keeps one decision per version, so taking a mark away starts a new one.
			     kyc_version = kyc_version + $9::int
			 WHERE user_id = $5 AND kyc_version = $6 AND kyc_status = $8 RETURNING kyc_version`,
			[kyc_status, isVerified, badge, isVerified ? null : rejection_reason.trim(), user.id, kyc_version, req.user.id, current.kyc_status, revoking ? 1 : 0],
			);
			if (!review.rows.length) { await client.query('ROLLBACK'); return res.status(409).json({ error: "The submission changed. Refresh before reviewing." }); }
			await client.query('INSERT INTO kyc_review_events(provider_id, submission_version, reviewer_id, decision, reason) VALUES ($1,$2,$3,$4,$5)', [user.id, review.rows[0].kyc_version, req.user.id, kyc_status, isVerified ? null : rejection_reason.trim()]);
			await client.query('COMMIT');
		} catch (error) { await client.query('ROLLBACK'); throw error; }
		finally { client.release(); }

		const title = isVerified ? "Your ID is verified" : "Update on your ID check";
		const msg = isVerified
			? "We checked your ID document. Customers now see an ID verified mark on your profile."
			: revoking
			? `Your ID verified mark was removed. Reason: ${rejection_reason} You can send a new document from your dashboard.`
			: `We couldn't accept your ID document. Reason: ${rejection_reason} You can send a new one from your dashboard.`;

		try {
			await db.query(
				`INSERT INTO notifications (user_id, title, message, type, data)
				 VALUES ($1, $2, $3, 'system', $4)`,
				[user.id, title, msg, JSON.stringify({ kyc_status, is_verified: isVerified })],
			);
		} catch (notifErr) {
			console.warn("Could not dispatch KYC status notification:", notifErr.message);
		}

		cache.delPattern("provider");

		res.json({
			success: true,
			message: `Provider KYC updated to ${kyc_status}`,
			provider_id: user.id,
			kyc_status,
			kyc_version: review.rows[0].kyc_version,
			is_verified: isVerified,
			verification_badge: badge,
		});
	} catch (err) {
		next(err);
	}
}

async function getDisputes(req, res, next) {
	try {
		const { status = "all" } = req.query;
		const page = Math.max(1, parseInt(req.query.page, 10) || 1);
		const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
		const offset = (page - 1) * limit;

		const whereClauses = [];
		const params = [];

		if (status === "active") {
			whereClauses.push("d.status IN ('opened', 'reviewing')");
		} else if (status !== "all") {
			params.push(status);
			whereClauses.push(`d.status = $${params.length}`);
		}

		const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(" AND ")}` : "";

		const countRes = await db.query(
			`SELECT COUNT(*) AS total FROM disputes d ${whereSql}`,
			params,
		);
		const total = parseInt(countRes.rows[0]?.total || 0, 10);

		params.push(parseInt(limit, 10));
		const limitIdx = params.length;
		params.push(offset);
		const offsetIdx = params.length;

		const query = `
			SELECT 
				d.id AS dispute_id,
				d.reason,
				d.details,
				d.status,
				d.refund_amount,
				d.gateway_dispute_id,
				d.resolution_notes,
				d.resolved_at,
				d.created_at,
				b.booking_id,
				b.date AS booking_date,
				b.start_time,
				b.price AS booking_price,
				b.status AS booking_status,
				b.payment_status,
				b.payment_method,
				c.id AS customer_id,
				c.name AS customer_name,
				c.email AS customer_email,
				c.phone AS customer_phone,
				p.id AS provider_id,
				p.name AS provider_name,
				p.email AS provider_email,
				p.phone AS provider_phone,
				s.name AS service_name
			FROM disputes d
			JOIN bookings b ON d.booking_id = b.booking_id
			JOIN users c ON d.raised_by = c.id
			JOIN users p ON d.provider_id = p.id
			LEFT JOIN services s ON b.service_id = s.id
			${whereSql}
			ORDER BY 
				CASE WHEN d.status IN ('opened', 'reviewing') THEN 0 ELSE 1 END,
				d.created_at DESC, d.id
			LIMIT $${limitIdx} OFFSET $${offsetIdx}
		`;

		const result = await db.query(query, params);

		res.json({
			success: true,
			data: result.rows,
			meta: {
				total,
				page: parseInt(page, 10),
				limit: parseInt(limit, 10),
				total_pages: Math.ceil(total / parseInt(limit, 10)) || 1,
			},
		});
	} catch (err) {
		next(err);
	}
}

async function createDispute(req, res, next) {
	try {
		const { booking_id, reason, details } = req.body;
		const userId = req.user.id;

		if (!booking_id || !reason) {
			return res.status(400).json({ error: "booking_id and reason are required" });
		}

		const bRes = await db.query(
			"SELECT booking_id, user_id, provider_id FROM bookings WHERE booking_id = $1",
			[booking_id],
		);
		if (bRes.rows.length === 0) {
			return res.status(404).json({ error: "Booking not found" });
		}
		const b = bRes.rows[0];

		const raisedBy = req.user.role === "admin" ? b.user_id : userId;

		const insertRes = await db.query(
			`INSERT INTO disputes (booking_id, raised_by, provider_id, reason, details, status)
			 VALUES ($1, $2, $3, $4, $5, 'opened')
			 RETURNING *`,
			[booking_id, raisedBy, b.provider_id, reason, details || null],
		);

		res.status(201).json({
			success: true,
			dispute: insertRes.rows[0],
		});
	} catch (err) {
		next(err);
	}
}

async function resolveDispute(req, res, next) {
    const { BookingError, lockBooking, terminal, assertTransition } = require("../utils/bookingLifecycle");
    const { paymentService } = require("./bookingController");
    const eventQueue = require("../utils/eventQueue");
    const amount = Number(req.body.refund_amount || 0);
    if (!["resolved", "rejected"].includes(req.body.status) || !Number.isFinite(amount) || amount < 0 || !/^\d+(?:\.\d{1,2})?$/.test(String(req.body.refund_amount || 0)) || (req.body.status === "rejected" && amount > 0)) return res.status(400).json({ error: "Invalid dispute status or refund amount" });
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const found = await client.query("SELECT booking_id FROM disputes WHERE id=$1", [req.params.id]);
        if (!found.rows.length) throw new BookingError(404, "Dispute not found");
        const booking = await lockBooking(client, found.rows[0].booking_id);
        const locked = await client.query("SELECT * FROM disputes WHERE id=$1 FOR UPDATE", [req.params.id]);
        const dispute = locked.rows[0];
        if (!["opened", "reviewing"].includes(dispute.status)) throw new BookingError(409, "Dispute already resolved");
        if (amount > 0) {
            await paymentService.requestRefund(client, booking, Number(financialLedger.toPaise(req.body.refund_amount || 0)), `dispute:${dispute.id}`);
            if (!terminal.has(booking.status)) {
                assertTransition(booking, { role: "admin", id: req.user.id }, "cancelled");
                await client.query("UPDATE bookings SET status='cancelled', action_by='admin', updated_at=NOW() WHERE booking_id=$1", [booking.booking_id]);
                const contacts = await client.query("SELECT email FROM users WHERE id IN ($1,$2)", [booking.user_id, booking.provider_id]);
                for (const contact of contacts.rows) {
                    await eventQueue.publish("SEND_EMAIL", {
                        email: contact.email,
                        subject: "TaskGenie booking cancelled",
                        message: `Booking ${booking.booking_id} was cancelled following dispute resolution. Payment status: refund_pending.`,
                    }, { client });
                }
            }
        }
        await client.query("UPDATE disputes SET status=$1,refund_amount=$2,resolution_notes=$3,resolved_by=$4,resolved_at=NOW() WHERE id=$5", [req.body.status, amount, req.body.resolution_notes || "", req.user.id, dispute.id]);
        await client.query("COMMIT");
        res.json({ success: true, message: "Dispute resolved; any refund is pending gateway confirmation", refund_pending: amount > 0 });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        if (error.status) return res.status(error.status).json({ error: error.message });
        next(error);
    } finally { client.release(); }
}

async function getSettings(req, res, next) {
	try {
		const result = await db.query("SELECT key, value, updated_at FROM platform_settings");
		const settings = {};
		result.rows.forEach((r) => {
			settings[r.key] = r.value;
		});

		if (!settings.commission_rate) {
			settings.commission_rate = { percentage: 15, min_fee: 50 };
		}
		if (!settings.cancellation_fee) {
			settings.cancellation_fee = { customer_fee: 100, provider_penalty: 150 };
		}

		res.json({ success: true, settings });
	} catch (err) {
		next(err);
	}
}

async function updateSettings(req, res, next) {
	try {
		const { commission_rate, cancellation_fee } = req.body;
		const amount = (value, max) => (/^\d+(\.\d{1,2})?$/.test(String(value ?? "").trim()) && Number(value) <= max ? Number(value) : null);

		// Everything is checked before anything is saved, so a refused change leaves nothing behind.
		let commission, cancellation;
		if (commission_rate) {
			commission = { percentage: amount(commission_rate.percentage, 100), min_fee: amount(commission_rate.min_fee, 100000) };
			if (commission.percentage === null) {
				return res.status(400).json({ error: "Commission percentage must be between 0 and 100, with up to two decimals" });
			}
			if (commission.min_fee === null) return res.status(400).json({ error: "The smallest fee must be an amount in rupees, 0 or more" });
		}
		if (cancellation_fee) {
			cancellation = { customer_fee: amount(cancellation_fee.customer_fee, 100000), provider_penalty: amount(cancellation_fee.provider_penalty, 100000) };
			if (Object.values(cancellation).includes(null)) return res.status(400).json({ error: "Cancellation fees must be amounts in rupees, 0 or more" });
		}

		if (commission) {
			await db.query(
				`INSERT INTO platform_settings (key, value, updated_at)
				 VALUES ('commission_rate', $1, now())
				 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
				[JSON.stringify(commission)],
			);
		}

		if (cancellation) {
			await db.query(
				`INSERT INTO platform_settings (key, value, updated_at)
				 VALUES ('cancellation_fee', $1, now())
				 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
				[JSON.stringify(cancellation)],
			);
		}

		res.json({ success: true, message: "Platform settings updated successfully" });
	} catch (err) {
		next(err);
	}
}


// Newest first. The cursor is the last id seen, so rows added meanwhile can't shift a page.
async function getAuditLog(req, res) {
	const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
	const before = /^\d{1,18}$/.test(req.query.before || "") ? req.query.before : null;
	const { rows } = await db.query(
		`SELECT a.id, a.actor_id, u.name AS actor_name, a.method, a.path, a.payload, a.request_id, a.status_code, a.created_at
		 FROM admin_audit_log a LEFT JOIN users u ON u.id = a.actor_id
		 WHERE $1::bigint IS NULL OR a.id < $1 ORDER BY a.id DESC LIMIT $2`, [before, limit + 1]);
	const entries = rows.slice(0, limit);
	res.json({ entries, next_cursor: rows.length > limit ? entries.at(-1).id : null });
}

async function getAdmins(req, res, next) {
	try {
		const resUsers = await db.query(
			"SELECT id, name, email, photo FROM users WHERE role = 'admin' AND deleted_at IS NULL ORDER BY name ASC"
		);
		res.json({ success: true, admins: resUsers.rows });
	} catch (err) {
		next(err);
	}
}

async function getSupportTickets(req, res, next) {
	try {
		await ensureSupportTable();
		const {
			status = "all",
			priority = "all",
			category = "all",
			assigned_to = "all",
			search = "",
			page = 1,
			limit = 20,
		} = req.query;

		const pageNum = Math.max(1, parseInt(page, 10) || 1);
		const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
		const offset = (pageNum - 1) * limitNum;

		const conditions = [];
		const values = [];

		if (status && status !== "all") {
			values.push(status);
			conditions.push(`st.status = $${values.length}`);
		}
		if (priority && priority !== "all") {
			values.push(priority);
			conditions.push(`st.priority = $${values.length}`);
		}
		if (category && category !== "all") {
			values.push(category);
			conditions.push(`st.category = $${values.length}`);
		}
		if (assigned_to && assigned_to !== "all") {
			if (assigned_to === "unassigned") {
				conditions.push("st.assigned_to IS NULL");
			} else if (assigned_to === "me") {
				values.push(req.user.id);
				conditions.push(`st.assigned_to = $${values.length}`);
			} else {
				values.push(assigned_to);
				conditions.push(`st.assigned_to = $${values.length}`);
			}
		}
		if (search && search.trim()) {
			values.push(`%${search.trim().toLowerCase()}%`);
			conditions.push(
				`(LOWER(st.ticket_number) LIKE $${values.length} OR LOWER(st.name) LIKE $${values.length} OR LOWER(st.email) LIKE $${values.length} OR LOWER(st.subject) LIKE $${values.length} OR LOWER(st.message) LIKE $${values.length})`
			);
		}

		const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

		const countRes = await db.query(
			`SELECT COUNT(*) AS total FROM support_tickets st ${whereClause}`,
			values
		);
		const total = parseInt(countRes.rows[0].total, 10) || 0;

		const countsRes = await db.query(`
			SELECT 
				COUNT(*) AS all_count,
				COUNT(CASE WHEN status = 'open' THEN 1 END) AS open_count,
				COUNT(CASE WHEN status = 'in_progress' THEN 1 END) AS in_progress_count,
				COUNT(CASE WHEN status = 'resolved' THEN 1 END) AS resolved_count,
				COUNT(CASE WHEN status = 'closed' THEN 1 END) AS closed_count,
				COUNT(CASE WHEN assigned_to IS NULL AND status IN ('open', 'in_progress') THEN 1 END) AS unassigned_count
			FROM support_tickets
		`);
		const counts = {
			all: parseInt(countsRes.rows[0].all_count, 10) || 0,
			open: parseInt(countsRes.rows[0].open_count, 10) || 0,
			in_progress: parseInt(countsRes.rows[0].in_progress_count, 10) || 0,
			resolved: parseInt(countsRes.rows[0].resolved_count, 10) || 0,
			closed: parseInt(countsRes.rows[0].closed_count, 10) || 0,
			unassigned: parseInt(countsRes.rows[0].unassigned_count, 10) || 0,
		};

		const dataValues = [...values, limitNum, offset];
		const dataQuery = `
			SELECT 
				st.*,
				au.name AS assigned_to_name,
				au.email AS assigned_to_email,
				ru.name AS resolved_by_name,
				(SELECT COUNT(*) FROM support_ticket_replies WHERE ticket_id = st.id) AS reply_count
			FROM support_tickets st
			LEFT JOIN users au ON st.assigned_to = au.id
			LEFT JOIN users ru ON st.resolved_by = ru.id
			${whereClause}
			ORDER BY 
				CASE WHEN st.status = 'open' THEN 1 WHEN st.status = 'in_progress' THEN 2 ELSE 3 END,
				CASE WHEN st.priority = 'urgent' THEN 1 WHEN st.priority = 'high' THEN 2 ELSE 3 END,
				st.created_at DESC
			LIMIT $${dataValues.length - 1} OFFSET $${dataValues.length}
		`;
		const dataRes = await db.query(dataQuery, dataValues);

		res.json({
			success: true,
			tickets: dataRes.rows,
			counts,
			pagination: {
				total,
				page: pageNum,
				limit: limitNum,
				pages: Math.ceil(total / limitNum) || 1,
			},
		});
	} catch (err) {
		next(err);
	}
}

async function getSupportTicketById(req, res, next) {
	try {
		await ensureSupportTable();
		const { id } = req.params;
		let query;
		let val;
		if (/^\d+$/.test(id)) {
			query = `
				SELECT st.*, au.name AS assigned_to_name, au.email AS assigned_to_email, ru.name AS resolved_by_name
				FROM support_tickets st
				LEFT JOIN users au ON st.assigned_to = au.id
				LEFT JOIN users ru ON st.resolved_by = ru.id
				WHERE st.id = $1
			`;
			val = [parseInt(id, 10)];
		} else {
			query = `
				SELECT st.*, au.name AS assigned_to_name, au.email AS assigned_to_email, ru.name AS resolved_by_name
				FROM support_tickets st
				LEFT JOIN users au ON st.assigned_to = au.id
				LEFT JOIN users ru ON st.resolved_by = ru.id
				WHERE st.ticket_number = $1
			`;
			val = [id];
		}

		const ticketRes = await db.query(query, val);
		if (!ticketRes.rows.length) {
			return res.status(404).json({ error: "Support ticket not found" });
		}
		const ticket = ticketRes.rows[0];

		const repliesRes = await db.query(
			`SELECT r.*, u.photo AS sender_photo, u.role AS sender_user_role
			 FROM support_ticket_replies r
			 LEFT JOIN users u ON r.sender_id = u.id
			 WHERE r.ticket_id = $1
			 ORDER BY r.created_at ASC`,
			[ticket.id]
		);

		res.json({
			success: true,
			ticket,
			replies: repliesRes.rows,
		});
	} catch (err) {
		next(err);
	}
}

async function assignSupportTicket(req, res, next) {
	try {
		await ensureSupportTable();
		const { id } = req.params;
		let { assigned_to } = req.body;

		if (assigned_to === "me") {
			assigned_to = req.user.id;
		} else if (assigned_to === "" || assigned_to === null || assigned_to === "unassigned") {
			assigned_to = null;
		}

		let assigneeName = "Unassigned";
		if (assigned_to) {
			const adminCheck = await db.query(
				"SELECT id, name, email FROM users WHERE id = $1 AND role = 'admin' AND deleted_at IS NULL",
				[assigned_to]
			);
			if (!adminCheck.rows.length) {
				return res.status(400).json({ error: "Tickets can only be assigned to administrator staff." });
			}
			assigneeName = adminCheck.rows[0].name;
		}

		const ticketCheck = await db.query(
			/^\d+$/.test(id)
				? "SELECT * FROM support_tickets WHERE id = $1"
				: "SELECT * FROM support_tickets WHERE ticket_number = $1",
			[/^\d+$/.test(id) ? parseInt(id, 10) : id]
		);
		if (!ticketCheck.rows.length) {
			return res.status(404).json({ error: "Support ticket not found" });
		}
		const ticket = ticketCheck.rows[0];

		const newStatus = assigned_to && ticket.status === "open" ? "in_progress" : ticket.status;

		await db.query(
			`UPDATE support_tickets
			 SET assigned_to = $1, status = $2, updated_at = NOW()
			 WHERE id = $3`,
			[assigned_to, newStatus, ticket.id]
		);

		await db.query(
			`INSERT INTO support_ticket_replies (ticket_id, sender_id, sender_name, sender_role, message, is_internal)
			 VALUES ($1, $2, $3, 'admin', $4, true)`,
			[
				ticket.id,
				req.user.id,
				req.user.name || "Admin Staff",
				`Ticket assigned to ${assigneeName} by ${req.user.name || "Admin"}.`,
			]
		);

		const fullTicketRes = await db.query(
			`SELECT st.*, au.name AS assigned_to_name, au.email AS assigned_to_email, ru.name AS resolved_by_name
			 FROM support_tickets st
			 LEFT JOIN users au ON st.assigned_to = au.id
			 LEFT JOIN users ru ON st.resolved_by = ru.id
			 WHERE st.id = $1`,
			[ticket.id]
		);

		res.json({
			success: true,
			ticket: fullTicketRes.rows[0],
			message: `Ticket assigned to ${assigneeName}`,
		});
	} catch (err) {
		next(err);
	}
}

async function replySupportTicket(req, res, next) {
	try {
		await ensureSupportTable();
		const { id } = req.params;
		const { message, is_internal = false, status } = req.body;

		if (!message || typeof message !== "string" || !message.trim()) {
			return res.status(400).json({ error: "Reply message cannot be empty" });
		}

		const ticketCheck = await db.query(
			/^\d+$/.test(id)
				? "SELECT * FROM support_tickets WHERE id = $1"
				: "SELECT * FROM support_tickets WHERE ticket_number = $1",
			[/^\d+$/.test(id) ? parseInt(id, 10) : id]
		);
		if (!ticketCheck.rows.length) {
			return res.status(404).json({ error: "Support ticket not found" });
		}
		const ticket = ticketCheck.rows[0];

		const insertReply = await db.query(
			`INSERT INTO support_ticket_replies (ticket_id, sender_id, sender_name, sender_role, message, is_internal)
			 VALUES ($1, $2, $3, 'admin', $4, $5)
			 RETURNING *`,
			[
				ticket.id,
				req.user.id,
				req.user.name || "Support Staff",
				message.trim(),
				Boolean(is_internal),
			]
		);

		let updatedTicket = ticket;
		if (status && ["open", "in_progress", "resolved", "closed"].includes(status)) {
			const isResolving = status === "resolved" || status === "closed";
			const upRes = await db.query(
				`UPDATE support_tickets
				 SET status = $1,
				     resolved_at = (CASE WHEN $2 THEN NOW() ELSE NULL END),
				     resolved_by = (CASE WHEN $2 THEN $3::uuid ELSE NULL END),
				     updated_at = NOW()
				 WHERE id = $4
				 RETURNING *`,
				[status, isResolving, req.user.id, ticket.id]
			);
			updatedTicket = upRes.rows[0];
		} else {
			await db.query("UPDATE support_tickets SET updated_at = NOW() WHERE id = $1", [ticket.id]);
		}

		if (!is_internal && ticket.user_id) {
			try {
				await db.query(
					`INSERT INTO notifications (user_id, title, message, type, data)
					 VALUES ($1, $2, $3, 'support', $4)`,
					[
						ticket.user_id,
						"💬 Support Ticket Response",
						`Support staff replied to ticket #${ticket.ticket_number}: "${ticket.subject}"`,
						JSON.stringify({ ticket_number: ticket.ticket_number, ticket_id: ticket.id }),
					]
				);
			} catch (notifErr) {
				console.warn("Could not dispatch customer ticket reply notification:", notifErr.message);
			}
		}

		res.json({
			success: true,
			reply: insertReply.rows[0],
			ticket: updatedTicket,
			message: is_internal ? "Internal note added" : "Reply sent to customer",
		});
	} catch (err) {
		next(err);
	}
}

async function resolveSupportTicket(req, res, next) {
	try {
		await ensureSupportTable();
		const { id } = req.params;
		const { status = "resolved", resolution_notes = "" } = req.body;

		if (!["open", "in_progress", "resolved", "closed"].includes(status)) {
			return res.status(400).json({ error: "Invalid status" });
		}

		const ticketCheck = await db.query(
			/^\d+$/.test(id)
				? "SELECT * FROM support_tickets WHERE id = $1"
				: "SELECT * FROM support_tickets WHERE ticket_number = $1",
			[/^\d+$/.test(id) ? parseInt(id, 10) : id]
		);
		if (!ticketCheck.rows.length) {
			return res.status(404).json({ error: "Support ticket not found" });
		}
		const ticket = ticketCheck.rows[0];

		const isResolved = status === "resolved" || status === "closed";

		const updateRes = await db.query(
			`UPDATE support_tickets
			 SET status = $1,
			     resolution_notes = COALESCE($2, resolution_notes),
			     resolved_at = (CASE WHEN $3 THEN NOW() ELSE NULL END),
			     resolved_by = (CASE WHEN $3 THEN $4::uuid ELSE NULL END),
			     updated_at = NOW()
			 WHERE id = $5
			 RETURNING *`,
			[status, resolution_notes.trim() || null, isResolved, req.user.id, ticket.id]
		);

		const logMsg = isResolved
			? `Ticket marked as ${status} by ${req.user.name || "Admin"}.${resolution_notes ? ` Resolution notes: ${resolution_notes.trim()}` : ""}`
			: `Ticket reopened to ${status} by ${req.user.name || "Admin"}.`;

		await db.query(
			`INSERT INTO support_ticket_replies (ticket_id, sender_id, sender_name, sender_role, message, is_internal)
			 VALUES ($1, $2, $3, 'admin', $4, true)`,
			[ticket.id, req.user.id, req.user.name || "Admin", logMsg]
		);

		if (isResolved && ticket.user_id) {
			try {
				await db.query(
					`INSERT INTO notifications (user_id, title, message, type, data)
					 VALUES ($1, $2, $3, 'support', $4)`,
					[
						ticket.user_id,
						"✅ Support Ticket Resolved",
						`Your support ticket #${ticket.ticket_number} has been marked as ${status}.${resolution_notes ? ` Notes: ${resolution_notes}` : ""}`,
						JSON.stringify({ ticket_number: ticket.ticket_number, status }),
					]
				);
			} catch (notifErr) {
				console.warn("Could not dispatch ticket resolution notification:", notifErr.message);
			}
		}

		res.json({
			success: true,
			ticket: updateRes.rows[0],
			message: `Ticket successfully updated to ${status}`,
		});
	} catch (err) {
		next(err);
	}
}

async function getModerationReports(req, res, next) {
	try {
		await ensureChatReportsTable(db);
		const {
			status = "all",
			reason = "all",
			assigned_to = "all",
			search = "",
			page = 1,
			limit = 20,
		} = req.query;

		const pageNum = Math.max(1, parseInt(page, 10) || 1);
		const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
		const offset = (pageNum - 1) * limitNum;

		const conditions = [];
		const values = [];

		if (status && status !== "all") {
			values.push(status);
			conditions.push(`cr.status = $${values.length}`);
		}
		if (reason && reason !== "all") {
			values.push(reason);
			conditions.push(`cr.reason = $${values.length}`);
		}
		if (assigned_to && assigned_to !== "all") {
			if (assigned_to === "unassigned") {
				conditions.push("cr.assigned_to IS NULL");
			} else if (assigned_to === "me") {
				values.push(req.user.id);
				conditions.push(`cr.assigned_to = $${values.length}`);
			} else {
				values.push(assigned_to);
				conditions.push(`cr.assigned_to = $${values.length}`);
			}
		}
		if (search && search.trim()) {
			values.push(`%${search.trim().toLowerCase()}%`);
			conditions.push(
				`(LOWER(cr.reason) LIKE $${values.length} OR LOWER(COALESCE(cr.details, '')) LIKE $${values.length} OR LOWER(rep.name) LIKE $${values.length} OR LOWER(rep.email) LIKE $${values.length} OR LOWER(tar.name) LIKE $${values.length} OR LOWER(tar.email) LIKE $${values.length} OR LOWER(cr.booking_id::text) LIKE $${values.length})`
			);
		}

		const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

		const countRes = await db.query(
			`SELECT COUNT(*) AS total
			 FROM chat_reports cr
			 JOIN users rep ON cr.reporter_id = rep.id
			 JOIN users tar ON cr.reported_user_id = tar.id
			 ${whereClause}`,
			values
		);
		const total = parseInt(countRes.rows[0].total, 10) || 0;

		const countsRes = await db.query(`
			SELECT 
				COUNT(*) AS all_count,
				COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending_count,
				COUNT(CASE WHEN status = 'investigating' THEN 1 END) AS investigating_count,
				COUNT(CASE WHEN status = 'actioned' THEN 1 END) AS actioned_count,
				COUNT(CASE WHEN status = 'dismissed' THEN 1 END) AS dismissed_count,
				COUNT(CASE WHEN assigned_to IS NULL AND status IN ('pending', 'investigating') THEN 1 END) AS unassigned_count
			FROM chat_reports
		`);
		const counts = {
			all: parseInt(countsRes.rows[0].all_count, 10) || 0,
			pending: parseInt(countsRes.rows[0].pending_count, 10) || 0,
			investigating: parseInt(countsRes.rows[0].investigating_count, 10) || 0,
			actioned: parseInt(countsRes.rows[0].actioned_count, 10) || 0,
			dismissed: parseInt(countsRes.rows[0].dismissed_count, 10) || 0,
			unassigned: parseInt(countsRes.rows[0].unassigned_count, 10) || 0,
		};

		const dataValues = [...values, limitNum, offset];
		const dataQuery = `
			SELECT 
				cr.*,
				rep.name AS reporter_name,
				rep.email AS reporter_email,
				rep.role AS reporter_role,
				tar.name AS reported_name,
				tar.email AS reported_email,
				tar.role AS reported_role,
				tar.custom_id AS reported_custom_id,
				b.status AS booking_status,
				b.price AS booking_price,
				au.name AS assigned_to_name,
				au.email AS assigned_to_email,
				ru.name AS resolved_by_name
			FROM chat_reports cr
			JOIN users rep ON cr.reporter_id = rep.id
			JOIN users tar ON cr.reported_user_id = tar.id
			LEFT JOIN bookings b ON cr.booking_id = b.booking_id
			LEFT JOIN users au ON cr.assigned_to = au.id
			LEFT JOIN users ru ON cr.resolved_by = ru.id
			${whereClause}
			ORDER BY 
				CASE WHEN cr.status = 'pending' THEN 1 WHEN cr.status = 'investigating' THEN 2 ELSE 3 END,
				cr.created_at DESC
			LIMIT $${dataValues.length - 1} OFFSET $${dataValues.length}
		`;
		const dataRes = await db.query(dataQuery, dataValues);

		res.json({
			success: true,
			reports: dataRes.rows,
			counts,
			pagination: {
				total,
				page: pageNum,
				limit: limitNum,
				pages: Math.ceil(total / limitNum) || 1,
			},
		});
	} catch (err) {
		next(err);
	}
}

async function getModerationReportById(req, res, next) {
	try {
		await ensureChatReportsTable(db);
		const { id } = req.params;

		const repRes = await db.query(
			`SELECT 
				cr.*,
				rep.name AS reporter_name,
				rep.email AS reporter_email,
				rep.role AS reporter_role,
				tar.name AS reported_name,
				tar.email AS reported_email,
				tar.role AS reported_role,
				tar.custom_id AS reported_custom_id,
				p.status AS reported_provider_status,
				b.status AS booking_status,
				b.price AS booking_price,
				b.service_id,
				s.name AS service_name,
				au.name AS assigned_to_name,
				au.email AS assigned_to_email,
				ru.name AS resolved_by_name
			FROM chat_reports cr
			JOIN users rep ON cr.reporter_id = rep.id
			JOIN users tar ON cr.reported_user_id = tar.id
			LEFT JOIN providers p ON tar.id = p.user_id
			LEFT JOIN bookings b ON cr.booking_id = b.booking_id
			LEFT JOIN services s ON b.service_id = s.id
			LEFT JOIN users au ON cr.assigned_to = au.id
			LEFT JOIN users ru ON cr.resolved_by = ru.id
			WHERE cr.id = $1`,
			[id]
		);

		if (!repRes.rows.length) {
			return res.status(404).json({ error: "Moderation report not found" });
		}
		const report = repRes.rows[0];

		let chatMessages = [];
		try {
			if (report.message_id) {
				const mid = String(report.message_id);
				const chatRes = await db.query(
					`(SELECT cm.id, cm.booking_id, cm.sender_id, cm.body, cm.body AS message, cm.created_at, cm.read_at,
					         u.name AS sender_name, u.role AS sender_role
					  FROM chat_messages cm
					  JOIN users u ON cm.sender_id = u.id
					  WHERE cm.booking_id = $1 AND cm.id <= $2
					  ORDER BY cm.id DESC
					  LIMIT 35)
					 UNION ALL
					 (SELECT cm.id, cm.booking_id, cm.sender_id, cm.body, cm.body AS message, cm.created_at, cm.read_at,
					         u.name AS sender_name, u.role AS sender_role
					  FROM chat_messages cm
					  JOIN users u ON cm.sender_id = u.id
					  WHERE cm.booking_id = $1 AND cm.id > $2
					  ORDER BY cm.id ASC
					  LIMIT 35)
					 ORDER BY id ASC`,
					[report.booking_id, mid]
				);
				chatMessages = chatRes.rows;
			} else {
				const chatRes = await db.query(
					`SELECT cm.id, cm.booking_id, cm.sender_id, cm.body, cm.body AS message, cm.created_at, cm.read_at,
					        u.name AS sender_name, u.role AS sender_role
					 FROM (
					     SELECT * FROM chat_messages
					     WHERE booking_id = $1
					     ORDER BY id DESC
					     LIMIT 80
					 ) cm
					 JOIN users u ON cm.sender_id = u.id
					 ORDER BY cm.id ASC`,
					[report.booking_id]
				);
				chatMessages = chatRes.rows;
			}
		} catch (chatErr) {
			console.warn("Could not load chat messages for report context:", chatErr.message);
		}

		res.json({
			success: true,
			report,
			messages: chatMessages,
		});
	} catch (err) {
		next(err);
	}
}

async function assignModerationReport(req, res, next) {
	try {
		await ensureChatReportsTable(db);
		const { id } = req.params;
		let { assigned_to } = req.body;

		if (assigned_to === "me") {
			assigned_to = req.user.id;
		} else if (assigned_to === "" || assigned_to === null || assigned_to === "unassigned") {
			assigned_to = null;
		}

		let assigneeName = "Unassigned";
		if (assigned_to) {
			const adminCheck = await db.query(
				"SELECT id, name, email FROM users WHERE id = $1 AND role = 'admin' AND deleted_at IS NULL",
				[assigned_to]
			);
			if (!adminCheck.rows.length) {
				return res.status(400).json({ error: "Moderation reports can only be assigned to administrator staff." });
			}
			assigneeName = adminCheck.rows[0].name;
		}

		const reportCheck = await db.query("SELECT * FROM chat_reports WHERE id = $1", [id]);
		if (!reportCheck.rows.length) {
			return res.status(404).json({ error: "Moderation report not found" });
		}
		const report = reportCheck.rows[0];

		const newStatus = assigned_to && report.status === "pending" ? "investigating" : report.status;

		await db.query(
			`UPDATE chat_reports
			 SET assigned_to = $1, status = $2, updated_at = NOW()
			 WHERE id = $3`,
			[assigned_to, newStatus, id]
		);

		const fullReportRes = await db.query(
			`SELECT cr.*,
			        rep.name AS reporter_name, rep.email AS reporter_email, rep.role AS reporter_role,
			        tar.name AS reported_name, tar.email AS reported_email, tar.role AS reported_role,
			        tar.custom_id AS reported_custom_id,
			        au.name AS assigned_to_name, au.email AS assigned_to_email
			 FROM chat_reports cr
			 JOIN users rep ON cr.reporter_id = rep.id
			 JOIN users tar ON cr.reported_user_id = tar.id
			 LEFT JOIN users au ON cr.assigned_to = au.id
			 WHERE cr.id = $1`,
			[id]
		);

		res.json({
			success: true,
			report: fullReportRes.rows[0],
			message: `Report assigned to ${assigneeName}`,
		});
	} catch (err) {
		next(err);
	}
}

async function resolveModerationReport(req, res, next) {
	try {
		await ensureChatReportsTable(db);
		const { id } = req.params;
		const { status, action_taken, resolution_notes } = req.body;

		if (!["pending", "investigating", "actioned", "dismissed"].includes(status)) {
			return res.status(400).json({ error: "Invalid report status" });
		}

		const isResolved = status === "actioned" || status === "dismissed";

		const updateRes = await db.query(
			`UPDATE chat_reports
			 SET status = $1,
			     action_taken = COALESCE($2, action_taken),
			     resolution_notes = COALESCE($3, resolution_notes),
			     resolved_at = (CASE WHEN $4 THEN NOW() ELSE NULL END),
			     resolved_by = (CASE WHEN $4 THEN $5::uuid ELSE NULL END),
			     updated_at = NOW()
			 WHERE id = $6
			 RETURNING *`,
			[status, action_taken || null, resolution_notes || null, isResolved, req.user.id, id]
		);

		if (!updateRes.rows.length) {
			return res.status(404).json({ error: "Moderation report not found" });
		}

		res.json({
			success: true,
			report: updateRes.rows[0],
			message: `Report status updated to ${status}`,
		});
	} catch (err) {
		next(err);
	}
}

async function actionModerationReport(req, res, next) {
	let client;
	try {
		await ensureChatReportsTable(db);
		const { id } = req.params;
		const { action, warning_message, notes } = req.body;

		const allowedActions = ["warn", "suspend", "dismiss", "custom"];
		if (!action || !allowedActions.includes(action)) {
			return res.status(400).json({
				error: `Invalid moderation action. Must be one of: ${allowedActions.join(", ")}`,
			});
		}

		client = await db.connect();
		await client.query("BEGIN");

		// Lock report row to prevent concurrent duplicate actions
		const repRes = await client.query(
			`SELECT cr.*,
			        rep.name AS reporter_name, rep.email AS reporter_email, rep.role AS reporter_role,
			        tar.name AS reported_name, tar.email AS reported_email, tar.role AS reported_role,
			        tar.custom_id AS reported_custom_id
			 FROM chat_reports cr
			 JOIN users rep ON cr.reporter_id = rep.id
			 JOIN users tar ON cr.reported_user_id = tar.id
			 WHERE cr.id = $1
			 FOR UPDATE OF cr`,
			[id]
		);
		if (!repRes.rows.length) {
			await client.query("ROLLBACK");
			return res.status(404).json({ error: "Moderation report not found" });
		}
		const report = repRes.rows[0];

		if (["actioned", "dismissed"].includes(report.status)) {
			await client.query("ROLLBACK");
			return res.status(409).json({
				error: `Report has already been ${report.status} (action: ${report.action_taken || "N/A"}). Reopening required to re-action.`,
			});
		}

		let actionDescription = "";

		if (action === "warn") {
			const warnText =
				warning_message?.trim() ||
				"A safety report was filed regarding your recent chat conduct. Please adhere to community guidelines to prevent account restrictions.";
			await client.query(
				`INSERT INTO notifications (user_id, title, message, type, data)
				 VALUES ($1, $2, $3, 'system', $4)`,
				[
					report.reported_user_id,
					"⚠️ Trust & Safety Warning",
					warnText,
					JSON.stringify({ report_id: id, reason: report.reason }),
				]
			);
			actionDescription = `Warning sent: "${warnText.length > 100 ? `${warnText.slice(0, 100)}...` : warnText}"`;
		} else if (action === "suspend") {
			const provCheck = await client.query(
				"SELECT user_id, status FROM providers WHERE user_id = $1 FOR UPDATE",
				[report.reported_user_id]
			);
			if (!provCheck.rows.length) {
				await client.query("ROLLBACK");
				return res.status(400).json({
					error: "Cannot suspend: Reported user is not a registered service provider.",
				});
			}

			await client.query(
				"UPDATE providers SET status = 'suspended', rejection_reason = $2, is_verified = FALSE, verification_badge = NULL WHERE user_id = $1",
				[report.reported_user_id, notes?.trim() || "Suspended after a chat report."]
			);
			await client.query(
				`INSERT INTO notifications (user_id, title, message, type, data)
				 VALUES ($1, $2, $3, 'system', $4)`,
				[
					report.reported_user_id,
					"⛔ Account Suspended",
					"Your provider account has been temporarily suspended due to Trust & Safety policy violations.",
					JSON.stringify({ report_id: id }),
				]
			);
			actionDescription = "Provider suspended.";
		} else if (action === "dismiss") {
			actionDescription = "Dismissed. No rule was broken.";
		} else {
			actionDescription = notes?.trim() || "Moderation action recorded.";
		}

		const newStatus = action === "dismiss" ? "dismissed" : "actioned";

		const updateRes = await client.query(
			`UPDATE chat_reports
			 SET status = $1,
			     action_taken = $2,
			     resolution_notes = COALESCE($3, resolution_notes),
			     resolved_at = NOW(),
			     resolved_by = $4,
			     updated_at = NOW()
			 WHERE id = $5
			 RETURNING *`,
			[newStatus, actionDescription, notes?.trim() || null, req.user.id, id]
		);

		await client.query("COMMIT");

		if (action === "suspend") {
			try {
				cache.delPattern("provider");
			} catch (cErr) {
				console.warn("Could not invalidate provider cache:", cErr.message);
			}
		}

		const fullReport = {
			...report,
			...updateRes.rows[0],
			resolved_by_name: req.user.name || "Administrator",
		};

		res.json({
			success: true,
			report: fullReport,
			action_taken: actionDescription,
			message: `Report successfully resolved with action: ${action}`,
		});
	} catch (err) {
		if (client) await client.query("ROLLBACK").catch(() => {});
		next(err);
	} finally {
		if (client) client.release();
	}
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getSettlementBalances(req, res, next) {
	try {
		if (req.user?.role !== "admin") {
			return res.status(403).json({ error: "Access denied. Administrator privileges required." });
		}
		const balances = await financialLedger.getAdminSettlementBalances(db);
		return res.json({
			settlement_mode: "simulated_internal",
			simulated_notice: "Internal ledger simulation only — no real-money bank transfers are initiated.",
			balances,
		});
	} catch (err) {
		return next(err);
	}
}

async function getSettlements(req, res, next) {
	try {
		if (req.user?.role !== "admin") {
			return res.status(403).json({ error: "Access denied. Administrator privileges required." });
		}
		const settlements = await financialLedger.listAdminSettlements(db, {
			page: req.query.page,
			limit: req.query.limit,
		});
		return res.json({
			settlement_mode: "simulated_internal",
			simulated_notice: "Internal ledger simulation only — no real-money bank transfers are initiated.",
			...settlements,
		});
	} catch (err) {
		return next(err);
	}
}

async function createSettlement(req, res, next) {
	try {
		if (req.user?.role !== "admin") {
			return res.status(403).json({ error: "Access denied. Administrator privileges required." });
		}
		const idempotencyKey = req.get("Idempotency-Key") || req.body?.idempotency_key;
		const providerId = req.body?.provider_id;
		if (!providerId || !UUID_REGEX.test(String(providerId))) {
			return res.status(400).json({ error: "Valid provider_id UUID is required." });
		}
		let amountPaise;
		if (req.body?.amount_paise !== undefined && req.body?.amount_paise !== null) {
			if (!/^\d+$/.test(String(req.body.amount_paise).trim())) {
				return res.status(400).json({ error: "amount_paise must be a positive integer." });
			}
			amountPaise = BigInt(String(req.body.amount_paise).trim());
		} else if (req.body?.amount !== undefined && req.body?.amount !== null) {
			amountPaise = financialLedger.toPaise(req.body.amount);
		} else {
			return res.status(400).json({ error: "Settlement amount or amount_paise is required." });
		}

		const result = await financialLedger.createSimulatedSettlement(db, {
			providerId: String(providerId),
			amountPaise,
			idempotencyKey,
			notes: req.body?.notes || "",
			adminUserId: req.user.id,
		});

		return res.status(result.duplicate ? 200 : 201).json({
			success: true,
			simulated: true,
			payout_mode: "simulated_internal",
			duplicate: result.duplicate,
			settlement: result.settlement,
		});
	} catch (err) {
		if (err.status) {
			return res.status(err.status).json({
				error: err.message,
				message: err.message,
				code: err.code || "SETTLEMENT_ERROR",
				details: err.details || null,
			});
		}
		return next(err);
	}
}

async function reverseSettlement(req, res, next) {
	try {
		if (req.user?.role !== "admin") {
			return res.status(403).json({ error: "Access denied. Administrator privileges required." });
		}
		const settlementId = req.params.id;
		if (!settlementId || !UUID_REGEX.test(String(settlementId))) {
			return res.status(400).json({ error: "Valid settlement UUID is required." });
		}
		const result = await financialLedger.reverseSimulatedSettlement(db, {
			settlementId: String(settlementId),
			adminUserId: req.user.id,
			reason: req.body?.reason || "",
		});
		return res.json({
			success: true,
			simulated: true,
			payout_mode: "simulated_internal",
			duplicate: result.duplicate,
			settlement: result.settlement,
		});
	} catch (err) {
		if (err.status) {
			return res.status(err.status).json({
				error: err.message,
				message: err.message,
				code: err.code || "SETTLEMENT_ERROR",
			});
		}
		return next(err);
	}
}

module.exports = {
	getOverviewStats,
	getProviders,
	updateProviderStatus,
	updateProviderKyc,
	getDisputes,
	createDispute,
	resolveDispute,
	getSettings,
	updateSettings,
	formatHourLabel,
	getAdmins,
	getAuditLog,
	getSupportTickets,
	getSupportTicketById,
	assignSupportTicket,
	replySupportTicket,
	resolveSupportTicket,
	getModerationReports,
	getModerationReportById,
	assignModerationReport,
	resolveModerationReport,
	actionModerationReport,
	getSettlementBalances,
	getSettlements,
	createSettlement,
	reverseSettlement,
};
