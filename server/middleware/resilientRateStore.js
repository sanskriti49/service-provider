const { MemoryStore } = require("express-rate-limit");
const { RedisStore } = require("rate-limit-redis");

const withTimeout = (promise, ms) => {
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error("Rate-limit store timed out")), ms);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

/**
 * Counts in Redis so every instance shares one limit, and in local memory while
 * Redis is away. This sits in front of every API route: a Redis outage may loosen
 * the limit to per-instance, but it must never hold a request open.
 */
class ResilientRateStore {
	constructor({ getClient, isReady, prefix = "rl:", timeoutMs = 750, retryMs = 5000, now = Date.now }) {
		Object.assign(this, { getClient, isReady, prefix, timeoutMs, retryMs, now });
		this.memory = new MemoryStore();
		this.redis = null;
		this.retryAt = 0;
	}

	init(options) {
		this.options = options;
		this.memory.init(options);
	}

	// Built on first use after Redis is ready: RedisStore caches its script load,
	// so one created during an outage would keep replaying that first failure.
	async redisStore() {
		if (!this.redis) {
			const store = new RedisStore({
				prefix: this.prefix,
				sendCommand: (...args) => this.getClient().call(...args),
			});
			await store.init(this.options);
			this.redis = store;
		}
		return this.redis;
	}

	async run(operation, ...args) {
		if (this.isReady() && this.now() >= this.retryAt) {
			try {
				return await withTimeout(this.redisStore().then((store) => store[operation](...args)), this.timeoutMs);
			} catch (error) {
				this.redis = null;
				this.retryAt = this.now() + this.retryMs;
				console.warn(JSON.stringify({ event: "rate_limit_store_degraded", reason: error.message }));
			}
		}
		return this.memory[operation](...args);
	}

	increment(key) { return this.run("increment", key); }
	decrement(key) { return this.run("decrement", key); }
	resetKey(key) { return this.run("resetKey", key); }
	get(key) { return this.run("get", key); }
	shutdown() { this.memory.shutdown(); }
}

module.exports = { ResilientRateStore };
