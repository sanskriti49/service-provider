const Joi = require("joi");
const bcrypt = require("bcrypt");

const COST = 10;

// bcrypt reads 72 bytes and silently ignores the rest, so a longer password would be
// weaker than it looks. Bytes, not characters: one emoji is four.
const passwordRule = Joi.string().min(8).required()
	.custom((value, helpers) => (Buffer.byteLength(value) > 72 ? helpers.error("string.bytes") : value))
	.messages({
		"any.required": "Enter a password", "string.empty": "Enter a password", "string.base": "Enter a password",
		"string.min": "Use at least 8 characters for your password",
		"string.bytes": "That password is too long. Use up to 72 characters",
	});

const hashPassword = (password) => bcrypt.hash(password, COST);

// Something to compare against when there is no such account, so both answers take equally long.
const NOBODY = bcrypt.hashSync("no account has this password", COST);
const matches = (password, hash) => bcrypt.compare(password, /^\$2[aby]\$/.test(hash || "") ? hash : NOBODY)
	.then((same) => same && /^\$2[aby]\$/.test(hash || ""));

module.exports = { passwordRule, hashPassword, matches };
