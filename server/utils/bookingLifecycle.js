const crypto = require("crypto");

class BookingError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}
const terminal = new Set(["completed", "cancelled", "expired", "no_show"]);
const transitions = {
	customer: {
		pending: ["cancelled"],
		booked: ["cancelled", "no_show"],
		confirmed: ["cancelled", "no_show"],
	},
	provider: {
		pending: ["confirmed", "booked", "cancelled"],
		booked: ["confirmed", "in_progress", "cancelled", "no_show"],
		confirmed: ["in_progress", "cancelled", "no_show"],
		in_progress: ["completed"],
	},
	admin: {
		pending: ["cancelled"],
		booked: ["cancelled"],
		confirmed: ["cancelled"],
		in_progress: ["cancelled"],
	},
	system: {
		pending: ["booked", "expired", "cancelled"],
		expired: ["pending", "cancelled"],
	},
};
function assertTransition(booking, actor, target) {
	if (
		!["admin", "system"].includes(actor.role) &&
		booking[actor.role === "provider" ? "provider_id" : "user_id"] !== actor.id
	)
		throw new BookingError(403, "Access denied");
	const systemUnpaidExpiredRecovery =
		actor.role === "system" &&
		booking.status === "expired" &&
		booking.payment_method === "online" &&
		!booking.razorpay_payment_id &&
		["pending", "cancelled"].includes(target);
	if (
		(!systemUnpaidExpiredRecovery && terminal.has(booking.status)) ||
		!transitions[actor.role]?.[booking.status]?.includes(target)
	)
		throw new BookingError(409, "Invalid booking transition");
	if (
		booking.payment_method === "online" &&
		booking.payment_status !== "paid" &&
		target !== "cancelled" &&
		!(actor.role === "system" && ["expired", "pending"].includes(target) && !booking.razorpay_payment_id)
	)
		throw new BookingError(
			409,
			"Online payment must be captured before service starts or is confirmed",
		);
}
function serializeBooking(booking, actor) {
	const safe = { ...booking };
	delete safe.request_hash;
	delete safe.hold_valid;
	delete safe.otp_failed_attempts;
	delete safe.otp_locked_until;
	if (actor?.role !== "customer" || actor.id !== booking.user_id) {
		delete safe.otp;
		delete safe.completion_otp;
	}
	return safe;
}
const generateOtp = () => crypto.randomInt(1000, 10000).toString();
// 64-bit BigInt advisory lock via hashtextextended prevents 32-bit hash collisions across large sets of providers/dates
const lockSchedule = (client, provider, date) =>
	client.query(
		"SELECT pg_advisory_xact_lock(hashtextextended('booking:' || $1::text || ':' || $2::text, 0))",
		[provider, date],
	);
// NOW() is frozen at BEGIN; a transaction waiting for a lock may outlive a hold.
const activeBookingPredicate = `(status IN ('booked','confirmed','in_progress') OR (status = 'pending' AND (payment_method = 'cod' OR (payment_method = 'online' AND hold_expires_at > clock_timestamp()))))`;
// Still ahead of the customer, by the clock where the work happens (the server runs on UTC).
const upcomingPredicate = `(b.status = 'in_progress' OR (b.status IN ('pending','booked','confirmed') AND b.date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date))`;
/**
 * Locks the provider's day, then the row. Pass `moveTo` to hold a second day as well: both
 * are taken in date order, so two bookings swapping days can't wait for each other.
 */
async function lockBooking(client, bookingId, { moveTo } = {}) {
	const initial = await client.query(
		"SELECT provider_id, TO_CHAR(date, 'YYYY-MM-DD') AS date FROM bookings WHERE booking_id=$1",
		[bookingId],
	);
	if (!initial.rows.length) throw new BookingError(404, "Booking not found");
	const { provider_id: providerId, date } = initial.rows[0];
	for (const day of [...new Set([date, moveTo ?? date])].sort()) await lockSchedule(client, providerId, day);
	const result = await client.query(
		"SELECT *, TO_CHAR(date, 'YYYY-MM-DD') AS date_string FROM bookings WHERE booking_id=$1 FOR UPDATE",
		[bookingId],
	);
	if (!result.rows.length) throw new BookingError(404, "Booking not found");
	// Someone moved it while we waited, so we hold the wrong day. Starting over is safe; taking
	// another lock now, out of order, is not.
	if (date && result.rows[0].date_string && result.rows[0].date_string !== date) {
		throw new BookingError(409, "This booking was just moved to another day. Refresh and try again.");
	}
	// SELECT projections may be evaluated before FOR UPDATE finishes waiting.
	// Read the clock in a separate statement after owning the row lock (chat also
	// locks this row, independently of the scheduling advisory lock).
	const validity = await client.query(
		"SELECT (hold_expires_at > clock_timestamp()) AS hold_valid FROM bookings WHERE booking_id=$1",
		[bookingId],
	);
	result.rows[0].hold_valid = validity.rows[0].hold_valid;
	return result.rows[0];
}
module.exports = {
	BookingError,
	terminal,
	assertTransition,
	serializeBooking,
	generateOtp,
	lockSchedule,
	lockBooking,
	activeBookingPredicate,
	upcomingPredicate,
};
