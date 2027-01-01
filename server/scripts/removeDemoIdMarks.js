// Takes the "ID verified" mark off demo providers, whose ID nobody has checked.
//
//   node server/scripts/removeDemoIdMarks.js           only looks
//   node server/scripts/removeDemoIdMarks.js --apply   removes them
//
// Run refreshDemoProviders.js first: a demo provider is one with no photo and a bio that script
// wrote. Anyone who ever sent an ID document, or had one reviewed, is left alone.
const db = require("../config/db");
const databaseHost = require("../utils/databaseHost");
const { allDemoBios } = require("../utils/bioGenerator");

const DEMO = `u.role = 'provider' AND u.deleted_at IS NULL AND u.photo IS NULL AND u.bio = ANY($1::text[])
	AND p.kyc_doc_front IS NULL AND p.kyc_doc_back IS NULL AND p.kyc_doc_number IS NULL AND p.kyc_submitted_at IS NULL
	AND NOT EXISTS (SELECT 1 FROM kyc_review_events e WHERE e.provider_id = p.user_id)`;
const MARKED = "(p.is_verified OR p.verification_badge IS NOT NULL OR p.kyc_status IN ('verified', 'approved'))";

async function main() {
	const [action] = process.argv.slice(2);
	if (action && action !== "--apply") throw new Error(`Unknown option ${action}`);
	console.log(`Database server: ${databaseHost()}`);
	const bios = allDemoBios();
	const { rows } = await db.query(
		`SELECT u.name, (${DEMO}) AS demo FROM providers p JOIN users u ON u.id = p.user_id WHERE ${MARKED} ORDER BY u.name`, [bios]);
	const names = (list) => `${list.slice(0, 20).map((row) => row.name).join(", ")}${list.length > 20 ? `, and ${list.length - 20} more` : ""}`;
	const demo = rows.filter((row) => row.demo), others = rows.filter((row) => !row.demo);
	console.log(`${demo.length} demo provider(s) marked "ID verified"${demo.length ? `: ${names(demo)}` : "."}`);
	console.log(`${others.length} other provider(s) with the mark, left alone${others.length ? `: ${names(others)}` : "."}`);
	if (!demo.length) return;
	if (action !== "--apply") return console.log("Nothing was changed. Add --apply to remove the marks.");
	// One statement, with every condition checked again, so it happens to all of them or none.
	const { rowCount } = await db.query(
		`UPDATE providers p SET is_verified = FALSE, verification_badge = NULL, verified_at = NULL, kyc_status = 'pending'
		 FROM users u WHERE u.id = p.user_id AND ${MARKED} AND ${DEMO}`, [bios]);
	console.log(`Removed ${rowCount}. They stay approved and can still be booked. The site shows it within a minute.`);
}

main().catch((error) => {
	console.error("Stopped; nothing was changed:", error.message);
	process.exitCode = 1;
}).finally(() => db.end());
