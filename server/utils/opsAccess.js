const crypto = require("node:crypto");

const digest = (value) => crypto.createHash("sha256").update(value).digest();

/**
 * Who may see metrics and health details. On a live site that needs METRICS_TOKEN: queue
 * sizes, routes and error rates tell a stranger what to aim at and whether it is working.
 */
module.exports = function opsAccess(req, env = process.env) {
	if (env.NODE_ENV !== "production" && !env.METRICS_TOKEN) return true;
	const sent = /^Bearer (\S+)$/.exec(req.headers.authorization || "")?.[1];
	return Boolean(env.METRICS_TOKEN && sent && crypto.timingSafeEqual(digest(sent), digest(env.METRICS_TOKEN)));
};
