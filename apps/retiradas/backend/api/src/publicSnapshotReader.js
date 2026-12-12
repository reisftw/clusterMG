module.exports = function createPublicSnapshotReader(build) {
	const pending = new Map();
	return (domain, options) => {
		if (domain !== "dashboard") return build(domain, options);
		const key = options.compact;
		if (!pending.has(key)) {
			const request = Promise.resolve()
				.then(() => build(domain, options))
				.finally(() => pending.delete(key));
			pending.set(key, request);
		}
		return pending.get(key);
	};
};
