const { Server } = require("socket.io");
const { readSession } = require("../services/sessions");
const chat = require("./chatService");

let io = null;

function initSocket(httpServer, corsOptions) {
	io = new Server(httpServer, {
		cors: corsOptions,
		pingTimeout: 60000,
		pingInterval: 25000,
	});

	const isTest =
		process.env.NODE_ENV === "test" ||
		process.argv.includes("--test") ||
		process.argv.some((a) => typeof a === "string" && a.includes("test"));

	if (!isTest) {
		try {
			const { createAdapter } = require("@socket.io/redis-adapter");
			const { createRedisClient } = require("../config/redisClient");
			// While Redis is away, drop the copy meant for other instances instead of queueing
			// it without end. People connected here still get theirs, and every message is in
			// the database for the rest to load.
			const pubClient = createRedisClient({ enableOfflineQueue: false, maxRetriesPerRequest: 1 });
			const subClient = createRedisClient();
			const publish = pubClient.publish.bind(pubClient);
			pubClient.publish = (...args) => (pubClient.status === "ready" ? publish(...args).catch(() => 0) : Promise.resolve(0));
			for (const client of [pubClient, subClient]) client.connect().catch(() => {}); // keeps retrying by itself
			// Installed before anyone connects: swapping it in later would forget which rooms
			// the first people to connect are in, and they would stop receiving messages.
			io.adapter(createAdapter(pubClient, subClient));
		} catch (adapterErr) {
			console.warn("ℹ️ [Socket.IO] Operating with single-process in-memory adapter:", adapterErr.message);
		}
	}

	io.use(async (socket, next) => {
		const token =
			socket.handshake.auth?.token ||
			socket.handshake.query?.token ||
			socket.handshake.headers?.authorization?.replace("Bearer ", "");

		if (!token) {
			return next(new Error("Authentication token required for socket connection"));
		}

		try {
			// After a restart everyone reconnects at once; the shared lookup keeps that cheap.
			const session = await readSession(token);
			if (!session) return next(new Error("Invalid token"));
			socket.userId = chat.uuid(session.user.id, "userId");
			socket.userRole = session.user.role;
			if (session.user.role === "admin" && !session.twoFactor) return next(new Error("Administrators need two-step sign-in"));
			socket.tokenExpiresAt = session.expiresAt;
			// Lets services/sessions.js close this connection when the session is ended.
			socket.sessionRoom = session.sessionId ? `session_${session.sessionId}` : `legacy_${session.user.id}`;
			next();
		} catch (err) {
			// Not the token's fault, and the client signs people out over "token" errors.
			console.warn("Live chat sign-in failed:", err.code || err.message);
			next(new Error("Temporarily unavailable"));
		}
	});

	io.on("connection", (socket) => {
		const userRoom = `user_${socket.userId}`;
		socket.join([userRoom, socket.sessionRoom]);

		// Expired sessions must also stop receiving private pushes, not just sending.
		let expiryTimer;
		function enforceExpiry() {
			if (!socket.tokenExpiresAt) return;
			const remaining = socket.tokenExpiresAt - Date.now();
			if (remaining <= 0) {
				socket.emit("chat:error", { code: "UNAUTHORIZED", message: "Token expired", status: 401 });
				socket.disconnect(true);
				return;
			}
			expiryTimer = setTimeout(enforceExpiry, Math.min(remaining, 2147483647));
			expiryTimer.unref();
		}
		enforceExpiry();

		let windowStart = Date.now();
		let requests = 0;
		let inFlight = 0;
		const handle = (event, operation) => socket.on(event, async (input, ack) => {
			let acquired = false;
			try {
				if (socket.tokenExpiresAt && Date.now() >= socket.tokenExpiresAt) {
					throw new chat.ChatError(401, "UNAUTHORIZED", "Token expired");
				}
				if (Date.now() - windowStart >= 60000) { windowStart = Date.now(); requests = 0; }
				if (++requests > 120 || inFlight >= 5) throw new chat.ChatError(429, "RATE_LIMITED", "Too many chat requests. Please retry later.");
				if (!input || typeof input !== "object" || Array.isArray(input)) throw new chat.ChatError(400, "INVALID_INPUT", "Expected an object payload");
				inFlight++;
				acquired = true;
				const data = await operation(input);
				if (typeof ack === "function") ack({ ok: true, data });
			} catch (err) {
				const error = chat.errorPayload(err);
				if (typeof ack === "function") ack({ ok: false, error });
				else socket.emit("chat:error", error);
			} finally {
				if (acquired) inFlight--;
			}
		});
		handle("chat:history", (input) => chat.history(socket.userId, input.bookingId, input));
		handle("chat:send", (input) => chat.send(socket.userId, input.bookingId, input));
		handle("chat:read", (input) => chat.markRead(socket.userId, input.bookingId, input));
		handle("chat:unread", () => chat.unread(socket.userId));
		handle("chat:report", (input) => chat.report(socket.userId, input.bookingId, input));

		socket.on("disconnect", () => {
			clearTimeout(expiryTimer);
		});
	});

	return io;
}

function getIO() {
	return io;
}

function emitToUser(userId, event, payload) {
	if (!io || !userId) return false;
	const userRoom = `user_${userId}`;
	io.to(userRoom).emit(event, payload);
	return true;
}

module.exports = {
	initSocket,
	getIO,
	emitToUser,
};
