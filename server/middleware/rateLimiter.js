const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { rateLimit, ipKeyGenerator } = require("express-rate-limit");
const { ResilientRateStore } = require("./resilientRateStore");
const { getRedisClient, isRedisReady } = require("../config/redisClient");

function isTestEnvironment() {
	return (
		process.env.NODE_ENV === "test" ||
		process.argv.includes("--test") ||
		process.argv.some((a) => typeof a === "string" && a.includes("test"))
	);
}

const limitFrom = (name, fallback) => {
	const value = Number(process.env[name]);
	return Number.isInteger(value) && value > 0 ? value : fallback;
};

const addressKey = (req) => ipKeyGenerator(req.ip || "unknown");

// Only a token we signed counts as a person; anything else falls back to the address,
// so made-up tokens cannot buy a fresh allowance.
function signedInUser(req) {
	if (req.rateLimitUser !== undefined) return req.rateLimitUser;
	req.rateLimitUser = null;
	const token = /^Bearer (\S+)$/.exec(req.headers?.authorization || "")?.[1];
	if (token) {
		try { req.rateLimitUser = jwt.verify(token, process.env.JWT_SECRET).id || null; } catch { /* a visitor */ }
	}
	return req.rateLimitUser;
}
const personKey = (req) => (signedInUser(req) ? `user:${req.rateLimitUser}` : addressKey(req));

/**
 * Creates a resilient rate limiter that uses Redis store if available,
 * falling back to MemoryStore in test environments or if Redis is offline.
 */
function createResilientLimiter(options) {
	let store;
	if (!isTestEnvironment() && (process.env.REDIS_URL || process.env.REDIS_HOST)) {
		getRedisClient(); // start connecting; requests use memory until it is ready
		store = new ResilientRateStore({
			getClient: getRedisClient,
			isReady: isRedisReady,
			prefix: options.prefix || "rl:",
		});
	}

	return rateLimit({
		windowMs: options.windowMs || 15 * 60 * 1000,
		max: options.max || 100,
		standardHeaders: true,
		legacyHeaders: false,
		validate: { trustProxy: false },
		keyGenerator: options.keyGenerator || addressKey,
		message: {
			status: 429,
			error: options.message || "Too many requests from this IP, please try again later.",
		},
		store,
		passOnStoreError: true,
		// Skip rate limiting in tests if requested
		skip: (req) => {
			if (process.env.NODE_ENV === "test" && req.headers["x-test-bypass-ratelimit"]) {
				return true;
			}
			return options.skip?.(req) ?? false;
		},
	});
}

// General use. A family, an office or a whole mobile network can share one address, so
// signed-in people are counted one by one and only visitors are counted by address.
const globalLimiter = createResilientLimiter({
	windowMs: 15 * 60 * 1000,
	max: (req) => (signedInUser(req) ? limitFrom("RATE_LIMIT_USER", 600) : limitFrom("RATE_LIMIT_ADDRESS", 1500)),
	keyGenerator: personKey,
	// Razorpay sends every payment from a few addresses. A refused webhook is a payment we
	// hear about late, and repeated refusals switch it off. Its signature is checked instead.
	skip: (req) => req.method === "POST" && req.originalUrl.split("?")[0] === "/api/bookings/webhook",
	prefix: "rl:global:",
	message: "Too many requests to TaskGenie API, please slow down.",
});

// Sign-in, sign-up and codes. The tight limit is per account and address, so guessing at one
// account is slow without locking out everyone else on that Wi-Fi. The wider one stops a
// single address from trying one password on many accounts.
const accountLimiter = createResilientLimiter({
	windowMs: 15 * 60 * 1000,
	max: 15,
	keyGenerator: (req) => {
		const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
		if (!email) return personKey(req);
		return `${addressKey(req)}|${crypto.createHash("sha256").update(email).digest("base64url").slice(0, 22)}`;
	},
	prefix: "rl:auth:",
	message: "Too many authentication attempts. Please try again after 15 minutes.",
});
const addressLimiter = createResilientLimiter({
	windowMs: 15 * 60 * 1000,
	max: 100,
	prefix: "rl:auth-address:",
	message: "Too many authentication attempts. Please try again after 15 minutes.",
});
const authLimiter = [addressLimiter, accountLimiter];

// Booking and checkout actions: 25 per person in 5 minutes
const bookingLimiter = createResilientLimiter({
	windowMs: 5 * 60 * 1000,
	max: 25,
	keyGenerator: personKey,
	prefix: "rl:booking:",
	message: "Booking rate limit exceeded. Please wait a few moments before creating another reservation.",
});

module.exports = {
	globalLimiter,
	authLimiter,
	addressLimiter,
	bookingLimiter,
	createResilientLimiter,
};
