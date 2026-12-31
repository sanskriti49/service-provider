// For an administrator who lost both their phone and their recovery codes:
//   node server/scripts/resetTwoFactor.js EMAIL
// They sign in with their password and set up an app again. Check it is really them first.
const db = require("../config/db");
const databaseHost = require("../utils/databaseHost");

async function main() {
	const email = String(process.argv[2] || "").trim().toLowerCase();
	console.log(`Database server: ${databaseHost()}`);
	// One statement, so the sessions end if and only if the app is removed.
	const { rowCount } = await db.query(
		`WITH gone AS (DELETE FROM user_two_factor t USING users u WHERE t.user_id = u.id AND u.email = $1 RETURNING u.id),
		 stopped AS (UPDATE user_sessions SET revoked_at = clock_timestamp() WHERE user_id IN (SELECT id FROM gone) AND revoked_at IS NULL)
		 UPDATE users SET tokens_valid_after = clock_timestamp() WHERE id IN (SELECT id FROM gone)`, [email]);
	console.log(rowCount ? `Two-step sign-in removed for ${email}, and every device signed out.` : "Nobody with that email uses two-step sign-in. Nothing was changed.");
}

main().catch((error) => { console.error("Stopped; nothing was changed:", error.message); process.exitCode = 1; }).finally(() => db.end());
