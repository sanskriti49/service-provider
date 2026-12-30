const Joi = require("joi");

/** Checks and cleans req.body, and drops fields the route didn't ask for. */
module.exports = (fields) => {
	const schema = Joi.object(fields);
	return (req, res, next) => {
		const { error, value } = schema.validate(req.body ?? {}, { stripUnknown: true });
		if (error) return res.status(400).json({ error: error.details[0].message });
		req.body = value;
		next();
	};
};
