const fs = require("node:fs");
const path = require("node:path");
const db = require("../config/db");

const providerLedgerSchema = fs.readFileSync(
	path.join(__dirname, "20261211_provider_ledger.sql"),
	"utf8",
);

async function migrateProviderLedger() {
	const client = await db.connect();
	try {
		await client.query("BEGIN");
		await client.query(providerLedgerSchema);
		await client.query("COMMIT");
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	} finally {
		client.release();
	}
}

if (require.main === module) {
	migrateProviderLedger()
		.then(() => console.log("Provider financial ledger migration complete"))
		.catch((error) => {
			console.error("Provider ledger migration failed:", error.message);
			process.exitCode = 1;
		})
		.finally(() => db.end());
}

module.exports = { providerLedgerSchema, migrateProviderLedger };
