/**
 * Multi-Tier Resilient Cache (L1 Memory + L2 Redis Distributed Layer)
 * Provides ultra-fast local L1 in-memory hits, backed by Redis for multi-instance synchronization
 * and pub/sub cross-replica cache invalidation.
 */

// Room for a few thousand active people. Sign-outs live here too when Redis is away, and
// those must never be pushed out: that would let a signed-out session back in.
const MAX_ENTRIES = 3000;
const KEEP = "token_revoked:";

class DistributedCache {
	constructor(defaultTtlMs = 180000) {
		this.cache = new Map();
		this.defaultTtlMs = defaultTtlMs;
		this.redisSub = null;
		this._setupRedisPubSub();
	}

	_isTest() {
		return (
			process.env.NODE_ENV === "test" ||
			process.argv.includes("--test") ||
			process.argv.some((a) => typeof a === "string" && a.includes("test"))
		);
	}

	_setupRedisPubSub() {
		if (this._isTest()) return;
		try {
			const { createRedisClient, isRedisReady } = require("../config/redisClient");
			const sub = createRedisClient();
			sub.on("ready", () => {
				sub.subscribe("taskgenie:cache:invalidate", (err) => {
					if (!err) this.redisSub = sub;
				});
			});
			sub.on("message", (channel, message) => {
				if (channel === "taskgenie:cache:invalidate") {
					try {
						const event = JSON.parse(message);
						if (event.action === "del" && event.key) {
							this.cache.delete(event.key);
						} else if (event.action === "delPattern" && event.pattern) {
							for (const k of this.cache.keys()) {
								if (k.includes(event.pattern)) this.cache.delete(k);
							}
						} else if (event.action === "clear") {
							this.cache.clear();
						}
					} catch (_) {}
				}
			});
		} catch (_) {}
	}

	_getRedis() {
		try {
			const { getRedisClient, isRedisReady } = require("../config/redisClient");
			if (isRedisReady()) return getRedisClient();
		} catch (_) {}
		return null;
	}

	// Drops what has expired, then the oldest tenth, so a full cache is swept rarely
	// and not on every write.
	_makeRoom() {
		const now = Date.now();
		for (const [key, item] of this.cache) if (now > item.expiry) this.cache.delete(key);
		let excess = this.cache.size - Math.floor(MAX_ENTRIES * 0.9);
		for (const key of this.cache.keys()) {
			if (excess <= 0) break;
			if (key.startsWith(KEEP)) continue;
			this.cache.delete(key);
			excess--;
		}
	}

	get(key) {
		const item = this.cache.get(key);
		if (!item) return null;

		if (Date.now() > item.expiry) {
			this.cache.delete(key);
			return null;
		}

		return item.value;
	}

	async getAsync(key) {
		const local = this.get(key);
		if (local !== null) return local;

		const redis = this._getRedis();
		if (!redis) return null;

		try {
			// Both in one round trip.
			const [[readError, raw], [, pttl]] = await redis.pipeline().get(`cache:${key}`).pttl(`cache:${key}`).exec();
			if (readError || !raw) return null;
			const value = JSON.parse(raw);
			const ttlMs = pttl > 0 ? pttl : this.defaultTtlMs;
			if (this.cache.size >= MAX_ENTRIES) this._makeRoom();
			this.cache.set(key, { value, expiry: Date.now() + ttlMs });
			return value;
		} catch (_) {
			return null;
		}
	}

	/** `local`: keep it on this instance only, for values that are read with get(). */
	set(key, value, ttlMs = this.defaultTtlMs, { local = false } = {}) {
		if (this.cache.size >= MAX_ENTRIES && !this.cache.has(key)) this._makeRoom();

		const redis = local ? null : this._getRedis();
		this.cache.set(key, {
			value,
			expiry: Date.now() + ttlMs,
		});

		if (redis) {
			try {
				redis.set(`cache:${key}`, JSON.stringify(value), "PX", ttlMs).catch(() => {});
			} catch (_) {}
		}
	}

	del(key) {
		this.cache.delete(key);
		const redis = this._getRedis();
		if (redis) {
			try {
				redis.del(`cache:${key}`).catch(() => {});
				redis.publish("taskgenie:cache:invalidate", JSON.stringify({ action: "del", key })).catch(() => {});
			} catch (_) {}
		}
	}

	delPattern(pattern) {
		for (const key of this.cache.keys()) {
			if (key.includes(pattern)) {
				this.cache.delete(key);
			}
		}

		const redis = this._getRedis();
		if (redis) {
			try {
				redis.publish("taskgenie:cache:invalidate", JSON.stringify({ action: "delPattern", pattern })).catch(() => {});
				// Values cached by pattern are always local, so there is nothing to look for in
				// Redis itself. Walking every key there on each profile edit would slow everyone.
			} catch (_) {}
		}
	}

	clear() {
		this.cache.clear();
		const redis = this._getRedis();
		if (redis) {
			try {
				redis.publish("taskgenie:cache:invalidate", JSON.stringify({ action: "clear" })).catch(() => {});
			} catch (_) {}
		}
	}
}

const cache = new DistributedCache();
module.exports = cache;
