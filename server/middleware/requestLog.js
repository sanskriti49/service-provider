const crypto = require("node:crypto");
const { run } = require("../utils/requestContext");
const logger = require("../utils/logger");

/**
 * Gives every request an id, returned in X-Request-Id and in error bodies, and writes one
 * line when it ends. The route pattern is logged, never the address: addresses contain
 * reset links and booking ids.
 */
module.exports = function requestLog(req, res, next) {
	const sent = req.headers["x-request-id"];
	const id = typeof sent === "string" && /^[\w-]{8,64}$/.test(sent) ? sent : crypto.randomUUID();
	res.set("X-Request-Id", id);
	const began = process.hrtime.bigint();
	run({ request_id: id }, () => {
		if (!req.path.startsWith("/health") && req.path !== "/metrics") res.once("close", () => {
			const status = res.writableFinished ? res.statusCode : 499; // the visitor left first
			logger[status >= 500 ? "error" : "info"]({
				method: req.method, route: req.route ? req.baseUrl + req.route.path : req.baseUrl || "unmatched",
				status, ms: Math.round(Number(process.hrtime.bigint() - began) / 1e6),
			}, "request");
		});
		next();
	});
};
