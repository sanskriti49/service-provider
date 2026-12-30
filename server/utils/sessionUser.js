const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const db = require("../config/db");
const cache = require("./cache");
const { singleFlight } = require("./singleFlight");

/**
 * The person a token belongs to, or null when it is invalid, expired, signed out or its
 * account is gone. A database failure throws instead: it says nothing about the token.
 */
async function sessionUser(token) {
	let decoded;
	try { decoded = jwt.verify(token, process.env.JWT_SECRET); }
	catch { return null; }
	const hash = crypto.createHash("sha256").update(token).digest("hex");
	if (await cache.getAsync(`token_revoked:${hash}`)) return null;
	const id = decoded.id || decoded.userId;
	const key = `auth_user:${id}`;
	const user = await cache.getAsync(key) || await singleFlight(key, async () => {
		const { rows } = await db.query("SELECT id, role, email FROM users WHERE id = $1", [id]);
		if (rows[0]) cache.set(key, rows[0], 60000);
		return rows[0];
	});
	return user ? { user, expiresAt: decoded.exp ? decoded.exp * 1000 : null } : null;
}

module.exports = { sessionUser };
