// Older versions of this repository wrote passwords for the admin and the demo accounts in
// the code, so anyone can read them. This finds accounts that still use the demo one.
//
//   node server/scripts/publishedPasswords.js                      only looks
//   node server/scripts/publishedPasswords.js --lock-demo          those accounts can't sign in any more
//   node server/scripts/publishedPasswords.js --reset-admin EMAIL  new random password, shown once
const crypto = require("node:crypto");
const bcrypt = require("bcrypt");
const db = require("../config/db");
const databaseHost = require("../utils/databaseHost");

const DEMO = "password123";

/** Replaces passwords and ends every session, together or not at all. */
async function setPassword(ids, password) {
	const client = await db.connect();
	try {
		await client.query("BEGIN");
		await client.query("UPDATE users SET password=$2, tokens_valid_after=clock_timestamp(), reset_password_token=NULL, reset_password_expires=NULL WHERE id=ANY($1::uuid[])", [ids, password]);
		await client.query("UPDATE user_sessions SET revoked_at=clock_timestamp() WHERE user_id=ANY($1::uuid[]) AND revoked_at IS NULL", [ids]);
		await client.query("COMMIT");
	} catch (error) {
		await client.query("ROLLBACK").catch(() => {});
		throw error;
	} finally { client.release(); }
}

async function main() {
	const [action, email] = process.argv.slice(2);
	if (action && !["--lock-demo", "--reset-admin"].includes(action)) throw new Error(`Unknown option ${action}`);
	console.log(`Database server: ${databaseHost()}`);

	if (action === "--reset-admin") {
		const { rows: [admin] } = await db.query("SELECT id, email FROM users WHERE role='admin' AND email=$1", [String(email || "").trim().toLowerCase()]);
		if (!admin) throw new Error("No administrator has that email. Run this without options to see them.");
		const password = crypto.randomBytes(18).toString("base64url");
		await setPassword([admin.id], await bcrypt.hash(password, 10));
		return console.log(`New password for ${admin.email}: ${password}\nIt is shown only once. Save it in your password manager.`);
	}

	const admins = (await db.query("SELECT email FROM users WHERE role='admin' ORDER BY email")).rows;
	console.log(`Administrators: ${admins.map((admin) => admin.email).join(", ") || "none"}`);

	const { rows } = await db.query("SELECT id, email, role, password FROM users WHERE password LIKE '$2%'");
	console.log(`Checking ${rows.length} passwords...`);
	const found = [];
	for (let i = 0; i < rows.length; i += 8) {
		const batch = rows.slice(i, i + 8);
		const same = await Promise.all(batch.map((user) => bcrypt.compare(DEMO, user.password)));
		found.push(...batch.filter((_, at) => same[at]));
	}
	console.log(`${found.length} account(s) open with the published demo password.`);
	for (const user of found.slice(0, 20)) console.log(`  ${user.role}  ${user.email}`);
	if (found.length > 20) console.log(`  and ${found.length - 20} more`);
	if (action === "--lock-demo" && found.length) {
		await setPassword(found.map((user) => user.id), "!");
		console.log(`Locked ${found.length}. Their profiles and bookings are unchanged; a real owner can use "Forgot password".`);
	} else if (found.length) console.log("Nothing was changed. Add --lock-demo to lock them.");
}

main().catch((error) => {
	console.error("Stopped; nothing was changed:", error.message);
	process.exitCode = 1;
}).finally(() => db.end());
