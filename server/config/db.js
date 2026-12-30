const path = require("path");
// Prioritize server/.env regardless of process working directory
require("dotenv").config({ path: path.join(__dirname, "../.env") });
require("dotenv").config();
const { Pool, Client } = require("pg");
const tls = require("node:tls");
const { databaseConnectionConfig } = require("./dbConnection");

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
const connection = databaseConnectionConfig(process.env);
const isPgBouncer = process.env.PG_BOUNCER === "true" || (hasDatabaseUrl && process.env.DATABASE_URL.includes("6543"));

// Resilient connection pooling configurations
const poolMax = parseInt(process.env.DB_POOL_MAX || "20", 10);
const poolMin = parseInt(process.env.DB_POOL_MIN || "2", 10);

const baseConfig = {
	max: poolMax,
	min: poolMin,
	idleTimeoutMillis: 30000,          // Close idle connections after 30 seconds
	connectionTimeoutMillis: 5000,     // Return error if connection is not acquired within 5 seconds
	maxUses: 7500,                     // Recycle connection after 7,500 queries to prevent memory leaks
	allowExitOnIdle: true,
};

// No single query or forgotten transaction may hold one of these few connections for long:
// one blocked table would otherwise use them all up and take every page down with it.
const ms = (name, fallback) => {
	const value = Number(process.env[name]);
	return Number.isInteger(value) && value > 0 ? value : fallback;
};
const QUERY_TIMEOUT_MS = ms("DB_QUERY_TIMEOUT_MS", 10000);
const TRANSACTION_LIMITS = `SET LOCAL statement_timeout = ${ms("DB_STATEMENT_TIMEOUT_MS", 15000)};
	SET LOCAL lock_timeout = ${ms("DB_LOCK_TIMEOUT_MS", 8000)};
	SET LOCAL idle_in_transaction_session_timeout = ${ms("DB_IDLE_TRANSACTION_TIMEOUT_MS", 30000)}`;

// Prioritize DATABASE_URL whenever defined (e.g. Neon Cloud), else fall back to local credentials
const poolConfig = hasDatabaseUrl
	? {
			connectionString: connection.connectionString,
			ssl: connection.ssl,
			...baseConfig,
		}
	: {
			user: process.env.DB_USER || process.env.POSTGRES_USER || "postgres",
			host: process.env.DB_HOST || "localhost",
			password: process.env.DB_PASSWORD || process.env.POSTGRES_PASSWORD || "",
			port: parseInt(process.env.DB_PORT || "5432", 10),
			database: process.env.DB_NAME || process.env.POSTGRES_DB || "service_app",
			ssl: connection.ssl,
			...baseConfig,
		};
// pg wraps an existing socket and omits servername for IP addresses. Explicitly
// verify the actual connection host for both IP addresses and DNS names.
if (connection.ssl) {
	const host = new Client(poolConfig).connectionParameters.host;
	poolConfig.ssl.checkServerIdentity = (_name, certificate) => tls.checkServerIdentity(host, certificate);
}
const pool = new Pool(poolConfig);

pool.on("connect", () => {
	if (process.env.NODE_ENV !== "test") {
		console.log("Connected to PostgreSQL");
	}
});

pool.on("error", (err) => {
	// Guard against background idle client disconnects crashing the process
	console.error("❌ DB Engine Pool Error Encountered:", err.message);
});

/**
 * Returns telemetry metrics for PostgreSQL Connection Pool.
 */
function getPoolStats() {
	return {
		totalCount: pool.totalCount,
		idleCount: pool.idleCount,
		waitingCount: pool.waitingCount,
		maxLimit: poolConfig.max,
		isPgBouncerCompatible: isPgBouncer,
	};
}

// Transaction poolers (Neon, PgBouncer) refuse these as connection settings, so they
// travel with BEGIN. That also costs no extra round trip.
const limited = new WeakSet();
async function connect() {
	const client = await pool.connect();
	if (!limited.has(client)) {
		limited.add(client);
		const query = client.query;
		client.query = function (text, ...rest) {
			return query.call(this, text === "BEGIN" ? `BEGIN; ${TRANSACTION_LIMITS}` : text, ...rest);
		};
	}
	return client;
}

module.exports = {
	query: (text, params) => pool.query(typeof text === "string"
		? { text, values: params, query_timeout: QUERY_TIMEOUT_MS }
		: { query_timeout: QUERY_TIMEOUT_MS, ...text }, typeof text === "string" ? undefined : params),
	connect,
	end: () => pool.end(),
	getPoolStats,
	pool,
};
