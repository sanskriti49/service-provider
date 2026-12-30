const { isTemporaryDbError, sendBusy } = require("../utils/dbErrors");

function errorHandler(err, req, res, next) {
	if (res.headersSent) {
		return next(err);
	}

	if (isTemporaryDbError(err)) {
		console.warn(JSON.stringify({ event: "database_busy", code: err.code || err.message, path: req.path }));
		return sendBusy(res);
	}
	console.error("🔥 SERVER ERROR:", err);
	const statusCode =
		(typeof err.status === "number" && err.status >= 400 && err.status < 600 && err.status) ||
		(typeof err.statusCode === "number" && err.statusCode >= 400 && err.statusCode < 600 && err.statusCode) ||
		500;

	res.status(statusCode).json({
		// Driver messages name tables and hosts; keep those in the log on a live site.
		error: (statusCode < 500 || process.env.NODE_ENV !== "production") && err.message
			? err.message : "Something went wrong on our side. Please try again.",
	});
}

module.exports = errorHandler;
