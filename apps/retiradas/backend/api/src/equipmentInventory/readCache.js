const { readStaleWhileRevalidate } = require("../staleWhileRevalidateCache");
const db = require("../db");

// Each slot owns its pending refresh. Clearing the map also detaches old writers.
function createReadCache(limit, ttlMs, name) {
	const slots = new Map();
	async function read(filter, load, options) {
		const user = db.getRequestContext();
		if (user && !user.uid) return load();
		const scope = user ? [user.uid, user.role, user.regional] : null;
		const key = JSON.stringify([scope, filter]);
		const slot = slots.get(key) || { ttl: ttlMs * (1 - Math.random() * 0.05) };
		slots.delete(key);
		slots.set(key, slot);
		if (slots.size > limit) slots.delete(slots.keys().next().value);
		if (slot.data && Date.now() - slot.cachedAt >= ttlMs * 3) slot.data = null;
		const result = await readStaleWhileRevalidate(slot, load, slot.ttl, options);
		require("../metrics").recordOperation({ kind: "cache", name, stage: result.cacheStatus });
		return result.data;
	}
	return { read, clear: () => slots.clear() };
}

module.exports = { createReadCache };
