const fs = require("node:fs");
const path = require("node:path");
const db = require("../config/db");

const reliabilitySchema = fs.readFileSync(
	path.join(__dirname, "20261211_reliability_hardening.sql"),
	"utf8",
);

async function migrateReliability() {
	const client = await db.connect();
	try {
		await client.query("BEGIN");
		await client.query(reliabilitySchema);
		await client.query("COMMIT");
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}

if (require.main === module) {
	migrateReliability()
		.then(() => console.log("Reliability hardening migration complete"))
		.catch((error) => {
			console.error("Reliability migration failed:", error.message);
			process.exitCode = 1;
		})
		.finally(() => db.end());
}

module.exports = { reliabilitySchema, migrateReliability };
