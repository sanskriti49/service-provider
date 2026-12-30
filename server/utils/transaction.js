const db = require("../config/db");

/** Runs work(client) in one transaction: all of it lands, or none of it. */
async function withTransaction(work) {
	const client = await db.connect();
	try {
		await client.query("BEGIN");
		const result = await work(client);
		await client.query("COMMIT");
		return result;
	} catch (error) {
		await client.query("ROLLBACK").catch(() => {});
		throw error;
	} finally {
		client.release();
	}
}

module.exports = { withTransaction };
