const { readSession } = require("../services/sessions");
const { setUser } = require("../utils/requestContext");

const check = (needsSecondStep) => async function verifyToken(req, res, next) {
	const token = /^Bearer (\S+)$/.exec(req.headers.authorization || "")?.[1];
	if (!token) return res.status(401).json({ error: "Please sign in" });
	let session;
	// The database failed, not the token. Signing the person out would be wrong.
	try { session = await readSession(token); } catch (error) { return next(error); }
	if (!session) return res.status(401).json({ error: "This session has expired or been revoked. Please sign in again." });
	req.user = session.user;
	req.token = token;
	req.sessionId = session.sessionId;
	req.twoFactor = session.twoFactor;
	setUser(session.user.id);
	// Here and not in the admin routes, because administrators can do more than others on
	// ordinary routes too, and a new route can't forget it.
	if (needsSecondStep && session.user.role === "admin" && !session.twoFactor) {
		return res.status(403).json({ error: "Administrators need two-step sign-in.", code: "TWO_FACTOR_REQUIRED" });
	}
	next();
};

/** Signed in, with a session that is still open. The role comes from the database, not the token. */
module.exports = check(true);
/** For an administrator's own account only, so they can get as far as setting up the second step. */
module.exports.firstStep = check(false);
