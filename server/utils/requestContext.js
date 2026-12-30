const { AsyncLocalStorage } = require("node:async_hooks");

// Follows a request through every await, so a log line written deep in a service can say
// which request it belongs to without passing an id through each function.
const storage = new AsyncLocalStorage();

module.exports = {
	run: (context, work) => storage.run(context, work),
	requestId: () => storage.getStore()?.request_id,
	fields: () => ({ ...storage.getStore() }),
	setUser: (id) => { const context = storage.getStore(); if (context) context.user_id = id; },
};
