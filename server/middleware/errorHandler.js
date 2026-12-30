const { isTemporaryDbError, sendBusy } = require("../utils/dbErrors");
const { requestId } = require("../utils/requestContext");
const logger = require("../utils/logger");

// What a constraint or a malformed value means to the person asking.
const REFUSED = {
	"22P02": [400, "That isn't in a format we understand."], // not a uuid or number
	22001: [400, "That text is too long."],
	22003: [400, "That number is too large."],
	22007: [400, "That isn't a valid date."],
	22008: [400, "That isn't a valid date."],
	23502: [400, "Something required is missing."],
	23514: [400, "One of those values isn't allowed."],
	23503: [409, "That is linked to something that doesn't exist or is still in use."],
	23505: [409, "That already exists."],
	"23P01": [409, "That time was just taken."],
};

function errorHandler(err, req, res, next) {
	if (res.headersSent) return next(err);
	const { NODE_ENV } = process.env;
	const describe = { code: err.code, message: err.message, method: req.method, stack: err.stack };

	if (isTemporaryDbError(err)) {
		console.warn(JSON.stringify({ event: "database_busy", code: err.code || err.message, request_id: requestId() }));
		return sendBusy(res);
	}
	const refused = !err.status && Object.hasOwn(REFUSED, err.code || "") && REFUSED[err.code];
	const given = err.status ?? err.statusCode;
	const status = refused ? refused[0] : Number.isInteger(given) && given >= 400 && given < 600 ? given : 500;
	// Still worth a look: our own checks should have caught it before the database did.
	if (status >= 500 || refused) {
		logger[status >= 500 ? "error" : "warn"](describe, "request failed");
		if (NODE_ENV !== "production") console.error("🔥 SERVER ERROR:", err);
	}
	res.status(status).json({
		// Driver messages name tables and hosts; keep those in the log on a live site.
		error: refused ? refused[1] : (status < 500 || NODE_ENV !== "production") && err.message
			? err.message : "Something went wrong on our side. Please try again.",
		request_id: requestId(),
	});
}

module.exports = errorHandler;
