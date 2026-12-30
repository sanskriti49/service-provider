/**
 * Stops a live server from starting with settings that would make it unsafe. A deploy that
 * refuses to start is noticed at once; one signing sessions with "change_me" is not.
 */
function environmentProblems(env = process.env) {
	const errors = [], warnings = [];
	if (!env.JWT_SECRET) errors.push("JWT_SECRET is not set, so nobody can sign in.");
	else if (/^(change_me|secret|your_secure_jwt_secret)$/i.test(env.JWT_SECRET)) errors.push("JWT_SECRET is a published example value, so anyone could sign their own admin session.");
	else if (env.JWT_SECRET.length < 32) warnings.push("JWT_SECRET is shorter than 32 characters. Use a longer random one; changing it signs everyone out.");
	if (!env.CLIENT_URL) warnings.push("CLIENT_URL is not set, so password reset links won't work.");
	if (env.RAZORPAY_KEY_ID && !env.RAZORPAY_WEBHOOK_SECRET) warnings.push("RAZORPAY_WEBHOOK_SECRET is not set, so payment webhooks are refused.");
	return { errors, warnings };
}

function checkEnvironment(env = process.env) {
	const { errors, warnings } = environmentProblems(env);
	for (const warning of warnings) console.warn(`⚠️ [Config] ${warning}`);
	for (const error of errors) console.error(`❌ [Config] ${error}`);
	if (errors.length && env.NODE_ENV === "production") process.exit(1);
}

module.exports = { environmentProblems, checkEnvironment };
