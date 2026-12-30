const db = require("../config/db");
const { upcomingPredicate } = require("../utils/bookingLifecycle");

const getCustomerDashboardStats = async (req, res) => {
	const userId = req.user.id;

	try {
		const [statsRes, upcomingRes, historyRes] = await Promise.all([
			db.query(
				`SELECT 
                    COALESCE(SUM(CASE WHEN status='completed' THEN price ELSE 0 END), 0) as total_spent,
                    COUNT(CASE WHEN status='completed' THEN 1 END) as total_completed
                FROM bookings
                WHERE user_id=$1`,
				[userId],
			),
			db.query(
				`SELECT b.booking_id, b.date, b.start_time, b.end_time, b.status, b.price, b.address,
				        COALESCE(b.completion_otp, b.otp) AS completion_otp, b.otp,
				        s.name AS service_name, u.name AS provider_name, u.photo AS provider_photo,
				        u.phone AS provider_phone, u.custom_id AS provider_custom_id
                FROM bookings b
                JOIN services s ON s.id=b.service_id
                JOIN users u ON u.id=b.provider_id
                WHERE b.user_id=$1 AND ${upcomingPredicate}
                  AND (b.payment_method = 'cod' OR b.payment_status = 'paid')
                ORDER BY b.date ASC, b.start_time ASC
                LIMIT 1`,
				[userId],
			),
			db.query(
				`SELECT COUNT(*) AS active_count
                FROM bookings
                WHERE user_id=$1 AND (status IN ('booked', 'confirmed', 'in_progress') OR (status = 'pending' AND (payment_method = 'cod' OR payment_status = 'paid')))`,
				[userId],
			),
		]);

		const stats = statsRes.rows[0];
		const nextBooking = upcomingRes.rows[0] || null;
		const activeCount = parseInt(historyRes.rows[0].active_count) || 0;

		res.json({
			stats: {
				total_spent: parseFloat(stats.total_spent),
				total_completed: parseInt(stats.total_completed) || 0,
				active_tasks: activeCount,
			},
			next_booking: nextBooking,
		});
	} catch (err) {
		console.error("Customer Dashboard Error:", err);
		res.status(500).json({ message: "Server error loading dashboard" });
	}
};

const getProviderDashboardStats = async (req, res) => {
	const providerId = req.user.id;

	try {
		const [metricsRes, ratingRes] = await Promise.all([
			db.query(
				`SELECT 
                    COALESCE(SUM(CASE WHEN status = 'completed' THEN price ELSE 0 END), 0) AS total_earnings,
                    COUNT(CASE WHEN status IN ('booked', 'confirmed', 'in_progress') OR (status = 'pending' AND (payment_method = 'cod' OR payment_status = 'paid')) THEN 1 END) AS active_jobs,
                    COUNT(CASE WHEN status = 'completed' THEN 1 END) AS completed_jobs,
                    COUNT(CASE WHEN status = 'pending' AND (payment_method = 'cod' OR payment_status = 'paid') THEN 1 END) AS pending_jobs,
                    COUNT(DISTINCT user_id) AS total_customers
                 FROM bookings 
                 WHERE provider_id = $1`,
				[providerId],
			),
			db.query(`SELECT rating FROM providers WHERE user_id = $1`, [providerId]),
		]);

		const metrics = metricsRes.rows[0];
		const providerRow = ratingRes.rows[0];

		res.json({
			stats: {
				total_earnings: parseFloat(metrics.total_earnings),
				active_jobs: parseInt(metrics.active_jobs) || 0,
				completed_jobs: parseInt(metrics.completed_jobs) || 0,
				pending_jobs: parseInt(metrics.pending_jobs) || 0,
				total_customers: parseInt(metrics.total_customers) || 0,
				avg_rating: providerRow?.rating ? parseFloat(providerRow.rating) : null,
			},
			pending_notifications: parseInt(metrics.pending_jobs) || 0,
		});
	} catch (err) {
		console.error("Provider Dashboard Metrics Error:", err);
		res.status(500).json({ error: "Server error loading provider statistics" });
	}
};

module.exports = {
	getCustomerDashboardStats,
	getProviderDashboardStats,
};
