const defaultLedger = require("./financialLedger");
const { NotificationOutbox } = require("../utils/notificationOutbox");

const RESPONSE_HOURS = 24;
const NO_SHOW_REVIEW_HOURS = 24;
const STARTS_AT = "(b.date + b.start_time) AT TIME ZONE 'Asia/Kolkata'";
const NO_REPLY = "The provider did not reply in time.";

/**
 * Moves bookings along when nobody presses a button: lapses unanswered requests, sends
 * reminders and pays out reviewed no-shows. Every step locks its rows with SKIP LOCKED and
 * writes its notifications to the outbox in the same transaction, so it can run on every
 * API instance at once and be interrupted at any point.
 */
function createBookingAutomation({ db, publish, ledger = defaultLedger, batch = 50 }) {
	async function transaction(work) {
		const client = await db.connect();
		try {
			await client.query("BEGIN");
			const result = await work(client);
			await client.query("COMMIT");
			return result;
		} catch (error) {
			await client.query("ROLLBACK").catch(() => {});
			throw error;
		} finally { client.release(); }
	}

	const notify = (client, userId, title, message, type, booking, extra = {}) =>
		publish("SEND_NOTIFICATION", { userId, title, message, type, notifData: { booking_id: booking.booking_id, ...extra } }, { client });

	// A cash request holds the provider's slot and leaves the customer waiting until it is
	// answered. Lapse it after a day, or shortly before the start, and offer someone else.
	// Moving it asks the provider a new question, so the day starts again.
	const lapseUnanswered = () => transaction(async (client) => {
		const { rows } = await client.query(`SELECT b.booking_id, b.user_id, b.provider_id, s.name AS service_name
			FROM bookings b LEFT JOIN services s ON s.id = b.service_id
			WHERE b.status = 'pending' AND b.payment_method = 'cod'
			AND ((b.created_at < clock_timestamp() - $1 * INTERVAL '1 hour' AND (b.rescheduled_at IS NULL OR b.rescheduled_at < clock_timestamp() - $1 * INTERVAL '1 hour')) OR ${STARTS_AT} < clock_timestamp() + INTERVAL '15 minutes')
			ORDER BY b.created_at LIMIT $2 FOR UPDATE OF b SKIP LOCKED`, [RESPONSE_HOURS, batch]);
		for (const booking of rows) {
			await client.query(`UPDATE bookings SET status = 'expired', action_by = 'system', replacement_offered = true,
				cancellation_reason = $2, updated_at = NOW() WHERE booking_id = $1`, [booking.booking_id, NO_REPLY]);
			const service = booking.service_name || "booking";
			await notify(client, booking.user_id, "No reply from your provider",
				`Your ${service} request wasn't answered in time. Open Recovery & Refunds in My Bookings to pick someone else.`,
				"booking_status", booking, { status: "expired" });
			await notify(client, booking.provider_id, "Request lapsed",
				`A ${service} request lapsed because it wasn't answered in time.`, "booking_status", booking, { status: "expired" });
		}
		return rows.length;
	});

	// Claiming the reminder row and queueing the message commit together, so a crash
	// between them can neither lose a reminder nor send it twice.
	const remind = (kind, fromMinutes, toMinutes) => transaction(async (client) => {
		const { rows } = await client.query(`WITH due AS (
				SELECT b.booking_id FROM bookings b
				WHERE b.status IN ('booked', 'confirmed') AND (b.payment_method = 'cod' OR b.payment_status = 'paid')
				AND b.date BETWEEN CURRENT_DATE - 1 AND CURRENT_DATE + 3
				AND ${STARTS_AT} > clock_timestamp() + $2 * INTERVAL '1 minute'
				AND ${STARTS_AT} <= clock_timestamp() + $3 * INTERVAL '1 minute'
				AND NOT EXISTS (SELECT 1 FROM booking_reminders r WHERE r.booking_id = b.booking_id AND r.kind = $1)
				ORDER BY b.date, b.start_time LIMIT $4 FOR UPDATE OF b SKIP LOCKED
			), claimed AS (
				INSERT INTO booking_reminders (booking_id, kind) SELECT booking_id, $1 FROM due
				ON CONFLICT DO NOTHING RETURNING booking_id
			) SELECT b.booking_id, b.user_id, b.provider_id, s.name AS service_name, p.name AS provider_name,
				c.name AS customer_name, c.email AS customer_email,
				TO_CHAR(b.date, 'FMDay, FMDD FMMonth') AS day, TO_CHAR(b.date + b.start_time, 'FMHH12:MI AM') AS time
			FROM claimed JOIN bookings b USING (booking_id)
			JOIN users p ON p.id = b.provider_id JOIN users c ON c.id = b.user_id
			LEFT JOIN services s ON s.id = b.service_id`, [kind, fromMinutes, toMinutes, batch]);
		for (const b of rows) {
			const service = b.service_name || "Your booking";
			const when = kind === "soon" ? `at ${b.time}` : `on ${b.day} at ${b.time}`;
			const title = kind === "soon" ? "Starting soon" : "Coming up";
			await notify(client, b.user_id, title, `${service} with ${b.provider_name} is ${when}. Keep your arrival code ready.`, "booking_reminder", b);
			await notify(client, b.provider_id, title, `${service} for ${b.customer_name} is ${when}.`, "booking_reminder", b);
			if (kind === "day_before") {
				await publish("SEND_EMAIL", {
					email: b.customer_email, subject: `Reminder: ${service} ${when}`,
					message: `${service} with ${b.provider_name} is ${when}. Your arrival code is in My Bookings. Need to change plans? A full refund is available up to 2 hours before the start.`,
				}, { client });
			}
		}
		return rows.length;
	});

	// A customer no-show is not refunded, so its escrow belongs to the provider. Hold it for a
	// day first: that is the customer's time to dispute a no-show the provider made up.
	async function releaseNoShows() {
		const { rows } = await db.query(`SELECT b.booking_id FROM bookings b
			WHERE b.status = 'no_show' AND b.action_by = 'provider' AND b.payment_method = 'online' AND b.payment_status = 'paid'
			AND b.updated_at < clock_timestamp() - $1 * INTERVAL '1 hour'
			AND (SELECT COALESCE(SUM(amount_paise), 0) FROM provider_ledger_entries l
				WHERE l.booking_id = b.booking_id AND l.account_bucket = 'pending_escrow') > 0
			ORDER BY b.updated_at LIMIT $2`, [NO_SHOW_REVIEW_HOURS, batch]);
		let released = 0;
		for (const { booking_id } of rows) {
			released += await transaction(async (client) => {
				const { rows: [booking] } = await client.query(`SELECT b.* FROM bookings b WHERE b.booking_id = $1
					AND b.status = 'no_show' AND b.payment_status = 'paid'
					AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.booking_id = b.booking_id AND d.status IN ('opened', 'reviewing'))
					FOR UPDATE OF b SKIP LOCKED`, [booking_id]);
				if (!booking) return 0;
				const result = await ledger.recordBookingCompletion(client, booking, { sourceEventType: "customer_no_show" });
				if (!result.recorded) return 0;
				await notify(client, booking.provider_id, "No-show payment released",
					"Your payment for a customer no-show is now in your available balance.", "booking_status", booking, { status: "no_show" });
				return 1;
			});
		}
		return released;
	}

	async function run({ shouldStop = () => false } = {}) {
		const stats = {};
		const steps = {
			requestsLapsed: lapseUnanswered,
			dayBeforeReminders: () => remind("day_before", 3 * 60, 24 * 60),
			soonReminders: () => remind("soon", 0, 2 * 60),
			noShowsReleased: releaseNoShows,
			oldMessagesRemoved: () => new NotificationOutbox(db).purge(),
		};
		for (const [name, step] of Object.entries(steps)) {
			if (shouldStop()) break;
			// One broken step must not hold up the others.
			try { stats[name] = await step(); }
			catch (error) { stats[name] = -1; console.error(JSON.stringify({ event: "booking_automation_failed", step: name, code: error.code || error.name })); }
		}
		if (Object.values(stats).some(Boolean)) console.info(JSON.stringify({ event: "booking_automation_finished", ...stats }));
		return stats;
	}

	return { run, lapseUnanswered, remind, releaseNoShows };
}

module.exports = { createBookingAutomation };
