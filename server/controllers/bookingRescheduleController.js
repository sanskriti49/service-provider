const Joi = require("joi");
const db = require("../config/db");
const schedule = require("../services/bookingSchedule");
const eventQueue = require("../utils/eventQueue");
const { withTransaction } = require("../utils/transaction");
const { BookingError, lockBooking, serializeBooking, terminal } = require("../utils/bookingLifecycle");
const { isTemporaryDbError, sendBusy } = require("../utils/dbErrors");
const { validCoordinates, validDate } = require("../utils/location");

const MAX_MOVES = 2;
const NOTICE_HOURS = 2;
const WINDOW_DAYS = 14;

const target = Joi.object({
	date: Joi.string().custom(validDate).required(),
	start_time: Joi.string().pattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/).required(),
});

const readable = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const sayWhen = (date, time) => readable.format(new Date(`${date}T${String(time).slice(0, 5)}:00Z`)).replace(/\b[ap]m\b/, (half) => half.toUpperCase());
const startsAt = (date, time) => new Date(`${date}T${String(time).slice(0, 5)}:00+05:30`).getTime();
// A provider can turn down a request at any time, but not an accepted job in its last two
// hours. So an accepted job can't be dropped on them with less warning than that.
const tooSoon = (booking, date, time, now = Date.now()) => booking.status !== "pending" && startsAt(date, time) < now + NOTICE_HOURS * 3600000;
const lastDay = () => {
	const last = new Date(`${schedule.indiaDate()}T00:00:00Z`);
	last.setUTCDate(last.getUTCDate() + WINDOW_DAYS - 1);
	return last.toISOString().slice(0, 10);
};

/** Why this booking has to stay where it is, in words for the customer. Null when it can move. */
function whyFixed(booking, now = Date.now()) {
	if (terminal.has(booking.status)) return "This booking is already over.";
	if (booking.status === "in_progress") return "The job has already started.";
	if (booking.payment_method === "online" && booking.payment_status !== "paid") {
		return booking.payment_status === "pending" ? "Finish paying for this booking before changing its time." : "The payment for this booking is being looked into, so its time can't change right now.";
	}
	const hoursLeft = (startsAt(booking.date_string, booking.start_time) - now) / 3600000;
	if (hoursLeft <= 0) return "The start time has passed.";
	// The same limit as a free cancellation. Without it, moving a booking at the last minute
	// and then cancelling would be a way around the late cancellation charge.
	if (booking.status !== "pending" && hoursLeft < NOTICE_HOURS) return `The time can be changed up to ${NOTICE_HOURS} hours before the start. Message your provider instead.`;
	if (booking.reschedule_count >= MAX_MOVES) return `This booking has already been moved ${MAX_MOVES} times.`;
	if (!validCoordinates(booking.latitude, booking.longitude)) return "Confirm the service address before changing the time.";
	return null;
}

function replyError(res, error) {
	if (isTemporaryDbError(error)) return sendBusy(res, "message");
	if (error.code === "23P01") return res.status(409).json({ message: "That time was just taken. Pick another one." });
	if (!error.status) console.error("Booking reschedule failed:", error.code || error.name, error.message);
	return res.status(error.status || 500).json({ message: error.status ? error.message : "We couldn't change the time. Please try again." });
}

/** The times this booking could move to. Its own slot counts as free, since it would leave it. */
async function rescheduleOptions(req, res) {
	try {
		const { rows: [booking] } = await db.query("SELECT *, TO_CHAR(date, 'YYYY-MM-DD') AS date_string FROM bookings WHERE booking_id = $1 AND user_id = $2", [req.params.booking_id, req.user.id]);
		if (!booking) throw new BookingError(404, "Booking not found");
		const answer = {
			can_move: false, reason: whyFixed(booking), moves_left: Math.max(0, MAX_MOVES - booking.reschedule_count),
			current: { date: booking.date_string, start: booking.start_time.slice(0, 5), end: booking.end_time.slice(0, 5) }, days: [],
		};
		if (answer.reason) return res.json(answer);
		let days;
		try {
			days = await schedule.getAvailability(db, {
				provider_id: booking.provider_id, service_id: booking.service_id, days: WINDOW_DAYS, ignoreBooking: booking.booking_id,
				latitude: booking.latitude, longitude: booking.longitude, radius: booking.search_radius_km,
			});
		} catch (error) {
			// The provider paused this service or moved away: there is nothing to choose from.
			if (error.status !== 409) throw error;
			return res.json({ ...answer, reason: "Your provider isn't taking new times for this service right now. Message them, or keep the time you have." });
		}
		answer.days = days.map(({ date, free_slots }) => ({
			date, slots: free_slots.map(({ start, end }) => ({ start, end }))
				.filter(({ start }) => (date !== answer.current.date || start !== answer.current.start) && !tooSoon(booking, date, start)),
		}));
		return res.json({ ...answer, can_move: true });
	} catch (error) { return replyError(res, error); }
}

/**
 * Moves the booking itself, so the price, payment, codes and chat all stay with it and no
 * refund is needed. Checked like a new booking, under the locks of both days.
 */
async function rescheduleBooking(req, res) {
	const { error, value } = target.validate(req.body ?? {});
	if (error) return res.status(400).json({ message: "Choose a date and a start time." });
	try {
		const moved = await withTransaction(async (client) => {
			const booking = await lockBooking(client, req.params.booking_id, { moveTo: value.date });
			if (booking.user_id !== req.user.id) throw new BookingError(404, "Booking not found");
			// A repeated request, after a lost answer or a double tap: it is already where they want it.
			if (booking.date_string === value.date && booking.start_time.slice(0, 5) === value.start_time && !terminal.has(booking.status)) return booking;
			const reason = whyFixed(booking);
			if (reason) throw new BookingError(409, reason);
			if (value.date > lastDay()) throw new BookingError(400, `Choose a day within the next ${WINDOW_DAYS} days.`);
			if (tooSoon(booking, value.date, value.start_time)) throw new BookingError(400, `Choose a time at least ${NOTICE_HOURS} hours from now, so your provider can plan for it.`);

			const wanted = { ...booking, date: value.date, start_time: value.start_time };
			await schedule.validateSchedule(client, wanted); // fills in end_time
			const { rows: [updated] } = await client.query(`UPDATE bookings SET date = $2, start_time = $3, end_time = $4,
				reschedule_count = reschedule_count + 1, rescheduled_at = clock_timestamp(), updated_at = NOW()
				WHERE booking_id = $1 RETURNING *, TO_CHAR(date, 'YYYY-MM-DD') AS date_string`,
				[booking.booking_id, wanted.date, wanted.start_time, wanted.end_time]);
			// Reminders already sent were for the old time.
			await client.query("DELETE FROM booking_reminders WHERE booking_id = $1", [booking.booking_id]);
			await tellBoth(client, booking, updated);
			return updated;
		});
		return res.json({ message: "Time changed", booking: serializeBooking(moved, req.user) });
	} catch (error_) { return replyError(res, error_); }
}

async function tellBoth(client, before, after) {
	const { rows: [names] } = await client.query(`SELECT c.name AS customer, c.email AS customer_email, p.name AS provider, p.email AS provider_email, s.name AS service
		FROM users c JOIN users p ON p.id = $2 LEFT JOIN services s ON s.id = $3 WHERE c.id = $1`, [after.user_id, after.provider_id, after.service_id]);
	const service = names.service || "Your booking";
	const from = sayWhen(before.date_string, before.start_time), to = sayWhen(after.date_string, after.start_time);
	await eventQueue.publish("SEND_NOTIFICATION", {
		userId: after.provider_id, title: "Booking moved", type: "booking_status",
		message: `${names.customer} moved ${service} from ${from} to ${to}.${after.status === "pending" ? " Accept or decline the new time." : " If you can't make it, cancel at least 2 hours before."}`,
		notifData: { booking_id: after.booking_id, status: after.status, rescheduled: true },
	}, { client });
	for (const [email, other] of [[names.customer_email, names.provider], [names.provider_email, names.customer]]) {
		await eventQueue.publish("SEND_EMAIL", {
			email, subject: `${service} moved to ${to}`,
			message: `${service} with ${other} was moved from ${from} to ${to}. The price and everything else stay the same.`,
		}, { client });
	}
}

module.exports = { rescheduleOptions, rescheduleBooking, whyFixed };
