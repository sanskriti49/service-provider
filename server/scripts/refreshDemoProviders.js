// Takes stock photos off demo providers and gives them a new bio.
//
//   node server/scripts/refreshDemoProviders.js           only looks
//   node server/scripts/refreshDemoProviders.js --apply   changes them
//
// A demo provider is one whose photo came from the seed scripts' three stock sources. Photos
// people upload, and their Google photos, come from other places, so real accounts are left alone.
const db = require("../config/db");
const databaseHost = require("../utils/databaseHost");
const { demoBio } = require("../utils/bioGenerator");

const STOCK = "^https://(randomuser\\.me/api/portraits/|cdn\\.jsdelivr\\.net/gh/faker-js/|avatars\\.githubusercontent\\.com/u/)";

async function main() {
	const [action] = process.argv.slice(2);
	if (action && action !== "--apply") throw new Error(`Unknown option ${action}`);
	console.log(`Database server: ${databaseHost()}`);
	const { rows } = await db.query(
		`SELECT u.id, u.name, u.photo ~ $1 AS demo,
			(SELECT s.slug FROM provider_services ps JOIN services s ON s.id = ps.service_id
			 WHERE ps.provider_id = u.id ORDER BY ps.is_visible DESC, s.slug LIMIT 1) AS slug
		 FROM users u WHERE u.role = 'provider' AND u.deleted_at IS NULL ORDER BY u.id`, [STOCK]);
	const demo = rows.filter((row) => row.demo), others = rows.filter((row) => !row.demo);
	const seen = {};
	for (const row of demo) {
		seen[row.slug] = (seen[row.slug] ?? -1) + 1;
		row.bio = demoBio(row.slug, seen[row.slug]);
	}
	console.log(`${demo.length} demo provider(s) with a stock photo.`);
	for (const row of demo.slice(0, 5)) console.log(`  ${row.name} (${row.slug || "no service"}): ${row.bio}`);
	if (demo.length > 5) console.log(`  and ${demo.length - 5} more`);
	console.log(`${others.length} other provider(s), left alone${others.length ? `: ${others.slice(0, 20).map((row) => row.name).join(", ")}${others.length > 20 ? "..." : ""}` : "."}`);
	if (!demo.length) return;
	if (action !== "--apply") return console.log("Nothing was changed. Add --apply to change them.");
	// One statement, so it happens to all of them or none. The photo is checked again in case
	// somebody uploaded their own a moment ago.
	const { rowCount } = await db.query(
		`UPDATE users u SET photo = NULL, bio = new.bio
		 FROM UNNEST($1::uuid[], $2::text[]) AS new(id, bio) WHERE u.id = new.id AND u.photo ~ $3`,
		[demo.map((row) => row.id), demo.map((row) => row.bio), STOCK]);
	console.log(`Changed ${rowCount}. The site shows it within a minute.`);
}

main().catch((error) => {
	console.error("Stopped; nothing was changed:", error.message);
	process.exitCode = 1;
}).finally(() => db.end());
