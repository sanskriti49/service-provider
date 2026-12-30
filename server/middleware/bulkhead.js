const { sendBusy } = require("../utils/dbErrors");

/**
 * Caps how many reads one part of the API runs at once; the rest wait their turn briefly.
 * All parts share one small set of database connections, so without this a slow reviews
 * query would use up every connection and stop people signing in or booking.
 */
function bulkhead({ max = 10, maxWaiting = 300, waitMs = 4000 } = {}) {
	let running = 0;
	const waiting = [];

	function start(res, next) {
		running++;
		// "close" fires once however the response ends, including when the visitor leaves.
		res.once("close", () => {
			running--;
			while (waiting.length && running < max) waiting.shift().go();
		});
		next();
	}

	return (req, res, next) => {
		if (req.method !== "GET") return next();
		if (running < max) return start(res, next);
		if (waiting.length >= maxWaiting) return sendBusy(res);
		const leave = () => {
			const index = waiting.indexOf(entry);
			if (index >= 0) waiting.splice(index, 1);
			clearTimeout(timer);
			res.off("close", leave);
		};
		const entry = { go: () => { clearTimeout(timer); res.off("close", leave); start(res, next); } };
		const timer = setTimeout(() => { leave(); sendBusy(res); }, waitMs);
		res.once("close", leave);
		waiting.push(entry);
	};
}

module.exports = { bulkhead };
