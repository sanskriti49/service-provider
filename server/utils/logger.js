const pino = require("pino");
const { fields } = require("./requestContext");

const { NODE_ENV, LOG_LEVEL } = process.env;

module.exports = pino({
	level: LOG_LEVEL || (NODE_ENV === "production" ? "info" : NODE_ENV === "test" ? "silent" : "warn"),
	base: undefined,
	timestamp: pino.stdTimeFunctions.isoTime,
	formatters: { level: (label) => ({ level: label }) },
	mixin: fields,
	// A second line of defence: request bodies are not logged in the first place.
	redact: ["authorization", "password", "token", "otp", "*.authorization", "*.password", "*.token", "*.otp"],
});
