const { serializeBooking } = require("../utils/bookingLifecycle");
const express = require("express");
const router = express.Router();
const {
	createBooking,
	updateBookingAddress,
	getUserHistory,
	updateBookingStatus,
	verifyPayment,
	handleRazorpayWebhook,
	getRecentProviderBookings,
	getUpcomingBookings,
	getProviderHistory,
	regenerateCompletionOtp,
	cancelUnpaidBooking,
	getRecoveryItems,
	resumeCheckout,
	reconcileCustomerRefund,
	getBookingTimeline,
} = require("../controllers/bookingController");
const authMiddleware = require("../middleware/authMiddleware");
const { bookingLimiter } = require("../middleware/rateLimiter");
const db = require("../config/db");
const { listReplacements, replacementOptions, confirmReplacement } = require("../controllers/bookingReplacementController");
const { rescheduleOptions, rescheduleBooking } = require("../controllers/bookingRescheduleController");
const { getReceipt } = require("../controllers/receiptController");

function allowRoles(...roles) {
	return (req, res, next) => {
		if (!roles.includes(req.user.role)) {
			return res.status(403).json({ message: "Access denied." });
		}
		next();
	};
}
// Newest first, 100 at a time (?page=2). The full list grows forever.
function pageOf(req) {
	const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100));
	return [limit, (Math.max(1, parseInt(req.query.page, 10) || 1) - 1) * limit];
}

router.param("booking_id", require("../utils/params").uuidParam);
router.post("/", bookingLimiter, authMiddleware, allowRoles("customer"), createBooking);
router.post("/verify-payment", authMiddleware, verifyPayment);
router.post("/webhook", handleRazorpayWebhook);
router.delete("/:booking_id/unpaid", bookingLimiter, authMiddleware, allowRoles("customer"), cancelUnpaidBooking);

// Booking & payment recovery endpoints (customer)
router.get("/recovery/items", authMiddleware, allowRoles("customer"), getRecoveryItems);
router.get("/recovery/replacements", authMiddleware, allowRoles("customer"), listReplacements);
router.get("/:booking_id/replacement", bookingLimiter, authMiddleware, allowRoles("customer"), replacementOptions);
router.post("/:booking_id/replacement", bookingLimiter, authMiddleware, allowRoles("customer"), confirmReplacement);
router.post("/recovery/reconcile-refund/:refund_id", bookingLimiter, authMiddleware, allowRoles("customer"), reconcileCustomerRefund);
router.post("/:booking_id/resume-checkout", bookingLimiter, authMiddleware, allowRoles("customer"), resumeCheckout);
router.get("/recovery/health", authMiddleware, allowRoles("admin"), async (_req, res) => {
	try {
		const [health, refunds, intents, review, stuck] = await Promise.all([
			db.query(`SELECT last_success_at,last_failure_at,payment_checks,captures_recovered,holds_expired,gateway_failures
				FROM booking_reconciliation_health`),
			db.query(`SELECT state, count(*) AS count, min(created_at) AS oldest FROM booking_refunds
				WHERE state<>'processed' GROUP BY state`),
			db.query(`SELECT count(*) AS count, min(i.created_at) AS oldest
				FROM booking_order_intents i LEFT JOIN bookings b USING (booking_id)
				WHERE b.booking_id IS NULL AND i.payment_method='online'`),
			db.query(`SELECT id, booking_id, state, created_at, updated_at FROM booking_refunds
				WHERE state IN ('failed','unknown') OR (state<>'processed' AND created_at < NOW()-INTERVAL '1 day')
				ORDER BY created_at LIMIT 50`),
			// Paid jobs nobody finished or cancelled: the money waits in escrow until an admin steps in.
			db.query(`SELECT booking_id, status, price, TO_CHAR(date, 'YYYY-MM-DD') AS date FROM bookings
				WHERE payment_method='online' AND payment_status='paid' AND status IN ('booked','confirmed','in_progress')
				AND (date + end_time) AT TIME ZONE 'Asia/Kolkata' < NOW() - INTERVAL '2 days'
				ORDER BY date LIMIT 50`),
		]);
		res.json({ reconciliation: health.rows[0] || null, outstanding_refunds: refunds.rows,
			incomplete_orders: intents.rows[0], refunds_for_review: review.rows,
			unfinished_paid_bookings: stuck.rows });
	} catch {
		res.status(503).json({ message: "Payment reconciliation health is unavailable" });
	}
});

router.get(
	"/user/history",
	authMiddleware,
	allowRoles("customer"),
	getUserHistory,
);
router.get(
	"/user/upcoming",
	authMiddleware,
	allowRoles("customer"),
	getUpcomingBookings,
);
router.get(
	"/my-bookings",
	authMiddleware,
	allowRoles("customer"),
	getUpcomingBookings,
);

router.get(
	"/provider/history/all",
	authMiddleware,
	allowRoles("provider"),
	async (req, res) => {
		try {
			const q = `
            SELECT b.*, u.name AS customer_name
            FROM bookings b
            LEFT JOIN users u ON u.id = b.user_id
            WHERE b.provider_id=$1
              AND (b.payment_method = 'cod' OR b.payment_status = 'paid')
            ORDER BY b.date DESC, b.booking_id LIMIT $2 OFFSET $3
        `;
			const result = await db.query(q, [req.user.id, ...pageOf(req)]);
			res.json(result.rows.map((booking) => serializeBooking(booking, req.user)));
		} catch (err) {
			res.status(500).json({ message: "Error fetching provider bookings" });
		}
	},
);

router.get(
	"/provider/list",
	authMiddleware,
	allowRoles("provider"),
	getProviderHistory,
);

router.get(
	"/provider/history/recent",
	authMiddleware,
	getRecentProviderBookings,
);

router.get(
	"/admin/all",
	authMiddleware,
	allowRoles("admin"),
	async (req, res) => {
		try {
			const q = `
            SELECT b.*, u.name AS customer_name, pu.name AS provider_name
            FROM bookings b
            LEFT JOIN users u ON u.id = b.user_id
            LEFT JOIN users pu ON pu.id = b.provider_id
            ORDER BY b.date DESC, b.booking_id LIMIT $1 OFFSET $2
        `;
			const result = await db.query(q, pageOf(req));
			res.json(result.rows.map((booking) => serializeBooking(booking, req.user)));
		} catch (err) {
			console.error(err);
			res.status(500).json({ message: "Error fetching bookings" });
		}
	},
);

router.patch(
	"/:booking_id/address",
	authMiddleware,
	allowRoles("customer"),
	updateBookingAddress,
);

router.post(
	"/:booking_id/regenerate-otp",
	authMiddleware,
	allowRoles("customer"),
	regenerateCompletionOtp,
);

router.get("/:booking_id/timeline", authMiddleware, getBookingTimeline);
router.get("/:booking_id/receipt", authMiddleware, allowRoles("customer"), getReceipt);
router.get("/:booking_id/reschedule", authMiddleware, allowRoles("customer"), rescheduleOptions);
router.post("/:booking_id/reschedule", bookingLimiter, authMiddleware, allowRoles("customer"), rescheduleBooking);

router.put("/:booking_id/status", authMiddleware, require("../middleware/adminAudit"), updateBookingStatus);

router.get("/:booking_id", authMiddleware, async (req, res) => {
	try {
		const q = `SELECT * FROM bookings WHERE booking_id=$1`;
		const result = await db.query(q, [req.params.booking_id]);

		if (result.rowCount === 0)
			return res.status(404).json({ message: "Not found" });

		const booking = result.rows[0];

		if (
			req.user.role !== "admin" &&
			booking.user_id !== req.user.id &&
			booking.provider_id !== req.user.id
		) {
			return res.status(403).json({ message: "Access denied" });
		}

		if (req.user.role === "provider") {
			delete booking.otp;
			delete booking.completion_otp;
		}

		res.json(serializeBooking(booking, req.user));
	} catch (err) {
		res.status(500).json({ message: "Server error" });
	}
});

module.exports = router;
