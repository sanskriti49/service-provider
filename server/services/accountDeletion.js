const { withTransaction } = require("../utils/transaction");
const sessions = require("./sessions");

const refuse = (message) => Object.assign(new Error(message), { status: 409 });

/**
 * Bookings, payments and the ledger must survive, because the other person and the accounts
 * depend on them. So the row stays as an empty shell and everything personal is removed.
 */
async function deleteAccount(userId) {
	const ended = await withTransaction(async (client) => {
		const { rows: [user] } = await client.query("SELECT id, role FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [userId]);
		if (!user) return null;
		if (user.role === "admin") throw refuse("Administrator accounts can't be deleted here.");

		const { rows: [open] } = await client.query(`SELECT
			(SELECT COUNT(*)::int FROM bookings WHERE $1 IN (user_id, provider_id) AND (status IN ('booked','confirmed','in_progress')
				OR (status = 'pending' AND (payment_method = 'cod' OR hold_expires_at > clock_timestamp())))) AS bookings,
			(SELECT COUNT(*)::int FROM booking_refunds r JOIN bookings b USING (booking_id) WHERE $1 IN (b.user_id, b.provider_id) AND r.state <> 'processed') AS refunds,
			(SELECT COUNT(*)::int FROM disputes d JOIN bookings b USING (booking_id) WHERE $1 IN (b.user_id, b.provider_id) AND d.status IN ('opened','reviewing')) AS disputes,
			(SELECT COALESCE(SUM(amount_paise), 0) <> 0 FROM provider_ledger_entries WHERE provider_id = $1 AND account_bucket <> 'cod_memo') AS money`, [userId]);
		if (open.bookings) throw refuse(`Finish or cancel your ${open.bookings} open booking${open.bookings > 1 ? "s" : ""} before deleting your account.`);
		if (open.refunds) throw refuse("A refund is still on its way. You can delete your account once it has arrived.");
		if (open.disputes) throw refuse("A dispute is still open. You can delete your account once it is settled.");
		if (open.money) throw refuse("You still have a balance with us. You can delete your account once it is paid out.");

		await client.query(`UPDATE users SET name = 'Deleted user', email = 'deleted-' || id || '@deleted.invalid', password = '!', phone = NULL,
			photo = NULL, bio = NULL, location = NULL, address = NULL, lat = NULL, lng = NULL, temp_email = NULL, temp_email_otp = NULL,
			temp_email_expires = NULL, reset_password_token = NULL, reset_password_expires = NULL, email_verified_at = NULL,
			deleted_at = clock_timestamp() WHERE id = $1`, [userId]);
		await client.query("UPDATE bookings SET address = NULL, latitude = NULL, longitude = NULL, customer_note = NULL WHERE user_id = $1", [userId]);
		await client.query(`UPDATE providers SET status = 'suspended', is_verified = FALSE, verification_badge = NULL, availability = '[]', description = NULL,
			kyc_doc_type = NULL, kyc_doc_number = NULL, kyc_doc_front = NULL, kyc_doc_back = NULL WHERE user_id = $1`, [userId]);
		await client.query("UPDATE support_tickets SET name = 'Deleted user', email = 'deleted@deleted.invalid' WHERE user_id = $1", [userId]);
		for (const [table, owner] of [["provider_services", "provider_id"], ["provider_master_availability", "provider_id"], ["provider_date_exceptions", "provider_id"],
			["availability_slots", "provider_id"], ["notifications", "user_id"], ["user_addresses", "user_id"], ["user_payment_methods", "user_id"], ["user_two_factor", "user_id"]]) {
			// The address and card tables are created on first use, so they may not exist yet.
			if ((await client.query("SELECT to_regclass($1) AS found", [`public.${table}`])).rows[0].found) await client.query(`DELETE FROM ${table} WHERE ${owner} = $1`, [userId]);
		}
		return sessions.revokeAll(userId, { client });
	});
	if (!ended) return false;
	sessions.forget(userId, ended, { legacy: true });
	return true;
}

module.exports = { deleteAccount };
