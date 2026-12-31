const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const db = require("../config/db");
const cache = require("../utils/cache");
const { singleFlight } = require("../utils/singleFlight");

/*
 * A token is a signed pointer to a row in user_sessions. The signature lets us refuse
 * made-up tokens without a query; the row is what makes signing out, changing a password or
 * deleting an account take effect everywhere. Both lookups are cached for half a minute, and
 * ending a session clears that cache on every instance through Redis. If that message is
 * lost, a stopped session can last at most CACHE_MS longer.
 */
const SESSION_DAYS = 7;
const CACHE_MS = 30000;

function deviceLabel(userAgent = "") {
	const ua = String(userAgent);
	const pick = (pairs) => pairs.find(([pattern]) => pattern.test(ua))?.[1];
	const browser = pick([[/Edg/, "Edge"], [/OPR|Opera/, "Opera"], [/SamsungBrowser/, "Samsung Internet"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]]);
	const system = pick([[/Android/, "Android"], [/iPhone|iPod/, "iPhone"], [/iPad/, "iPad"], [/Windows/, "Windows"], [/Mac OS X/, "Mac"], [/CrOS/, "ChromeOS"], [/Linux/, "Linux"]]);
	return browser && system ? `${browser} on ${system}` : browser || system || "Unknown device";
}

/** The profile fields are for the page's first paint. The API never trusts them, only `id` and `sid`. */
function signToken(user, session) {
	return jwt.sign({
		id: user.id, role: user.role, name: user.name, email: user.email, custom_id: user.custom_id,
		sid: session.id, exp: Math.floor(new Date(session.expires_at).getTime() / 1000),
	}, process.env.JWT_SECRET, { algorithm: "HS256" });
}

async function startSession(user, req, client = db, { twoFactor = false } = {}) {
	const { rows: [session] } = await client.query(
		`INSERT INTO user_sessions (user_id, device, expires_at, two_factor_at)
		 VALUES ($1, $2, clock_timestamp() + $3 * INTERVAL '1 day', CASE WHEN $4 THEN clock_timestamp() END) RETURNING id, expires_at`,
		[user.id, deviceLabel(req.headers?.["user-agent"]), SESSION_DAYS, twoFactor]);
	// Old rows go when their owner next signs in, so no separate clean-up job is needed.
	await client.query("DELETE FROM user_sessions WHERE user_id = $1 AND LEAST(expires_at, revoked_at) < clock_timestamp() - INTERVAL '30 days'", [user.id]);
	return signToken(user, session);
}

async function loadUser(id) {
	const key = `auth_user:${id}`;
	return await cache.getAsync(key) || singleFlight(key, async () => {
		const { rows: [user] } = await db.query(
			"SELECT id, role, email, name, custom_id, tokens_valid_after FROM users WHERE id = $1 AND deleted_at IS NULL", [id]);
		if (user) cache.set(key, user, CACHE_MS);
		return user;
	});
}

async function loadSession(id) {
	const key = `auth_session:${id}`;
	return await cache.getAsync(key) || singleFlight(key, async () => {
		const { rows: [session] } = await db.query(
			`SELECT id, user_id, expires_at, two_factor_at, last_seen_at < clock_timestamp() - INTERVAL '10 minutes' AS stale
			 FROM user_sessions WHERE id = $1 AND revoked_at IS NULL AND expires_at > clock_timestamp()`, [id]);
		if (!session) return null;
		const { stale, ...live } = session;
		cache.set(key, live, CACHE_MS);
		// "Last used" only needs to be roughly right, so it costs one write in ten minutes.
		if (stale) db.query("UPDATE user_sessions SET last_seen_at = clock_timestamp() WHERE id = $1", [id]).catch(() => {});
		return live;
	});
}

const legacyKey = (token) => `token_revoked:${crypto.createHash("sha256").update(token).digest("hex")}`;

/**
 * Who a token belongs to, or null when it is invalid, expired, signed out or its account is
 * gone. A database failure throws instead: it says nothing about the token.
 */
async function readSession(token) {
	let decoded;
	// Naming the algorithm stops a token from choosing how it is checked.
	try { decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] }); }
	catch { return null; }
	const id = decoded.id || decoded.userId;
	if (!id) return null;
	const legacy = !decoded.sid;
	if (legacy && await cache.getAsync(legacyKey(token))) return null;
	const [user, session] = await Promise.all([loadUser(id), legacy ? null : loadSession(decoded.sid)]);
	if (!user) return null;
	if (legacy) {
		if (user.tokens_valid_after && decoded.iat * 1000 < new Date(user.tokens_valid_after).getTime()) return null;
	} else if (session?.user_id !== user.id) return null;
	return { user, sessionId: decoded.sid || null, twoFactor: Boolean(session?.two_factor_at), expiresAt: decoded.exp ? decoded.exp * 1000 : null };
}

/** After the change is committed: clears caches everywhere and closes live connections. */
function forget(userId, sessionIds = [], { legacy = false } = {}) {
	cache.del(`auth_user:${userId}`);
	const io = require("../utils/socket").getIO();
	for (const id of sessionIds) {
		cache.del(`auth_session:${id}`);
		io?.in(`session_${id}`).disconnectSockets(true);
	}
	if (legacy) io?.in(`legacy_${userId}`).disconnectSockets(true);
}

/** Makes the next request read this session again, without ending it. */
const refresh = (sessionId) => { if (sessionId) cache.del(`auth_session:${sessionId}`); };

/** Ends every session, or every one but `except`. Call forget() with the result once committed. */
async function revokeAll(userId, { client = db, except = null } = {}) {
	const { rows } = await client.query(
		`UPDATE user_sessions SET revoked_at = clock_timestamp()
		 WHERE user_id = $1 AND revoked_at IS NULL AND id IS DISTINCT FROM $2 RETURNING id`, [userId, except]);
	await client.query("UPDATE users SET tokens_valid_after = clock_timestamp() WHERE id = $1", [userId]);
	return rows.map(({ id }) => id);
}

/** Ends one of this person's sessions. False if it isn't theirs or has already ended. */
async function revokeOne(userId, sessionId) {
	const { rowCount } = await db.query(
		"UPDATE user_sessions SET revoked_at = clock_timestamp() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL", [sessionId, userId]);
	if (rowCount) forget(userId, [sessionId]);
	return rowCount > 0;
}

function revokeLegacyToken(token) {
	cache.set(legacyKey(token), true, SESSION_DAYS * 24 * 60 * 60 * 1000);
}

async function listSessions(userId) {
	return (await db.query(
		`SELECT id, device, created_at, last_seen_at FROM user_sessions
		 WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > clock_timestamp()
		 ORDER BY last_seen_at DESC LIMIT 50`, [userId])).rows;
}

/** A new token for the same session, after the profile inside it changed. */
async function reissue(user, sessionId, req) {
	const session = sessionId && await loadSession(sessionId);
	return session ? signToken(user, session) : startSession(user, req);
}

module.exports = { startSession, readSession, revokeAll, revokeOne, revokeLegacyToken, listSessions, reissue, forget, refresh, deviceLabel };
