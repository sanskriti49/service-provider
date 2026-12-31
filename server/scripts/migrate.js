// npm run migrate:status   shows what is missing and changes nothing
// npm run migrate:pending  applies it
const db = require("../config/db");
const databaseHost = require("../utils/databaseHost");
const { pendingMigrations, applyPending } = require("../migrations/pending");

async function main() {
	const target = (await db.query("SELECT current_database() AS name")).rows[0];
	const pending = await pendingMigrations(db);
	console.log(`Database "${target.name}" on ${databaseHost()}: ${pending.length ? `missing ${pending.join(", ")}` : "up to date"}`);
	if (process.argv.includes("--status")) return;
	const done = await applyPending(db);
	console.log(done.length ? `Applied ${done.length} migration(s).` : "Nothing to apply.");
}

main().catch((error) => {
	console.error("Migration failed; nothing was changed:", error.message);
	process.exitCode = 1;
}).finally(() => db.end());
