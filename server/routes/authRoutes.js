const express = require("express");
const router = express.Router();
const db = require("../config/db");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { OAuth2Client } = require("google-auth-library");
const { customAlphabet } = require("nanoid");
const crypto = require("crypto");
const sendEmail = require("../utils/sendEmail");

const verifyToken = require("../middleware/verifyToken");
const verifyTurnstile = require("../middleware/verifyRecaptcha");
const { authLimiter, addressLimiter } = require("../middleware/rateLimiter");

const { formatName } = require("../utils/formatName");
const { normalizeEmail } = require("../utils/normalizeEmail");
const { default: axios } = require("axios");

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const generateToken = (user) => {
	return jwt.sign(
		{
			id: user.id,
			role: user.role,
			name: user.name,
			email: user.email,
			custom_id: user.custom_id,
		},
		process.env.JWT_SECRET,
		{ expiresIn: "7d" },
	);
};

function generateCustomId(role) {
	const nano = customAlphabet("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", 15);
	if (role === "admin") return "ADM" + nano();
	if (role === "provider") return "SRV" + nano();
	return "CUS" + nano();
}

const getSafeUser = (user) => {
	return {
		id: user.id,
		name: user.name,
		email: user.email,
		role: user.role,
		photo: user.photo,
		custom_id: user.custom_id,
		phone: user.phone,
		isGoogleUser: user.password === "google_auth_user",
		created_at: user.created_at,
	};
};

const cache = require("../utils/cache");
const { kycStatusSql } = require("../utils/kycStatus");

router.post("/logout", verifyToken, (req, res) => {
	const authHeader = req.headers.authorization;
	if (authHeader) {
		const token = authHeader.split(" ")[1];
		if (token) {
			const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
			// Blacklist token in distributed cache for 7 days
			cache.set(`token_revoked:${tokenHash}`, true, 7 * 24 * 60 * 60 * 1000);
		}
	}
	if (req.user?.id) {
		cache.del(`auth_user:${req.user.id}`);
	}
	res.status(200).json({ success: true, message: "Logged out successfully. Token revoked." });
});

router.get("/me", verifyToken, async (req, res) => {
	try {
		const userId = req.user.id;
		const userResult = await db.query(
			`SELECT u.id, u.name, u.email, u.role, u.photo, u.custom_id, u.phone,
			        u.location, u.lat, u.lng, u.bio, u.created_at,
			        p.status AS provider_status,
			        COALESCE(p.is_verified, FALSE) AS is_verified,
			        p.verification_badge,
			        ${kycStatusSql} AS kyc_status,
			        p.kyc_doc_type,
			        CASE WHEN p.kyc_status = 'rejected' THEN COALESCE(p.kyc_rejection_reason, p.rejection_reason) ELSE p.rejection_reason END AS rejection_reason,
			        p.verified_at,
			        p.kyc_submitted_at
			 FROM users u
			 LEFT JOIN providers p ON p.user_id = u.id
			 WHERE u.id = $1`,
			[userId],
		);

		if (userResult.rows.length === 0) {
			return res.status(404).json({ error: "User not found" });
		}

		const user = userResult.rows[0];
		res.json({
			success: true,
			user: {
				...getSafeUser(user),
				location: user.location,
				lat: user.lat,
				lng: user.lng,
				bio: user.bio,
				provider_status: user.provider_status,
				is_verified: user.is_verified,
				verification_badge: user.verification_badge,
				kyc_status: user.kyc_status,
				kyc_doc_type: user.kyc_doc_type,
				rejection_reason: user.rejection_reason,
				verified_at: user.verified_at,
				kyc_submitted_at: user.kyc_submitted_at,
			},
		});
	} catch (err) {
		console.error("GET /me error:", err);
		res.status(500).json({ error: "Failed to fetch session profile" });
	}
});

router.post("/request-email-change", authLimiter, verifyToken, async (req, res) => {
	try {
		const { newEmail } = req.body;
		const userId = req.user.id;

		if (!newEmail || !newEmail.includes("@")) {
			return res.status(400).json({ error: "Invalid email" });
		}

		const takenCheck = await db.query("SELECT id FROM users WHERE email=$1", [
			newEmail,
		]);
		if (takenCheck.rows.length > 0) {
			return res
				.status(400)
				.json({ error: "This email is already in use by another account" });
		}

		const otp = Math.floor(100000 + Math.random() * 900000).toString();
		const otpExpires = Date.now() + 15 * 60 * 1000;

		const hashedOtp = crypto.createHash("sha256").update(otp).digest("hex");
		await db.query(
			`UPDATE users
		SET temp_email=$1, temp_email_otp=$2, temp_email_expires=$3, temp_email_attempts=0
		WHERE id=$4`,
			[newEmail, hashedOtp, otpExpires, userId],
		);

		await sendEmail({
			email: newEmail,
			subject: "Verify your new email address",
			message: `You requested to change your email to this address. \n\n Your verification code is: ${otp} \n\n If this wasn't you, ignore this.`,
		});
		res.json({ message: "Verification code sent to new email!" });
	} catch (err) {
		console.error(err);
		res.status(500).json({ error: "Server error" });
	}
});

router.post("/verify-email-change", authLimiter, verifyToken, async (req, res) => {
	try {
		const { otp } = req.body;
		const userId = req.user.id;

		if (!otp || typeof otp !== "string") {
			return res.status(400).json({ error: "Valid OTP is required" });
		}

		const result = await db.query("SELECT * FROM users WHERE id=$1", [userId]);
		const user = result.rows[0];

		if (!user || !user.temp_email || !user.temp_email_otp) {
			return res.status(400).json({ error: "No pending email change found" });
		}

		if (Date.now() > parseInt(user.temp_email_expires)) {
			return res.status(400).json({ error: "OTP has expired" });
		}

		const hashedOtp = crypto.createHash("sha256").update(otp).digest("hex");
		if (hashedOtp !== user.temp_email_otp) {
			const attempts = (parseInt(user.temp_email_attempts, 10) || 0) + 1;
			if (attempts >= 5) {
				await db.query(
					"UPDATE users SET temp_email = NULL, temp_email_otp = NULL, temp_email_expires = NULL, temp_email_attempts = 0 WHERE id = $1",
					[userId],
				);
				return res.status(400).json({
					error:
						"Too many failed attempts. This OTP has been invalidated for your security.",
				});
			}
			await db.query(
				"UPDATE users SET temp_email_attempts = $1 WHERE id = $2",
				[attempts, userId],
			);
			return res.status(400).json({
				error: `Invalid OTP. ${5 - attempts} attempts remaining.`,
			});
		}
		await db.query(
			`UPDATE users 
             SET email = temp_email, 
                 temp_email = NULL, 
                 temp_email_otp = NULL, 
                 temp_email_expires = NULL,
                 temp_email_attempts = 0
             WHERE id = $1`,
			[userId],
		);
		cache.del(`auth_user:${userId}`);

		res.json({
			message: "Email updated successfully!",
			user: { ...getSafeUser(user), email: user.temp_email },
		});
	} catch (err) {
		console.error(err);
		res.status(500).json({ error: "Server error" });
	}
});

router.post("/google", addressLimiter, async (req, res) => {
	try {
		let { googleToken, lat, lng, location } = req.body;

		const ticket = await client.verifyIdToken({
			idToken: googleToken,
			audience: process.env.GOOGLE_CLIENT_ID,
		});

		const payload = ticket.getPayload();
		const email = normalizeEmail(payload.email);
		const name = formatName(payload.name);
		const picture = payload.picture;

		if (location && (!lat || !lng)) {
			try {
				const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
					location,
				)}`;
				const geoRes = await axios.get(url, {
					headers: { "User-Agent": "TaskGenie/1.0" }, timeout: 3000,
				});
				if (geoRes.data && geoRes.data.length > 0) {
					lat = parseFloat(geoRes.data[0].lat);
					lng = parseFloat(geoRes.data[0].lon);
				}
			} catch (geoErr) {
				console.error("Google Auth Geocoding failed:", geoErr.message);
			}
		} else if (lat && lng && !location) {
			try {
				const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`;
				const geoRes = await axios.get(url, {
					headers: { "User-Agent": "TaskGenie/1.0" }, timeout: 3000,
				});
				if (geoRes.data) {
					const addr = geoRes.data.address;
					const city =
						addr.city || addr.town || addr.village || addr.county || "";
					const state = addr.state || "";

					if (city || state) {
						location = `${city}, ${state}`;
					} else {
						location = geoRes.data.display_name;
					}
				}
			} catch (geoErr) {
				console.error("Google Auth Reverse Geocoding failed:", geoErr.message);
			}
		}

		let result = await db.query(`SELECT * FROM users WHERE email=$1`, [email]);
		let user;

		if (result.rows.length === 0) {
			const insert = await db.query(
				`INSERT INTO users 
                 (name, email, password, photo, custom_id, role, lat, lng, location)
                 VALUES ($1, $2, $3, $4, NULL, NULL, $5, $6, $7)
                 RETURNING *`,
				[name, email, "google_auth_user", picture, lat, lng, location],
			);
			user = insert.rows[0];
		} else {
			user = result.rows[0];
		}

		const token = generateToken(user);

		res.json({ token, user: getSafeUser(user) });
	} catch (err) {
		console.error("Google Auth Error:", err);
		res.status(401).json({ error: "Invalid Google token" });
	}
});

router.post("/register", authLimiter, verifyTurnstile, async (req, res) => {
	try {
		const { name, email, password, role, phone } = req.body;

		const cleanEmail = normalizeEmail(email);
		const cleanName = formatName(name);

		if (!["customer", "provider"].includes(role)) {
			return res.status(400).json({ error: "Invalid role selected" });
		}

		const existingCheck = await db.query(
			"SELECT id FROM users WHERE email=$1",
			[cleanEmail],
		);
		if (existingCheck.rows.length > 0) {
			return res.status(400).json({ error: "Email already exists" });
		}

		const customId = generateCustomId(role);
		const hashed = await bcrypt.hash(password, 10);

		const result = await db.query(
			`INSERT INTO users (name, email, password, role, custom_id, phone)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING *`,
			[cleanName, cleanEmail, hashed, role, customId, phone],
		);

		const newUser = result.rows[0];

		const token = generateToken(newUser);

		res.status(201).json({
			message: "User registered!",
			token,
			user: getSafeUser(newUser),
		});
	} catch (err) {
		if (err.code === "23505") {
			return res.status(400).json({ error: "Email already exists" });
		}
		res.status(500).json({ error: err.message });
	}
});

router.post("/login", authLimiter, verifyTurnstile, async (req, res) => {
	try {
		const { email, password } = req.body;
		const cleanEmail = normalizeEmail(email);

		const result = await db.query(`SELECT * FROM users WHERE email=$1`, [
			cleanEmail,
		]);

		if (result.rows.length === 0) {
			return res.status(400).json({ error: "User not found" });
		}

		const user = result.rows[0];

		if (user.password === "google_auth_user") {
			return res.status(400).json({
				error:
					"You typically sign in with Google. Please use the Google button above.",
			});
		}

		const match = await bcrypt.compare(password, user.password);
		if (!match) {
			return res.status(400).json({ error: "Incorrect password" });
		}

		const token = generateToken(user);

		res.json({ message: "Login success", token, user: getSafeUser(user) });
	} catch (err) {
		res.status(500).json({ error: err.message });
	}
});

router.post("/forgot-password", authLimiter, async (req, res) => {
	const { email } = req.body;

	try {
		const result = await db.query("SELECT * FROM users WHERE email=$1", [
			email,
		]);
		const user = result.rows[0];
		if (!user) {
			return res
				.status(404)
				.json({ error: "User with this email does not exist" });
		}
		const resetToken = crypto.randomBytes(20).toString("hex");

		const resetPasswordToken = crypto
			.createHash("sha256")
			.update(resetToken)
			.digest("hex");

		const resetPasswordExpire = Date.now() + 3600000;

		await db.query(
			"UPDATE users SET reset_password_token=$1,reset_password_expires=$2 WHERE id=$3",
			[resetPasswordToken, resetPasswordExpire, user.id],
		);

		const resetUrl = `${process.env.CLIENT_URL}/reset-password/${resetToken}`;
		const message = `You have requested a password reset for your TaskGenie account.
            Please go to this link to reset your password:
            
            ${resetUrl}
            
            This link is valid for 1 hour.
		`;
		try {
			await sendEmail({
				email: user.email,
				subject: "TaskGenie Password Reset Request",
				message,
			});
			res.json({ message: "Email sent successfully!" });
		} catch (emailError) {
			await db.query(
				"UPDATE users SET reset_password_token = NULL, reset_password_expires = NULL WHERE id = $1",
				[user.id],
			);
			return res.status(500).json({ error: "Email could not be sent" });
		}
	} catch (err) {
		console.error(err);
		res.status(500).json({ error: "Server error" });
	}
});

router.put("/reset-password/:resetToken", authLimiter, async (req, res) => {
	const { resetToken } = req.params;
	const { password } = req.body;

	if (!password || password.length < 6) {
		return res
			.status(400)
			.json({ error: "Password must be at least 6 characters" });
	}
	try {
		const resetPasswordToken = crypto
			.createHash("sha256")
			.update(resetToken)
			.digest("hex");

		const result = await db.query(
			"SELECT * FROM users WHERE reset_password_token = $1 AND reset_password_expires > $2",
			[resetPasswordToken, Date.now()],
		);
		const user = result.rows[0];
		if (!user) {
			return res.status(400).json({ error: "Invalid or expired token" });
		}

		const hashedPassword = await bcrypt.hash(password, 10);
		await db.query(
			`UPDATE users 
             SET password = $1, reset_password_token = NULL, reset_password_expires = NULL 
             WHERE id = $2`,
			[hashedPassword, user.id],
		);
		cache.del(`auth_user:${user.id}`);

		res.json({ message: "Password updated successfully! You can now log in." });
	} catch (err) {
		console.error(err);
		res.status(500).json({ error: "Server error" });
	}
});

router.post("/set-role", verifyToken, async (req, res) => {
	try {
		const { role } = req.body;
		const userId = req.user.id;

		if (!["customer", "provider"].includes(role)) {
			return res.status(400).json({ error: "Invalid role selected" });
		}

		const userRes = await db.query("SELECT role FROM users WHERE id=$1", [
			userId,
		]);
		const existingUser = userRes.rows[0];

		if (existingUser.role) {
			return res.status(403).json({
				error:
					"You have already selected a role. Contact support to change it.",
			});
		}

		const customId = generateCustomId(role);

		const update = await db.query(
			`UPDATE users 
             SET role = $1, custom_id = $2 
             WHERE id = $3 
             RETURNING *`,
			[role, customId, userId],
		);
		cache.del(`auth_user:${userId}`);

		const updatedUser = update.rows[0];
		const newToken = generateToken(updatedUser);

		res.json({
			message: "Role updated!",
			token: newToken,
			user: getSafeUser(updatedUser),
		});
	} catch (err) {
		console.error(err);
		res.status(500).json({ error: err.message });
	}
});



router.post("/update-password", authLimiter, verifyToken, async (req, res) => {
	try {
		const { currentPassword, newPassword } = req.body;
		const userId = req.user.id;

		if (!newPassword || newPassword.length < 8) {
			return res
				.status(400)
				.json({ error: "Password must be at least 8 characters" });
		}
		const userResult = await db.query(
			"SELECT password FROM users WHERE id = $1",
			[userId],
		);

		if (userResult.rows.length === 0) {
			return res.status(404).json({ error: "User not found" });
		}
		const user = userResult.rows[0];
		const isGoogleUser = user.password === "google_auth_user";

		if (!isGoogleUser) {
			if (!currentPassword) {
				return res.status(400).json({ error: "Current password is required" });
			}

			const isMatch = await bcrypt.compare(currentPassword, user.password);
			if (!isMatch) {
				return res.status(401).json({ error: "Incorrect current password" });
			}

			const isSameAsOld = await bcrypt.compare(newPassword, user.password);
			if (isSameAsOld) {
				return res.status(400).json({
					error: "New password cannot be the same as your current password",
				});
			}
		}
		const salt = await bcrypt.genSalt(10);
		const hashedPassword = await bcrypt.hash(newPassword, salt);

		await db.query("UPDATE users SET password = $1 WHERE id = $2", [
			hashedPassword,
			userId,
		]);
		res.json({ message: "Password updated successfully" });
	} catch (err) {
		console.error(err);
		res.status(500).json({ error: "Server error" });
	}
});

module.exports = router;
