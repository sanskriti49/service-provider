const crypto = require("node:crypto");
const { OAuth2Client } = require("google-auth-library");
const { customAlphabet } = require("nanoid");
const { default: axios } = require("axios");
const db = require("../config/db");
const eventQueue = require("../utils/eventQueue");
const logger = require("../utils/logger");
const sendEmail = require("../utils/sendEmail");
const sessions = require("../services/sessions");
const twoFactor = require("../services/twoFactor");
const { formatName } = require("../utils/formatName");
const { kycStatusSql } = require("../utils/kycStatus");
const { normalizeEmail } = require("../utils/normalizeEmail");
const { hashPassword, matches } = require("../utils/passwordPolicy");
const { validCoordinates } = require("../utils/location");
const { withTransaction } = require("../utils/transaction");

const google = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const GOOGLE_ONLY = "google_auth_user"; // stands where the hash would be; it can never match
const CODE_ATTEMPTS = 5;

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
// Six digits can be guessed from a plain hash in a moment. Keyed, a leaked table is not enough.
const hashCode = (code) => crypto.createHmac("sha256", process.env.JWT_SECRET).update(`email-change:${code}`).digest("hex");
const nano = customAlphabet("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", 15);
const customIdFor = (role) => ({ admin: "ADM", provider: "SRV" }[role] || "CUS") + nano();

const safeUser = (user) => ({
	id: user.id, name: user.name, email: user.email, role: user.role, photo: user.photo,
	custom_id: user.custom_id, phone: user.phone, isGoogleUser: user.password === GOOGLE_ONLY, created_at: user.created_at,
});

/** Tells the owner, in the same transaction as the change, so neither can happen without the other. */
const alertOwner = (client, email, subject, message) =>
	eventQueue.publish("SEND_EMAIL", { email, subject, message: `${message}\n\nIf this wasn't you, reset your password straight away and contact support.` }, { client });

async function register(req, res) {
	const { name, email, password, role, phone } = req.body;
	const hash = await hashPassword(password);
	const created = await withTransaction(async (client) => {
		// The unique index decides, not an earlier look: two people can ask at the same moment.
		const { rows: [user] } = await client.query(
			`INSERT INTO users (name, email, password, role, custom_id, phone) VALUES ($1, $2, $3, $4, $5, $6)
			 ON CONFLICT (email) DO NOTHING RETURNING *`,
			[formatName(name), normalizeEmail(email), hash, role, customIdFor(role), phone || null]);
		return user && { user, token: await sessions.startSession(user, req, client) };
	});
	if (!created) return res.status(400).json({ error: "Email already exists" });
	res.status(201).json({ message: "User registered!", token: created.token, user: safeUser(created.user) });
}

async function login(req, res) {
	const { rows: [user] } = await db.query("SELECT * FROM users WHERE email = $1 AND deleted_at IS NULL", [normalizeEmail(req.body.email)]);
	// One answer, in the same time, whether or not the account exists. Otherwise this page
	// tells anyone who asks which people use TaskGenie.
	if (!await matches(req.body.password, user?.password)) {
		return res.status(401).json({ error: "That email and password don't match. If you joined with Google, use the Google button." });
	}
	const challenge = await twoFactor.challengeFor(user);
	if (challenge) return res.json({ two_factor_required: true, challenge });
	res.json({ message: "Login success", token: await sessions.startSession(user, req), user: safeUser(user) });
}

async function finishLogin(req, res) {
	const user = await twoFactor.userFromChallenge(req.body.challenge);
	if (!user) return res.status(401).json({ error: "That took too long. Sign in again.", code: "CHALLENGE_EXPIRED" });
	if (!await twoFactor.verify(user.id, req.body.code)) return res.status(401).json({ error: "That code didn't work. Wait for the next one and try again." });
	res.json({ message: "Login success", token: await sessions.startSession(user, req, db, { twoFactor: true }), user: safeUser(user) });
}

async function twoFactorStatus(req, res) {
	res.json({ ...await twoFactor.status(req.user.id), passed: req.twoFactor, has_password: (await db.query("SELECT password <> $2 AS yes FROM users WHERE id = $1", [req.user.id, GOOGLE_ONLY])).rows[0].yes });
}

const adminsOnly = (req, res) => (req.user.role === "admin" ? false : res.status(403).json({ error: "Two-step sign-in is for administrators." }));

async function setUpTwoFactor(req, res) {
	if (adminsOnly(req, res)) return;
	const { rows: [user] } = await db.query("SELECT * FROM users WHERE id = $1", [req.user.id]);
	// Someone at an unlocked computer must not be able to connect their own phone.
	if (user.password !== GOOGLE_ONLY && !await matches(req.body.password || "", user.password)) return res.status(400).json({ error: "That password isn't right." });
	if ((await twoFactor.status(user.id)).enabled && !(req.body.code && await twoFactor.verify(user.id, req.body.code))) {
		return res.status(400).json({ error: "Enter a code from your current app, or a recovery code." });
	}
	res.json(await twoFactor.begin(user));
}

async function confirmTwoFactor(req, res) {
	if (adminsOnly(req, res)) return;
	const { user } = req;
	const done = await withTransaction(async (client) => {
		const codes = await twoFactor.confirm(user.id, req.body.code, client);
		if (!codes) return null;
		// Every other session began without the second step, or with the old phone.
		const ended = await sessions.revokeAll(user.id, { client, except: req.sessionId });
		if (req.sessionId) await client.query("UPDATE user_sessions SET two_factor_at = clock_timestamp() WHERE id = $1", [req.sessionId]);
		await alertOwner(client, user.email, "Two-step sign-in was set up", "An authenticator app was just connected to your administrator account, and other devices were signed out.");
		return { codes, ended, token: req.sessionId ? undefined : await sessions.startSession(user, req, client, { twoFactor: true }) };
	});
	if (!done) return res.status(400).json({ error: "That code didn't work. Check your phone's clock and try the next one." });
	sessions.forget(user.id, done.ended, { legacy: true });
	sessions.refresh(req.sessionId);
	res.json({ recovery_codes: done.codes, token: done.token });
}

async function logout(req, res) {
	if (req.sessionId) await sessions.revokeOne(req.user.id, req.sessionId);
	else sessions.revokeLegacyToken(req.token);
	res.json({ success: true, message: "Signed out" });
}

async function me(req, res) {
	const { rows: [user] } = await db.query(
		`SELECT u.*, p.status AS provider_status, COALESCE(p.is_verified, FALSE) AS is_verified, p.verification_badge,
		        ${kycStatusSql} AS kyc_status, p.kyc_doc_type, p.verified_at, p.kyc_submitted_at,
		        CASE WHEN p.kyc_status = 'rejected' THEN COALESCE(p.kyc_rejection_reason, p.rejection_reason) ELSE p.rejection_reason END AS rejection_reason
		 FROM users u LEFT JOIN providers p ON p.user_id = u.id WHERE u.id = $1`, [req.user.id]);
	if (!user) return res.status(404).json({ error: "User not found" });
	const more = {};
	for (const field of ["location", "address", "lat", "lng", "bio", "provider_status", "is_verified", "verification_badge", "kyc_status",
		"kyc_doc_type", "rejection_reason", "verified_at", "kyc_submitted_at"]) more[field] = user[field];
	res.json({ success: true, user: { ...safeUser(user), ...more } });
}

/** Fills in the half of a visitor's position we weren't given. Signing in never waits long for it. */
async function describePlace({ lat, lng, location }) {
	const position = validCoordinates(lat, lng) ? { lat, lng } : { lat: null, lng: null };
	const ask = (path) => axios.get(`https://nominatim.openstreetmap.org/${path}`, { headers: { "User-Agent": "TaskGenie/1.0" }, timeout: 3000 });
	try {
		if (location && position.lat === null) {
			const { data } = await ask(`search?format=json&q=${encodeURIComponent(location)}`);
			if (data?.length) return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon), location };
		} else if (!location && position.lat !== null) {
			const { data } = await ask(`reverse?format=json&lat=${lat}&lon=${lng}`);
			const place = data?.address || {};
			const city = place.city || place.town || place.village || place.county;
			return { ...position, location: [city, place.state].filter(Boolean).join(", ") || data?.display_name || null };
		}
	} catch (error) { logger.warn({ code: error.code }, "place lookup failed"); }
	return { ...position, location: location || null };
}

async function googleSignIn(req, res) {
	let person;
	try { person = (await google.verifyIdToken({ idToken: req.body.googleToken, audience: process.env.GOOGLE_CLIENT_ID })).getPayload(); }
	catch { return res.status(401).json({ error: "Invalid Google token" }); }
	// Google also signs in addresses nobody has confirmed. Those prove nothing about the inbox.
	if (!person?.email || person.email_verified !== true) return res.status(403).json({ error: "Confirm your email address with Google first, then try again." });
	const email = normalizeEmail(person.email);
	const find = "SELECT * FROM users WHERE email = $1 AND deleted_at IS NULL";
	const known = (await db.query(find, [email])).rows[0];
	const place = known ? null : await describePlace(req.body);

	const result = await withTransaction(async (client) => {
		if (!known) {
			await client.query(
				`INSERT INTO users (name, email, password, photo, custom_id, role, lat, lng, location, email_verified_at)
				 VALUES ($1, $2, $3, $4, NULL, NULL, $5, $6, $7, clock_timestamp()) ON CONFLICT (email) DO NOTHING`,
				[formatName(person.name || email.split("@")[0]), email, GOOGLE_ONLY, person.picture, place.lat, place.lng, place.location]);
		}
		let { rows: [user] } = await client.query(`${find} FOR UPDATE`, [email]);
		let ended = null;
		if (!user.email_verified_at) {
			// Someone registered this address with a password but never proved it was theirs.
			// The person here just did, so that password and its sessions stop working. Otherwise
			// a stranger could register your address first and wait for you to move in.
			if (user.password !== GOOGLE_ONLY) {
				ended = await sessions.revokeAll(user.id, { client });
				await eventQueue.publish("SEND_EMAIL", { email, subject: "Your TaskGenie password was removed",
					message: "You just signed in with Google. This account also had a password, but nobody had ever confirmed the email address, so we removed that password and signed out its devices. You can set a new one in your settings." }, { client });
			}
			({ rows: [user] } = await client.query(
				"UPDATE users SET password = $2, email_verified_at = clock_timestamp() WHERE id = $1 RETURNING *", [user.id, GOOGLE_ONLY]));
		}
		// Google proves who they are, not that they hold the phone.
		const challenge = await twoFactor.challengeFor(user, client);
		return { user, ended, challenge, token: challenge ? null : await sessions.startSession(user, req, client) };
	});
	if (result.ended) sessions.forget(result.user.id, result.ended, { legacy: true });
	if (result.challenge) return res.json({ two_factor_required: true, challenge: result.challenge });
	res.json({ token: result.token, user: safeUser(result.user) });
}

async function setRole(req, res) {
	const { role } = req.body;
	// "role IS NULL" is part of the write, so two quick taps can't both choose.
	const { rows: [user] } = await db.query("UPDATE users SET role = $1, custom_id = $2 WHERE id = $3 AND role IS NULL RETURNING *", [role, customIdFor(role), req.user.id]);
	if (!user) return res.status(403).json({ error: "You have already selected a role. Contact support to change it." });
	sessions.forget(user.id);
	res.json({ message: "Role updated!", token: await sessions.reissue(user, req.sessionId, req), user: safeUser(user) });
}

async function forgotPassword(req, res) {
	// Answer first: neither the words nor the time taken say whether the account exists.
	res.json({ message: "If that address has a TaskGenie account, a reset link is on its way." });
	try {
		const token = crypto.randomBytes(32).toString("base64url");
		const { rows: [user] } = await db.query(
			`UPDATE users SET reset_password_token = $1, reset_password_expires = $2
			 WHERE email = $3 AND deleted_at IS NULL RETURNING email`, [sha256(token), Date.now() + 3600000, normalizeEmail(req.body.email)]);
		// Sent directly and not through the outbox, which would keep a working link in the database.
		if (user) await sendEmail({
			email: user.email, subject: "TaskGenie Password Reset Request",
			message: `You asked to reset your TaskGenie password. Open this link to choose a new one:\n\n${process.env.CLIENT_URL}/reset-password/${token}\n\nIt works once, for 1 hour. If you didn't ask for this, you can ignore it.`,
		});
	} catch (error) { logger.error({ code: error.code || error.name }, "reset email failed"); }
}

async function resetPassword(req, res) {
	const token = sha256(req.params.resetToken);
	const live = "reset_password_token = $1 AND reset_password_expires > $2 AND deleted_at IS NULL";
	const refused = () => res.status(400).json({ error: "Invalid or expired token" });
	// Hashing is slow on purpose, so made-up links are turned away before it.
	if (!(await db.query(`SELECT 1 FROM users WHERE ${live}`, [token, Date.now()])).rowCount) return refused();
	const hash = await hashPassword(req.body.password);
	const done = await withTransaction(async (client) => {
		// Checking and clearing the link in one statement is what makes it work only once.
		const { rows: [user] } = await client.query(
			`UPDATE users SET password = $3, reset_password_token = NULL, reset_password_expires = NULL,
			 email_verified_at = COALESCE(email_verified_at, clock_timestamp()) WHERE ${live} RETURNING id, email`, [token, Date.now(), hash]);
		if (!user) return null;
		const ended = await sessions.revokeAll(user.id, { client });
		await alertOwner(client, user.email, "Your TaskGenie password was reset", "Your password was just reset, and every device was signed out.");
		return { id: user.id, ended };
	});
	if (!done) return refused();
	sessions.forget(done.id, done.ended, { legacy: true });
	res.json({ message: "Password updated successfully! You can now log in." });
}

async function updatePassword(req, res) {
	const { currentPassword, newPassword } = req.body;
	const { rows: [user] } = await db.query("SELECT * FROM users WHERE id = $1", [req.user.id]);
	if (user.password !== GOOGLE_ONLY) {
		if (!currentPassword) return res.status(400).json({ error: "Current password is required" });
		if (!await matches(currentPassword, user.password)) return res.status(401).json({ error: "Incorrect current password" });
		if (currentPassword === newPassword) return res.status(400).json({ error: "New password cannot be the same as your current password" });
	}
	const hash = await hashPassword(newPassword);
	const done = await withTransaction(async (client) => {
		// Only if nobody changed it meanwhile, for example through a reset link.
		const changed = await client.query("UPDATE users SET password = $1, reset_password_token = NULL, reset_password_expires = NULL WHERE id = $2 AND password = $3", [hash, user.id, user.password]);
		if (!changed.rowCount) return null;
		const ended = await sessions.revokeAll(user.id, { client, except: req.sessionId });
		await alertOwner(client, user.email, "Your TaskGenie password was changed", "Your password was just changed, and your other devices were signed out.");
		return { ended, token: req.sessionId ? undefined : await sessions.startSession(user, req, client) };
	});
	if (!done) return res.status(409).json({ error: "Your password was just changed somewhere else. Sign in again." });
	sessions.forget(user.id, done.ended, { legacy: true });
	res.json({ message: "Password updated. Your other devices were signed out.", token: done.token });
}

async function requestEmailChange(req, res) {
	const email = normalizeEmail(req.body.newEmail);
	if ((await db.query("SELECT 1 FROM users WHERE email = $1", [email])).rowCount) return res.status(400).json({ error: "This email is already in use by another account" });
	const code = String(crypto.randomInt(100000, 1000000)); // Math.random can be predicted
	await db.query("UPDATE users SET temp_email = $1, temp_email_otp = $2, temp_email_expires = $3, temp_email_attempts = 0 WHERE id = $4",
		[email, hashCode(code), Date.now() + 15 * 60 * 1000, req.user.id]);
	try {
		await sendEmail({ email, subject: "Verify your new email address", message: `You asked to use this address for TaskGenie.\n\nYour verification code is: ${code}\n\nIf this wasn't you, ignore this.` });
	} catch { return res.status(503).json({ error: "We couldn't send the code. Please try again in a moment." }); }
	res.json({ message: "Verification code sent to new email!" });
}

async function verifyEmailChange(req, res) {
	const id = req.user.id;
	// Every guess is counted before it is checked, in one statement. Counting afterwards lets
	// a burst of simultaneous guesses share a single attempt.
	const { rows: [pending] } = await db.query(
		`UPDATE users SET temp_email_attempts = temp_email_attempts + 1
		 WHERE id = $1 AND temp_email IS NOT NULL AND temp_email_otp IS NOT NULL AND temp_email_attempts < $2
		 RETURNING temp_email_otp, temp_email_attempts, temp_email_expires, email`, [id, CODE_ATTEMPTS]);
	const cancel = () => db.query("UPDATE users SET temp_email = NULL, temp_email_otp = NULL, temp_email_expires = NULL, temp_email_attempts = 0 WHERE id = $1 AND temp_email_otp = $2", [id, pending.temp_email_otp]);
	if (!pending) return res.status(400).json({ error: "No pending email change found" });
	if (Date.now() > Number(pending.temp_email_expires)) { await cancel(); return res.status(400).json({ error: "OTP has expired" }); }
	if (!crypto.timingSafeEqual(Buffer.from(hashCode(req.body.otp)), Buffer.from(pending.temp_email_otp.padEnd(64).slice(0, 64)))) {
		const left = CODE_ATTEMPTS - pending.temp_email_attempts;
		if (left > 0) return res.status(400).json({ error: `Invalid OTP. ${left} attempts remaining.` });
		await cancel();
		return res.status(400).json({ error: "Too many failed attempts. This OTP has been invalidated for your security." });
	}
	let user;
	try {
		user = await withTransaction(async (client) => {
			const { rows: [updated] } = await client.query(
				`UPDATE users SET email = temp_email, email_verified_at = clock_timestamp(), temp_email = NULL, temp_email_otp = NULL,
				 temp_email_expires = NULL, temp_email_attempts = 0, reset_password_token = NULL, reset_password_expires = NULL
				 WHERE id = $1 AND temp_email_otp = $2 RETURNING *`, [id, pending.temp_email_otp]);
			// To the old address: whoever took over an account would rather it heard nothing.
			if (updated) await alertOwner(client, pending.email, "Your TaskGenie email was changed", "The email address on your account was just changed.");
			return updated;
		});
	} catch (error) {
		if (error.code !== "23505") throw error;
		await cancel();
		return res.status(409).json({ error: "This email is already in use by another account" });
	}
	if (!user) return res.status(400).json({ error: "No pending email change found" });
	sessions.forget(id);
	res.json({ message: "Email updated successfully!", user: safeUser(user) });
}

async function listSessions(req, res) {
	const rows = await sessions.listSessions(req.user.id);
	res.json({ sessions: rows.map((session) => ({ ...session, current: session.id === req.sessionId })) });
}

async function endSession(req, res) {
	if (!await sessions.revokeOne(req.user.id, req.params.id)) return res.status(404).json({ error: "That device is already signed out" });
	res.json({ success: true });
}

async function endOtherSessions(req, res) {
	const ended = await sessions.revokeAll(req.user.id, { except: req.sessionId });
	const token = req.sessionId ? undefined : await sessions.startSession(req.user, req);
	sessions.forget(req.user.id, ended, { legacy: true });
	res.json({ success: true, ended: ended.length, token });
}

module.exports = { register, login, finishLogin, twoFactorStatus, setUpTwoFactor, confirmTwoFactor, logout, me, googleSignIn, setRole, forgotPassword, resetPassword, updatePassword,
	requestEmailChange, verifyEmailChange, listSessions, endSession, endOtherSessions };
