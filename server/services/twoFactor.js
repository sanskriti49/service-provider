const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const QRCode = require("qrcode");
const { TOTP, Secret } = require("otpauth");
const db = require("../config/db");

const PERIOD = 30, ATTEMPTS = 5, LOCK = "15 minutes", AUDIENCE = "taskgenie-second-step";
const refuse = (status, message) => Object.assign(new Error(message), { status });
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

// A copy of the database alone must not be enough to make codes. The key stays outside it.
const key = () => Buffer.from(crypto.hkdfSync("sha256", process.env.TWO_FACTOR_KEY || process.env.JWT_SECRET, "", "two-factor-secret", 32));

function seal(text, userId) {
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
	cipher.setAAD(Buffer.from(userId)); // so one person's secret can't be pasted into another's row
	const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
	return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

function unseal(sealed, userId) {
	const data = Buffer.from(sealed, "base64");
	const decipher = crypto.createDecipheriv("aes-256-gcm", key(), data.subarray(0, 12), { authTagLength: 16 });
	decipher.setAAD(Buffer.from(userId));
	decipher.setAuthTag(data.subarray(12, 28));
	try { return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8"); }
	catch { throw new Error("Two-step secret can't be read. Was TWO_FACTOR_KEY or JWT_SECRET changed?"); }
}

const totp = (secret, label = "") => new TOTP({ issuer: "TaskGenie", label, secret: Secret.fromBase32(secret), period: PERIOD });

/** Which 30-second step a code belongs to, or null. One step either side forgives a slow clock. */
function stepOf(secret, code) {
	const timestamp = Date.now();
	const delta = totp(secret).validate({ token: code, timestamp, window: 1 });
	return delta === null ? null : Math.floor(timestamp / 1000 / PERIOD) + delta;
}

async function status(userId) {
	const { rows: [row] } = await db.query("SELECT enabled_at, CARDINALITY(recovery_codes) AS codes FROM user_two_factor WHERE user_id = $1", [userId]);
	return { enabled: Boolean(row?.enabled_at), recovery_codes_left: row?.enabled_at ? row.codes : 0 };
}

/** After a correct password: null if that is enough, or a short-lived ticket for the second step. */
async function challengeFor(user, client = db) {
	const { rowCount } = await client.query("SELECT 1 FROM user_two_factor WHERE user_id = $1 AND enabled_at IS NOT NULL", [user.id]);
	// It has no "id" and its own audience, so it can never be used as a session.
	return rowCount ? jwt.sign({ at: Date.now() }, process.env.JWT_SECRET, { algorithm: "HS256", subject: user.id, audience: AUDIENCE, expiresIn: "5m" }) : null;
}

async function userFromChallenge(challenge) {
	let ticket;
	try { ticket = jwt.verify(challenge, process.env.JWT_SECRET, { algorithms: ["HS256"], audience: AUDIENCE }); }
	catch { return null; }
	const { rows: [user] } = await db.query("SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL", [ticket.sub]);
	// A password changed in between ends the attempt that began with the old one. "at" is in
	// milliseconds; the standard "iat" is whole seconds, too coarse for things done in a row.
	return user && !(user.tokens_valid_after && ticket.at < new Date(user.tokens_valid_after).getTime()) ? user : null;
}

/** Checks a code from the app or a recovery code. Each works once, and five tries are allowed. */
async function verify(userId, input) {
	const code = String(input).replace(/[\s-]/g, "").toUpperCase();
	// Counted before it is checked, in one statement, so a burst of guesses gets no extra tries.
	const { rows: [row] } = await db.query(
		`UPDATE user_two_factor SET
			attempts = CASE WHEN attempts_since < clock_timestamp() - $2::interval THEN 1 ELSE attempts + 1 END,
			attempts_since = CASE WHEN attempts = 0 OR attempts_since < clock_timestamp() - $2::interval THEN clock_timestamp() ELSE attempts_since END
		 WHERE user_id = $1 AND enabled_at IS NOT NULL AND (attempts < $3 OR attempts_since < clock_timestamp() - $2::interval)
		 RETURNING secret`, [userId, LOCK, ATTEMPTS]);
	if (!row) throw refuse(429, "Too many wrong codes. Try again in 15 minutes.");
	if (/^\d{6}$/.test(code)) {
		const step = stepOf(unseal(row.secret, userId), code);
		// "last_step < step" is part of the write: a code seen over a shoulder is already used.
		return step !== null && (await db.query("UPDATE user_two_factor SET last_step = $2, attempts = 0 WHERE user_id = $1 AND last_step < $2", [userId, step])).rowCount > 0;
	}
	const hash = sha256(code);
	return (await db.query("UPDATE user_two_factor SET recovery_codes = ARRAY_REMOVE(recovery_codes, $2), attempts = 0 WHERE user_id = $1 AND $2 = ANY(recovery_codes)", [userId, hash])).rowCount > 0;
}

/** A new secret to scan. Any current one keeps working until the new one is confirmed. */
async function begin(user) {
	const secret = new Secret({ size: 20 }).base32;
	await db.query(
		`INSERT INTO user_two_factor (user_id, pending_secret) VALUES ($1, $2)
		 ON CONFLICT (user_id) DO UPDATE SET pending_secret = EXCLUDED.pending_secret`, [user.id, seal(secret, user.id)]);
	return { secret, qr: await QRCode.toDataURL(totp(secret, user.email).toString(), { margin: 1, width: 220 }) };
}

/** Turns it on once the app proves it works. Returns the recovery codes, or null for a wrong code. */
async function confirm(userId, code, client) {
	const { rows: [row] } = await client.query("SELECT pending_secret FROM user_two_factor WHERE user_id = $1 FOR UPDATE", [userId]);
	if (!row?.pending_secret) throw refuse(409, "Start again and scan the new QR code.");
	const step = stepOf(unseal(row.pending_secret, userId), code);
	if (step === null) return null;
	const codes = Array.from({ length: 10 }, () => crypto.randomBytes(8).toString("hex").toUpperCase());
	await client.query(
		`UPDATE user_two_factor SET secret = pending_secret, pending_secret = NULL, enabled_at = clock_timestamp(),
		 last_step = $2, attempts = 0, recovery_codes = $3 WHERE user_id = $1`, [userId, step, codes.map(sha256)]);
	return codes.map((value) => value.match(/.{4}/g).join("-"));
}

module.exports = { status, challengeFor, userFromChallenge, verify, begin, confirm };
