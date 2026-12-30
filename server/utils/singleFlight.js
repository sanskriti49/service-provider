const running = new Map();

/**
 * Runs `work` once for everyone who asks for `key` at the same moment. When a cached
 * page expires under load, one request rebuilds it instead of hundreds together.
 */
function singleFlight(key, work) {
	const current = running.get(key);
	if (current) return current;
	const promise = Promise.resolve().then(work).finally(() => running.delete(key));
	running.set(key, promise);
	return promise;
}

module.exports = { singleFlight };
