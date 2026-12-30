const client = require("prom-client");

const register = new client.Registry();

client.collectDefaultMetrics({
	register,
	prefix: "taskgenie_",
});

const httpRequestDurationSeconds = new client.Histogram({
	name: "taskgenie_http_request_duration_seconds",
	help: "Duration of HTTP requests in seconds",
	labelNames: ["method", "route", "status_code"],
	buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
	registers: [register],
});

const httpRequestsTotal = new client.Counter({
	name: "taskgenie_http_requests_total",
	help: "Total number of HTTP requests made to TaskGenie API",
	labelNames: ["method", "route", "status_code"],
	registers: [register],
});

const bookingsTotal = new client.Counter({
	name: "taskgenie_bookings_total",
	help: "Total number of bookings partitioned by status transition",
	labelNames: ["status"],
	registers: [register],
});

const eventQueueJobsTotal = new client.Counter({
	name: "taskgenie_event_queue_jobs_total",
	help: "Total number of background worker jobs executed",
	labelNames: ["event_type", "status"],
	registers: [register],
});

const dbPoolTotal = new client.Gauge({
	name: "taskgenie_db_pool_total",
	help: "Total connections currently open in the PostgreSQL pool",
	registers: [register],
});

const dbPoolIdle = new client.Gauge({
	name: "taskgenie_db_pool_idle",
	help: "Idle connections available in the PostgreSQL pool",
	registers: [register],
});

const dbPoolWaiting = new client.Gauge({
	name: "taskgenie_db_pool_waiting",
	help: "Number of clients waiting for a connection in the PostgreSQL pool queue",
	registers: [register],
});

// Circuit Breaker State Gauge (0: Closed, 1: Half-Open, 2: Open)
const circuitBreakerStateGauge = new client.Gauge({
	name: "taskgenie_circuit_breaker_state",
	help: "Circuit breaker status (0: Closed/Healthy, 1: Half-Open, 2: Open/Degraded)",
	labelNames: ["service"],
	registers: [register],
});

function updatePoolMetrics(stats = {}) {
	if (stats.totalCount != null) dbPoolTotal.set(stats.totalCount);
	if (stats.idleCount != null) dbPoolIdle.set(stats.idleCount);
	if (stats.waitingCount != null) dbPoolWaiting.set(stats.waitingCount);
}

function metricsMiddleware(req, res, next) {
	if (req.path === "/metrics" || req.path.startsWith("/health")) {
		return next();
	}

	const endTimer = httpRequestDurationSeconds.startTimer();

	res.on("finish", () => {
		// Never the raw path: each address a scanner makes up would become a series kept forever.
		const route = req.route ? req.baseUrl + req.route.path : req.baseUrl || "unmatched";
		const statusCode = res.statusCode.toString();

		endTimer({
			method: req.method,
			route,
			status_code: statusCode,
		});

		httpRequestsTotal.inc({
			method: req.method,
			route,
			status_code: statusCode,
		});
	});

	next();
}

module.exports = {
	register,
	httpRequestDurationSeconds,
	httpRequestsTotal,
	bookingsTotal,
	eventQueueJobsTotal,
	dbPoolTotal,
	dbPoolIdle,
	dbPoolWaiting,
	circuitBreakerStateGauge,
	updatePoolMetrics,
	metricsMiddleware,
};
