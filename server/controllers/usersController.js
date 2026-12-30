require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const { coordinateFields, pairedCoordinates, validCoordinates } = require("../utils/location");
const cache = require("../utils/cache");
const db = require("../config/db");
const { passwordRule, hashPassword } = require("../utils/passwordPolicy");
const { deleteAccount } = require("../services/accountDeletion");
const Joi = require("joi");
const { customAlphabet } = require("nanoid");
const { normalizeEmail } = require("../utils/normalizeEmail");
const cloudinary = require("cloudinary").v2;
const streamifier = require("streamifier");

cloudinary.config({
	cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
	api_key: process.env.CLOUDINARY_API_KEY,
	api_secret: process.env.CLOUDINARY_API_SECRET,
});

const userSchema = Joi.object({
	name: Joi.string().min(3).max(100).required(),
	email: Joi.string().email().lowercase().required(),
	phone: Joi.string()
		.pattern(/^\+91 ?[6-9]\d{9}$/)
		.message(
			"Phone must be a valid Indian number (+91 followed by 10 digits starting with 6-9)",
		)
		.required(),
	password: passwordRule,
	role: Joi.string().valid("customer", "provider").required(),
	location: Joi.string().optional(),
	address: Joi.string().optional(),
	lat: coordinateFields.lat.allow(null).optional(),
	lng: coordinateFields.lng.allow(null).optional(),
	photo: Joi.string().allow("").optional(),
	bio: Joi.string().max(500).optional(),
}).custom(pairedCoordinates);

const userUpdateSchema = Joi.object({
	name: Joi.string().min(3).max(100).optional(),
	email: Joi.string().email().optional(),
	phone: Joi.string()
		.pattern(/^\+91 ?[6-9]\d{9}$/)
		.message(
			"Phone must be a valid Indian number (+91 followed by 10 digits starting with 6-9)",
		)
		.optional(),
	password: Joi.forbidden().messages({ "any.unknown": "Use Change password in your settings" }),

	location: Joi.string().allow("").optional(),
	address: Joi.string().allow("").optional(),
	bio: Joi.string().max(500).allow("").optional(),
	photo: Joi.string().allow("").optional(),

	lat: coordinateFields.lat.allow(null).optional(),
	lng: coordinateFields.lng.allow(null).optional(),
}).custom(pairedCoordinates);

function generateCustomId(role) {
	const nano = customAlphabet("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", 15);

	if (role === "provider") return "SRV" + nano();
	return "CUS" + nano();
}

async function createUser(req, res, next) {
	const { error, value } = userSchema.validate(req.body);
	if (error) {
		return res.status(400).json({ error: error.details[0].message });
	}

	const { name, email, phone, password, role, location, photo, bio, lat, lng } =
		value;
	const cleanEmail = normalizeEmail(email);
	try {
		const customId = generateCustomId(role);
		const hashed = await hashPassword(password);

		const result = await db.query(
			`INSERT INTO users(name, email, phone, role, custom_id, password, location, photo, bio, lat, lng)
			 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
			 RETURNING id, name, email, role, custom_id`,
			[
				name,
				cleanEmail,
				phone,
				role,
				customId,
				hashed,
				location,
				photo,
				bio,
				lat,
				lng,
			],
		);

		if (role === "provider") {
			await db.query(
				`INSERT INTO providers (user_id, rating, availability)
				VALUES ($1,NULL, '[]')
				ON CONFLICT (user_id) DO NOTHING`,
				[result.rows[0].id],
			);
		}
		res.status(201).json({
			message: "User created successfully!",
			user: result.rows[0],
		});
	} catch (err) {
		next(err);
	}
}
async function getUsers(req, res, next) {
	try {
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
		const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
		const result = await db.query(
			`SELECT id,name,email,phone,role,custom_id,photo,bio,location,lat,lng,created_at FROM users WHERE deleted_at IS NULL
			 ORDER BY created_at DESC, id LIMIT $1 OFFSET $2`,
			[limit, (page - 1) * limit],
		);
		res.json(result.rows);
	} catch (err) {
		next(err);
	}
}

async function getUserByCustomId(req, res, next) {
	try {
		const { custom_id } = req.params;

		const result = await db.query(
			`SELECT id, name, email,phone, role, custom_id, photo, bio, location, lat, lng, created_at
            FROM users WHERE custom_id=$1 AND deleted_at IS NULL`,
			[custom_id],
		);
		if (result.rows.length === 0) {
			return res.status(404).json({ error: "User not found" });
		}
		const user = result.rows[0];
		if (req.user?.id !== user.id && req.user?.role !== "admin") {
			// These IDs are printed on public provider pages. Contact details and home
			// coordinates are not for whoever types one in.
			for (const field of ["email", "phone", "lat", "lng"]) delete user[field];
		}
		res.json(user);
	} catch (err) {
		next(err);
	}
}

async function updateUser(req, res, next) {
	const { error, value } = userUpdateSchema.validate(req.body);
	if (error) {
		return res.status(400).json({ error: error.details[0].message });
	}

	const id = req.params.id;
	const { email, ...updates } = value;
	// Settings forms send the whole profile, so an unchanged address is fine. A new one has to
	// be proved with a code first, or a borrowed session would be enough to take the account.
	if (email) {
		const { rows: [current] } = await db.query("SELECT email FROM users WHERE id = $1", [id]);
		if (current && normalizeEmail(email) !== current.email) return res.status(400).json({ error: "To change your email, confirm the new address with a code first." });
	}

	if (req.file) {
		try {
			if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
				const result = await new Promise((resolve, reject) => {
					const stream = cloudinary.uploader.upload_stream(
						{ folder: "profile_photos" },
						(err, res) => {
							if (err) reject(err);
							else resolve(res);
						},
					);
					streamifier.createReadStream(req.file.buffer).pipe(stream);
				});
				updates.photo = result.secure_url;
			} else {
				const { uploadBufferToS3 } = require("../config/s3");
				const ext = req.file.mimetype ? req.file.mimetype.split("/")[1] || "jpg" : "jpg";
				const key = `profiles/${id}_${Date.now()}.${ext}`;
				const s3Res = await uploadBufferToS3({
					buffer: req.file.buffer,
					key,
					contentType: req.file.mimetype || "image/jpeg",
				});
				updates.photo = s3Res.fileUrl;
			}
		} catch (uploadErr) {
			console.error("Profile image upload failed:", uploadErr);
			return res.status(500).json({ error: "Profile image upload failed" });
		}
	}

	try {
  // A city label is not a confirmed service base. Never silently geocode its first result.
  if ((updates.location !== undefined || updates.address !== undefined) && !validCoordinates(updates.lat,updates.lng)) {
   const current=await db.query("SELECT location,address FROM users WHERE id=$1",[id]);
   const previous=current.rows[0];
   if(previous && ((updates.location !== undefined && updates.location.trim()!==(previous.location||"").trim()) || (updates.address !== undefined && updates.address.trim()!==(previous.address||"").trim()))) {updates.lat=null;updates.lng=null;}
  }

		const fields = [];
		const values = [];
		let index = 1;

		for (const [key, val] of Object.entries(updates)) {
			fields.push(`"${key}" = $${index}`);
			values.push(typeof val === "string" && val.trim() === "" ? null : val);
			index++;
		}

		if (fields.length === 0 && !req.file) {
			return res
				.status(400)
				.json({ message: "No explicit changes detected to process update" });
		}

		values.push(id);

		const query = `
            UPDATE users
            SET ${fields.join(", ")}
            WHERE id = $${index}
            RETURNING id, name, email, phone, role, location, address, lat, lng, photo, bio, created_at
        `;

		const result = await db.query(query, values);
		if (typeof cache.del === "function") cache.del(`auth_user:${id}`);
		if (typeof cache.delPattern === "function") cache.delPattern("providers_");

		if (result.rowCount === 0) {
			return res.status(404).json({ message: "User not found" });
		}

		res.json({
			message: "User updated successfully",
			user: result.rows[0],
		});
	} catch (err) {
		next(err);
	}
}

async function deleteUser(req, res) {
	if (!await deleteAccount(req.params.id)) return res.status(404).json({ error: "User not found" });
	cache.delPattern("providers_");
	res.json({ message: "User deleted successfully" });
}

module.exports = {
	createUser,
	getUsers,
	getUserByCustomId,
	updateUser,
	deleteUser,
	userSchema,
	userUpdateSchema,
};
