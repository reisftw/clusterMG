module.exports = function createPublicSnapshotReader(build) {
	const pending = new Map();
	return (domain, options) => {
		if (domain !== "dashboard") return build(domain, options);
		const key = Boolean(options.compact);
		const generation = options.generation;
		if (!pending.has(key) || pending.get(key).generation !== generation) {
			const request = Promise.resolve()
				.then(() => build(domain, options))
				.finally(() => {
					if (pending.get(key)?.request === request) pending.delete(key);
				});
			pending.set(key, { generation, request });
		}
		return pending.get(key).request;
	};
};
