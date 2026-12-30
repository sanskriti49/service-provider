const { readSession } = require("../services/sessions");
const { setUser } = require("../utils/requestContext");

/** Signed in, with a session that is still open. The role comes from the database, not the token. */
module.exports = async function verifyToken(req, res, next) {
	const token = /^Bearer (\S+)$/.exec(req.headers.authorization || "")?.[1];
	if (!token) return res.status(401).json({ error: "Please sign in" });
	let session;
	// The database failed, not the token. Signing the person out would be wrong.
	try { session = await readSession(token); } catch (error) { return next(error); }
	if (!session) return res.status(401).json({ error: "This session has expired or been revoked. Please sign in again." });
	req.user = session.user;
	req.token = token;
	req.sessionId = session.sessionId;
	setUser(session.user.id);
	next();
};
