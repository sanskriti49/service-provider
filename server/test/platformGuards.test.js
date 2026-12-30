const { test } = require("node:test");
const assert = require("node:assert/strict");
const { environmentProblems } = require("../config/environment");
const opsAccess = require("../utils/opsAccess");
const { readPage, contains } = require("../utils/params");
const { matches, hashPassword } = require("../utils/passwordPolicy");
const context = require("../utils/requestContext");

test("a live server won't start with a missing or published signing key", () => {
	const errors = (JWT_SECRET) => environmentProblems({ JWT_SECRET }).errors.length;
	assert.deepEqual([undefined, "", "change_me", "your_secure_jwt_secret"].map(errors), [1, 1, 1, 1]);
	assert.equal(errors("x".repeat(40)), 0);
	assert.match(environmentProblems({ JWT_SECRET: "short but private" }).warnings.join(), /32 characters/);
});

test("metrics are open while developing and need the token on a live site", () => {
	const ask = (env, authorization) => opsAccess({ headers: { authorization } }, env);
	assert.equal(ask({ NODE_ENV: "development" }), true);
	assert.equal(ask({ NODE_ENV: "production" }), false);
	const live = { NODE_ENV: "production", METRICS_TOKEN: "scrape" };
	assert.deepEqual([undefined, "Bearer wrong", "Bearer scrape"].map((header) => ask(live, header)), [false, false, true]);
});

test("page numbers stay within bounds whatever is asked for", () => {
	const page = (query) => Object.values(readPage(query, { size: 10 }));
	assert.deepEqual(page({}), [1, 10, 0]);
	assert.deepEqual(page({ page: "3", limit: "20" }), [3, 20, 40]);
	assert.deepEqual(page({ page: "-1", limit: "1000000" }), [1, 100, 0]);
	assert.deepEqual(page({ page: ["2", "3"], limit: "ten" }), [1, 10, 0]);
	assert.equal(contains(" 50%_off\\ "), "%50\\%\\_off\\\\%");
});

test("a stored value that isn't a hash never matches, not even itself", async () => {
	assert.equal(await matches("google_auth_user", "google_auth_user"), false);
	assert.equal(await matches("no account has this password", undefined), false);
	assert.equal(await matches("right one", await hashPassword("right one")), true);
});

test("two requests at once keep their own ids", async () => {
	const seen = await Promise.all(["a", "b"].map((id) => context.run({ request_id: id }, async () => {
		await new Promise((resolve) => setTimeout(resolve, id === "a" ? 10 : 1));
		context.setUser(`user-${id}`);
		return context.fields();
	})));
	assert.deepEqual(seen, [{ request_id: "a", user_id: "user-a" }, { request_id: "b", user_id: "user-b" }]);
	assert.equal(context.requestId(), undefined);
});
