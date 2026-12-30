const { test } = require("node:test");
const assert = require("node:assert/strict");
process.env.DATABASE_URL ||= "postgres://nobody@127.0.0.1:1/none";
process.env.DB_SSL_MODE ||= "disable";
const spec = require("../routes/openapi");

const areas = { auth: "auth", services: "services", providers: "provider", reviews: "review", bookings: "booking", chat: "chat", users: "users", admin: "admin" };
const mounted = new Set(Object.entries(areas).flatMap(([at, file]) => require(`../routes/${file}Routes`).stack.filter((layer) => layer.route)
	.flatMap(({ route }) => Object.keys(route.methods).map((method) => `${method} ${`/api/${at}${route.path}`.replace(/\/$/, "").replace(/:(\w+)/g, "{}")}`))));
const documented = new Set(Object.entries(spec.paths).flatMap(([path, methods]) => Object.keys(methods).map((method) => `${method} ${path.replace(/\{\w+\}/g, "{}")}`)));

test("the API docs describe only routes that exist", () => {
	assert.deepEqual([...documented].filter((route) => !mounted.has(route)), []);
});
test("every sign-in route is documented", () => {
	assert.deepEqual([...mounted].filter((route) => route.includes("/api/auth/") && !documented.has(route)), []);
});
test("every schema the docs point to is defined", () => {
	for (const [, name] of JSON.stringify(spec).matchAll(/#\/components\/schemas\/(\w+)/g)) assert.ok(spec.components.schemas[name], name);
});
