const express = require("express");

// Booking status changes require the outbox schema. Redis delivery can be
// deferred while PostgreSQL retains intent; expose that state separately.
function createHealthRouter({ db, eventQueue, updatePoolMetrics = () => {}, getCircuitBreakerStatus = () => ({}), pendingMigrations = async () => [], production = process.env.NODE_ENV === "production" }) {
	const router = express.Router();
	router.get("/live", (req, res) => res.json({ status: "alive", uptime: process.uptime(), timestamp: new Date().toISOString() }));
	router.get("/ready", async (req, res) => {
		const began = Date.now();
		try {
			await db.query({ text: "SELECT 1", query_timeout: 2000 });
			const pool = db.getPoolStats?.() || null;
			if (pool) updatePoolMetrics(pool);
			let queue;
			try { queue = await eventQueue.getStats(); }
			catch {
				return res.status(503).json({ status: "degraded", checks: {
					database: { status: "connected" }, eventQueue: { status: "outbox-unavailable" },
				}, timestamp: new Date().toISOString() });
			}
			// Code that is ahead of its database breaks bookings and payments. In production,
			// stay unready so a deploy keeps the old version; locally, start and report it.
			const pending = await pendingMigrations(db);
			res.status(pending.length && production ? 503 : 200).json({ status: pending.length && production ? "degraded" : "ready", checks: {
				schema: pending.length ? { status: "behind", pending } : { status: "current" },
				database: { status: "connected", latencyMs: Date.now() - began, pool },
				eventQueue: { ...queue, status: queue.engine === "bullmq" ? "configured" : queue.engine === "postgres-outbox" ? "waiting-for-redis" : "volatile-fallback",
					durable: queue.durable ?? ["bullmq", "postgres-outbox"].includes(queue.engine) },
				circuitBreakers: getCircuitBreakerStatus(),
			}, timestamp: new Date().toISOString() });
		} catch {
			// Do not expose connection strings, query text or driver errors publicly.
			res.status(503).json({ status: "degraded", checks: { database: { status: "unavailable" } }, timestamp: new Date().toISOString() });
		}
	});
	router.get("/", (req, res) => res.json({ status: "ok", uptime: process.uptime(), timestamp: new Date().toISOString() }));
	return router;
}
module.exports = { createHealthRouter };
