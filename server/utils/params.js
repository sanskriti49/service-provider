const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** For router.param: an id that can't exist is a 404, not a database error. */
const uuidParam = (req, res, next, value) => (UUID.test(value) ? next() : res.status(404).json({ error: "Not found", message: "Not found" }));

/** Page and size from the query, always within bounds. */
function readPage(query, { size = 10, max = 100 } = {}) {
	const whole = (value, fallback) => { const n = Number(value); return Number.isInteger(n) && n > 0 ? n : fallback; };
	const limit = Math.min(whole(query.limit, size), max);
	const page = Math.min(whole(query.page, 1), 10000);
	return { page, limit, offset: (page - 1) * limit };
}

/** A search box is plain text: "50%" should find "50%", not everything starting with 50. */
const contains = (text) => `%${String(text).trim().slice(0, 100).replace(/[\\%_]/g, "\\$&")}%`;

module.exports = { UUID, uuidParam, readPage, contains };
