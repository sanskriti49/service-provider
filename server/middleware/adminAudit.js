const db = require("../config/db");
const logger = require("../utils/logger");
const { requestId } = require("../utils/requestContext");

const SECRET = /password|otp|token|secret|account_number|doc_number|^code$/i;
const withoutSecrets = (key, value) => (SECRET.test(key) ? "[hidden]" : value);

/**
 * Records who did what before it happens, then fills in the result. If the record can't be
 * written the action doesn't run: a change nobody can trace is worse than one that waits.
 */
module.exports = async function adminAudit(req, res, next) {
	if (req.user?.role !== "admin" || ["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
	const body = JSON.stringify(req.body ?? {}, withoutSecrets);
	const { rows: [entry] } = await db.query(
		"INSERT INTO admin_audit_log (actor_id, method, path, payload, request_id) VALUES ($1, $2, $3, $4, $5) RETURNING id",
		[req.user.id, req.method, req.baseUrl + req.path, body.length > 8000 ? JSON.stringify({ truncated: true, bytes: body.length }) : body, requestId() || null]);
	res.once("close", () => {
		db.query("UPDATE admin_audit_log SET status_code = $2, finished_at = clock_timestamp() WHERE id = $1", [entry.id, res.writableFinished ? res.statusCode : 499])
			.catch((error) => logger.error({ audit_id: entry.id, code: error.code }, "audit result not saved"));
	});
	next();
};
