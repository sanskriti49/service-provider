// Postgres codes and driver messages that mean "busy or away", not "your request is wrong".
const TEMPORARY = new Set([
	"57014", // statement timeout
	"55P03", // lock timeout
	"40P01", // deadlock, this side was chosen to give way
	"40001",
	"25P03", // idle in transaction
	"53300", // too many connections
	"57P01", "57P02", "57P03", // server restarting
	"ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN",
]);
const MESSAGES = /timeout exceeded when trying to connect|Query read timeout|Connection terminated/i;

/** True when the same request is likely to work in a few seconds. */
function isTemporaryDbError(error) {
	if (!error || error.status) return false;
	return TEMPORARY.has(error.code) || MESSAGES.test(error.message || "");
}

const BUSY_MESSAGE = "TaskGenie is busy right now. Please try again in a moment.";
function sendBusy(res, key = "error") {
	res.set?.("Retry-After", "5");
	return res.status(503).json({ [key]: BUSY_MESSAGE });
}

module.exports = { isTemporaryDbError, sendBusy, BUSY_MESSAGE };
