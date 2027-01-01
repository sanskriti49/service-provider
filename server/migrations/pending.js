const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

// Migrations added after the create_tables.js baseline, oldest first. Each must be safe
// to run again: a database built by `npm run migrate` already contains them.
const files = [
	"20261113_kyc_review.sql",
	"20261211_reliability_hardening.sql",
	"20261211_provider_ledger.sql",
	"20261230_booking_lifecycle.sql",
	"20261231_booking_actor_text.sql",
	"20261231_kyc_defaults.sql",
	"20270101_account_security.sql",
	"20270102_admin_two_factor.sql",
	"20270103_reschedule_and_notes.sql",
];

const migrations = files.map((file) => {
	const sql = fs.readFileSync(path.join(__dirname, file), "utf8").replaceAll("\r\n", "\n");
	return { name: file.replace(/\.sql$/, ""), sql, checksum: crypto.createHash("sha256").update(sql).digest("hex") };
});

const lifecycleSchema = migrations.filter(({ name }) => /_booking_(lifecycle|actor_text)$/.test(name)).map(({ sql }) => sql).join("\n");
const kycDefaultsSchema = migrations.find(({ name }) => name === "20261231_kyc_defaults").sql;
const rescheduleSchema = migrations.find(({ name }) => name === "20270103_reschedule_and_notes").sql;
const accountSecuritySchema = migrations.filter(({ name }) => /_(account_security|admin_two_factor)$/.test(name)).map(({ sql }) => sql).join("\n");

// What each migration must have left behind, as [table, column, type, default].
// Type and default are checked only where given.
const requirements = {
	"20261113_kyc_review": [["providers", "kyc_version"], ["providers", "kyc_rejection_reason"], ["kyc_review_events", "decision"]],
	"20261211_reliability_hardening": [["payment_webhook_events", "event_key"], ["notifications", "outbox_id"], ["disputes", "gateway_dispute_id"]],
	"20261211_provider_ledger": [["booking_financial_snapshots", "gross_paise"], ["provider_ledger_entries", "amount_paise"], ["provider_settlements", "amount_paise"]],
	"20261230_booking_lifecycle": [["bookings", "otp_locked_until"], ["booking_events", "kind"], ["booking_reminders", "kind"]],
	"20261231_booking_actor_text": [["bookings", "action_by", "varchar"]],
	"20261231_kyc_defaults": [["providers", "is_verified", "bool", "false"], ["providers", "kyc_status", "varchar", "'pending'::character varying"]],
	"20270101_account_security": [["user_sessions", "revoked_at"], ["users", "tokens_valid_after"], ["users", "email_verified_at"], ["users", "deleted_at"], ["admin_audit_log", "finished_at"]],
	"20270102_admin_two_factor": [["user_two_factor", "recovery_codes"], ["user_sessions", "two_factor_at"]],
	"20270103_reschedule_and_notes": [["bookings", "customer_note"], ["bookings", "reschedule_count"], ["bookings", "rescheduled_at"]],
};

/** Read-only. Names the migrations this code needs that the database does not have. */
async function pendingMigrations(db) {
	const needed = Object.values(requirements).flat();
	const { rows } = await db.query(
		`SELECT table_name, column_name, udt_name, column_default FROM information_schema.columns
		 WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
		[[...new Set(needed.map(([table]) => table))]],
	);
	const present = new Map(rows.map((row) => [`${row.table_name}.${row.column_name}`, row]));
	return Object.keys(requirements).filter((name) =>
		requirements[name].some(([table, column, type, defaultValue]) => {
			const found = present.get(`${table}.${column}`);
			return !found || (type && found.udt_name !== type) || (defaultValue && found.column_default !== defaultValue);
		}));
}

/** Applies what is missing in one transaction: either all of it lands or none of it. */
async function applyPending(db, { log = console.log } = {}) {
	const client = await db.connect();
	try {
		await client.query("BEGIN");
		// Building an index can outlast the limits that ordinary requests get.
		await client.query("SET LOCAL statement_timeout = 0; SET LOCAL lock_timeout = '60s'; SET LOCAL idle_in_transaction_session_timeout = 0");
		// Two deploys starting together take turns; the second then finds nothing to do.
		await client.query("SELECT pg_advisory_xact_lock(hashtextextended('taskgenie:migrations', 0))");
		await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
			name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT clock_timestamp())`);
		const { rows } = await client.query("SELECT name, checksum FROM public.schema_migrations");
		const applied = new Map(rows.map((row) => [row.name, row.checksum]));
		const done = [];
		for (const { name, sql, checksum } of migrations) {
			if (applied.has(name)) {
				if (applied.get(name) !== checksum) throw new Error(`${name} was edited after it was applied. Add a new migration instead.`);
				continue;
			}
			log(`Applying ${name}`);
			await client.query(sql);
			await client.query("INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)", [name, checksum]);
			done.push(name);
		}
		await client.query("COMMIT");
		return done;
	} catch (error) {
		await client.query("ROLLBACK").catch(() => {});
		throw error;
	} finally {
		client.release();
	}
}

module.exports = { migrations, lifecycleSchema, kycDefaultsSchema, accountSecuritySchema, rescheduleSchema, pendingMigrations, applyPending };
