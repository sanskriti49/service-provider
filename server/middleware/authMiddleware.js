const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const cache = require("../utils/cache");

// Remember "not revoked" briefly, so this costs one Redis read per session every few
// seconds and not one per request. Logging out clears it on the instance that handled it.
const CHECK_EVERY_MS = 10000;
const checked = new Map();

async function isRevoked(token) {
	const key = `token_revoked:${crypto.createHash("sha256").update(token).digest("hex")}`;
	if (cache.get(key)) return true;
	if (checked.get(key) > Date.now()) return false;
	if (await cache.getAsync(key)) return true;
	if (checked.size >= 5000) checked.clear();
	checked.set(key, Date.now() + CHECK_EVERY_MS);
	return false;
}

module.exports = async (req, res, next) => {
	const authHeader = req.headers.authorization;

	if (!authHeader || !authHeader.startsWith("Bearer ")) {
		return res.status(401).json({ error: "Unauthorized" });
	}
	const token = authHeader.split(" ")[1];
	try {
		const decoded = jwt.verify(token, process.env.JWT_SECRET);
		if (await isRevoked(token)) return res.status(401).json({ error: "Please sign in again" });
		req.user = decoded;
	} catch (err) {
		return res.status(401).json({ error: "Invalid token" });
	}
	next();
};
