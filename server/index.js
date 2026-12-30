require("dotenv").config();
require("./config/environment").checkEnvironment();
const http = require("http");
const path = require("path");
const express = require("express");
const cors = require("cors");
const compression = require("compression");
const app = express();
// How many proxies stand in front of this API. Too few, and every visitor appears to come
// from the proxy's own address and shares one rate limit.
app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS ?? 1));
const httpServer = http.createServer(app);
// Outlive the load balancer's idle connections (usually 60s). If we close first, the
// request it is just sending down one of them fails with a 502.
httpServer.keepAliveTimeout = 65000;
httpServer.headersTimeout = 66000;
const db = require("./config/db");
const { initSocket, getIO } = require("./utils/socket");

// Global process safeguards against unhandled background rejections
process.on("unhandledRejection", (reason) => {
	console.warn("⚠️ [Server Process] Handled rejection:", reason?.message || reason);
});

let isShuttingDown = false;

// After an uncaught exception the process state is unknown. Drain and exit so the
// host (or nodemon) starts a clean one, rather than leaving a process that looks alive.
process.on("uncaughtException", (err) => {
	console.error("❌ [Server Process] Uncaught exception, restarting:", err?.stack || err);
	gracefulShutdown("uncaughtException", 1);
});

const corsOptions = {
	origin: (origin, callback) => {
		// Allow requests with no origin (curl, mobile apps, Postman)
		if (!origin) return callback(null, true);

		// Allow all localhost / 127.0.0.1 / [::1] on any port
		const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
		const isPrivateIp = /^https?:\/\/(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?$/.test(origin);
		
		const configuredOrigins = new Set(
			[
				process.env.CLIENT_URL,
				process.env.FRONTEND_URL,
				"https://taskgenieee.vercel.app",
				"https://service-provider-git-main-sanskriti49s-projects.vercel.app",
				...(process.env.ALLOWED_ORIGINS
					? process.env.ALLOWED_ORIGINS.split(",").map((s) => s.trim())
					: []),
			].filter(Boolean),
		);
		const isAllowedDomain = configuredOrigins.has(origin);

		if (isLocalhost || isPrivateIp || isAllowedDomain) {
			return callback(null, true);
		}

		// In non-production environments, allow everything to prevent local dev friction
		if (process.env.NODE_ENV !== "production") {
			return callback(null, true);
		}

		return callback(null, false);
	},
	credentials: true,
	methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
	allowedHeaders: [
		"Content-Type",
		"Authorization",
		"X-Requested-With",
		"Accept",
		"Origin",
		"Cache-Control",
		"Pragma",
		"x-test-bypass-ratelimit",
		"Idempotency-Key",
		"idempotency-key",
		"X-Idempotency-Key",
		"x-idempotency-key",
	],
	exposedHeaders: [
		"X-Total-Count",
		"X-Page",
		"X-Limit",
		"X-Total-Pages",
		"X-Has-More",
		"Retry-After",
		"X-Request-Id",
		"Idempotency-Key",
		"idempotency-key",
	],
	optionsSuccessStatus: 200,
};

initSocket(httpServer, corsOptions);

const helmet = require("helmet");
app.use(
	helmet({
		contentSecurityPolicy: false,
		crossOriginEmbedderPolicy: false,
		crossOriginResourcePolicy: { policy: "cross-origin" },
	}),
);
app.disable("x-powered-by");
app.use(require("./middleware/requestLog"));
app.use(compression());
app.use(cors(corsOptions));

const { register, metricsMiddleware, updatePoolMetrics } = require("./utils/metrics");
const { globalLimiter } = require("./middleware/rateLimiter");
app.use(metricsMiddleware);
// Before the body is read: a refused request must not cost us parsing megabytes of JSON.
app.use("/api", globalLimiter);
app.use(
	express.json({
		limit: "5mb",
		// Only the payment webhook checks a signature over the raw bytes.
		verify: (req, res, buf) => {
			if (req.originalUrl.startsWith("/api/bookings/webhook")) req.rawBody = buf;
		},
	}),
);
// Legacy KYC uploads must never be served by the public static file handler.
app.use("/uploads", require("./middleware/blockLegacyKyc"));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

const { getCircuitBreakerStatus } = require("./utils/circuitBreaker");
const eventQueue = require("./utils/eventQueue");
const { pendingMigrations } = require("./migrations/pending");
eventQueue.start();

const providerRoutes = require("./routes/providerRoutes");
const serviceRoutes = require("./routes/servicesRoutes");
const availabilityRoutes = require("./routes/availabilityRoutes");
const bookingRoutes = require("./routes/bookingRoutes");
const earningsRoutes = require("./routes/earningsRoutes");
const authRoutes = require("./routes/authRoutes");
const usersRoutes = require("./routes/usersRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");
const reviewRoutes = require("./routes/reviewRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const adminRoutes = require("./routes/adminRoutes");
const supportRoutes = require("./routes/supportRoutes");
const accountRoutes = require("./routes/accountRoutes");
const errorHandler = require("./middleware/errorHandler");
const { bulkhead } = require("./middleware/bulkhead");

// Browsing and reports. One of these requests can run several queries side by side, so a
// quarter of the connections keeps even a stuck area well short of using them all.
const readsAtOnce = Math.max(2, Math.floor(db.getPoolStats().maxLimit / 4));
for (const area of ["/api/providers", "/api/reviews", "/api/admin"]) app.use(area, bulkhead({ max: readsAtOnce }));

app.use("/api/providers", providerRoutes);
app.use("/api/services", serviceRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/chat", require("./routes/chatRoutes"));
app.use("/api/earnings", earningsRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/users", usersRoutes);
app.use("/api/account", accountRoutes);
app.use("/api/availability", availabilityRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/support", supportRoutes);
app.use("/api", require("./routes/docsRoutes"));

// Mock S3 direct upload endpoint for local zero-config offline development & testing
if (process.env.NODE_ENV !== "production") app.put("/api/providers/mock-s3-upload", express.raw({ type: "*/*", limit: "10mb" }), (req, res) => {
	res.status(200).json({
		success: true,
		message: "Mock S3 direct upload successful",
		key: req.query.key,
		bytesReceived: req.body ? req.body.length : 0,
	});
});

app.get("/", (req, res) => {
	res.send("Backend running..");
});

// Prometheus reads this. On a live site it needs METRICS_TOKEN; without it there is nothing here.
const opsAccess = require("./utils/opsAccess");
app.get("/metrics", async (req, res) => {
	if (!opsAccess(req)) return res.status(404).end();
	try {
		res.set("Content-Type", register.contentType);
		res.end(await register.metrics());
	} catch (err) {
		res.status(500).end(err.message);
	}
});

app.use("/health", require("./routes/healthRoutes").createHealthRouter({
    db, eventQueue, updatePoolMetrics, getCircuitBreakerStatus, pendingMigrations, mayInspect: opsAccess,
}));

app.use(errorHandler);

const PORT = process.env.PORT || 3000;
// A server that can't listen can't serve anyone: say why and exit instead of idling.
httpServer.on("error", (err) => {
	console.error(err.code === "EADDRINUSE"
		? `❌ [Server] Port ${PORT} is already in use. Stop the other API first.`
		: `❌ [Server] Could not listen on port ${PORT}: ${err.message}`);
	process.exit(1);
});
httpServer.listen(PORT, () => {
	console.log(`🚀 Server listening with WebSocket on port ${PORT}`);
});

// Reconcile missed callbacks and durable refund intents without relying on Redis.
let reconciliationRunner = null;
if (process.env.NODE_ENV !== "test" && process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET &&
    process.env.RAZORPAY_KEY_SECRET !== "placeholder_secret" && process.env.PAYMENT_RECONCILIATION_ENABLED !== "false") {
    const { paymentService } = require("./controllers/bookingController");
    const { createReconciliationRunner } = require("./utils/reconciliationLifecycle");
    reconciliationRunner = createReconciliationRunner({
        reconcile: (opts) => paymentService.reconcile(opts),
        intervalMs: 30000,
    });
    reconciliationRunner.start();
}

// Lapse unanswered requests, send reminders and release reviewed no-shows. Independent of
// Razorpay: cash bookings need it too. It waits until the database has its tables.
let automationRunner = null;
if (process.env.NODE_ENV !== "test" && process.env.BOOKING_AUTOMATION_ENABLED !== "false") {
    const { createBookingAutomation } = require("./services/bookingAutomation");
    const { createReconciliationRunner } = require("./utils/reconciliationLifecycle");
    const automation = createBookingAutomation({ db, publish: (...args) => eventQueue.publish(...args) });
    let schemaReady = false;
    automationRunner = createReconciliationRunner({
        reconcile: async (opts) => {
            schemaReady ||= (await pendingMigrations(db)).length === 0;
            return schemaReady ? automation.run(opts) : { skipped: "schema behind" };
        },
        intervalMs: 60000,
        onError: (error) => console.error(JSON.stringify({ event: "booking_automation_failed", code: error.code || error.name })),
    });
    automationRunner.start();
}
pendingMigrations(db).then((pending) => {
	if (pending.length) console.error(`❌ [Schema] The database is missing ${pending.join(", ")}. Bookings and payments will fail until you run: npm run migrate:pending`);
}).catch(() => {}); // /health/ready reports an unreachable database

// Graceful Shutdown: Handle container stops cleanly (Kubernetes / Docker / ECS)
async function gracefulShutdown(signal, exitCode = 0) {
	if (isShuttingDown) return;
	isShuttingDown = true;
	console.log(`\n🛑 [Server] Received ${signal}. Starting graceful shutdown...`);
	setTimeout(() => {
		console.error("⚠️ [Server] Graceful shutdown timed out after 10s. Forcing exit; outbox work remains recoverable.");
		process.exit(1);
	}, 10000).unref();

	try {
		// Finish requests already in progress, but send live chat connections away now: they
		// never end on their own, and the client reconnects to another instance by itself.
		await new Promise((resolve, reject) => {
			httpServer.close((err) => {
				if (err) return reject(err);
				console.log("🔒 [Server] Closed HTTP & WebSocket listener.");
				resolve();
			});
			getIO()?.local.disconnectSockets(true); // local: the other instances keep theirs
			setInterval(() => httpServer.closeIdleConnections(), 100).unref();
		});

		const runners = [reconciliationRunner, automationRunner].filter(Boolean);
		if (runners.length) {
			const drains = await Promise.all(runners.map((runner) => runner.stopAndDrain(4000)));
			if (drains.some((drain) => !drain.drained)) {
				console.warn("⚠️ [Server] Background booking work did not drain within 4s; proceeding with shutdown.");
			}
		}

		if (eventQueue && typeof eventQueue.close === "function") {
			console.log("⏳ [Server] Closing background event queue workers...");
			await eventQueue.close();
		}

		if (db && typeof db.end === "function") {
			console.log("⏳ [Server] Draining PostgreSQL connection pool...");
			await db.end();
		}

		const { closeRedis } = require("./config/redisClient");
		await closeRedis();

		console.log("✅ [Server] Graceful shutdown completed cleanly.");
		process.exit(exitCode);
	} catch (err) {
		console.error("❌ [Server] Error during graceful shutdown:", err);
		process.exit(1);
	}

}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
