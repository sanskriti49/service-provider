const db = require("../config/db");

const toPaise = (rupees) => Math.round(Number(rupees) * 100);

/** What was paid for a booking and what came back. Only once money has changed hands. */
async function getReceipt(req, res, next) {
	try {
		const { rows: [b] } = await db.query(`SELECT b.booking_id, TO_CHAR(b.date, 'YYYY-MM-DD') AS date, b.start_time, b.end_time, b.status, b.price, b.address, b.payment_method,
				b.payment_status, b.razorpay_payment_id, s.name AS service, p.name AS provider, c.name AS customer,
				(SELECT MAX(e.created_at) FROM booking_events e WHERE e.booking_id = b.booking_id AND e.kind = 'payment' AND e.to_value = 'paid') AS paid_at,
				(SELECT COALESCE(SUM(r.amount_paise) FILTER (WHERE r.state = 'processed'), 0) FROM booking_refunds r WHERE r.booking_id = b.booking_id AND r.payment_id = b.razorpay_payment_id) AS refunded_paise,
				(SELECT COALESCE(SUM(r.amount_paise) FILTER (WHERE r.state <> 'processed'), 0) FROM booking_refunds r WHERE r.booking_id = b.booking_id AND r.payment_id = b.razorpay_payment_id) AS refunding_paise
			FROM bookings b JOIN users p ON p.id = b.provider_id JOIN users c ON c.id = b.user_id LEFT JOIN services s ON s.id = b.service_id
			WHERE b.booking_id = $1 AND b.user_id = $2`, [req.params.booking_id, req.user.id]);
		if (!b) return res.status(404).json({ message: "Booking not found" });
		const paid = b.payment_method === "cod" ? b.status === "completed" : Boolean(b.razorpay_payment_id);
		if (!paid) return res.status(409).json({ message: b.payment_method === "cod" && b.status !== "cancelled" ? "Your receipt is ready once the job is finished." : "Nothing was paid for this booking, so there is no receipt." });
		const price = toPaise(b.price), refunded = Number(b.refunded_paise);
		res.json({
			number: `TG-${b.booking_id.slice(0, 8).toUpperCase()}`, booking_id: b.booking_id, status: b.status,
			service: b.service || "Home service", provider: b.provider, customer: b.customer, address: b.address,
			date: b.date, start_time: b.start_time, end_time: b.end_time,
			payment_method: b.payment_method, payment_id: b.razorpay_payment_id, paid_at: b.paid_at,
			price_paise: price, refunded_paise: refunded, refunding_paise: Number(b.refunding_paise), total_paise: price - refunded,
		});
	} catch (error) { next(error); }
}

module.exports = { getReceipt };
