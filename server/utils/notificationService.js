const db = require("../config/db");
const { emitToUser } = require("./socket");

function emitNotification(notification) {
	if (notification && notification.user_id) {
		try {
			emitToUser(notification.user_id, "notification:new", notification);
		} catch (err) {
			console.warn("WebSocket notification emit notice:", err.message);
		}
	}
}

async function sendNotification(
	{ userId, title, message, type = "system", data = {}, outboxId = null },
	clientOrDb = db,
	options = {},
) {
	if (!userId || !title || !message) {
		console.warn("sendNotification called with missing parameters:", { userId, title });
		return null;
	}

	try {
		const targetDb = clientOrDb || db;
		const isTransactional = Boolean(clientOrDb && clientOrDb !== db);
		const result = outboxId
			? await targetDb.query(
					`INSERT INTO notifications (user_id, title, message, type, data, is_read, outbox_id)
					 VALUES ($1, $2, $3, $4, $5, false, $6)
					 ON CONFLICT (outbox_id) WHERE outbox_id IS NOT NULL DO NOTHING
					 RETURNING id, user_id, title, message, type, data, is_read, created_at`,
					[userId, title, message, type, JSON.stringify(data), outboxId],
				)
			: await targetDb.query(
					`INSERT INTO notifications (user_id, title, message, type, data, is_read)
					 VALUES ($1, $2, $3, $4, $5, false)
					 RETURNING id, user_id, title, message, type, data, is_read, created_at`,
					[userId, title, message, type, JSON.stringify(data)],
				);

		let notification = result.rows[0];
		let duplicate = false;
		if (!notification && outboxId) {
			const existing = await targetDb.query(
				`SELECT id, user_id, title, message, type, data, is_read, created_at
				 FROM notifications WHERE outbox_id = $1`,
				[outboxId],
			);
			notification = existing.rows[0] || null;
			duplicate = Boolean(notification);
		}

		// If operating within an uncommitted transaction, or on an outbox retry after
		// a previous commit, do not emit over socket.
		if (!isTransactional && !options.skipSocket && !duplicate) {
			emitNotification(notification);
		}

		return notification;
	} catch (err) {
		console.error("Failed to send notification:", err);
		if (options.throwOnError) throw err;
		return null;
	}
}

module.exports = {
	sendNotification,
	emitNotification,
};
