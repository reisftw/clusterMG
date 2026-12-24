// Only passive dashboard reads. Realtime notifications keep their own listeners.
export function visibleRefresh(load, interval) {
	let disposed = false;
	let running = false;
	let dirty = false;
	async function refresh() {
		if (disposed || document.hidden) return;
		if (running) {
			dirty = true;
			return;
		}
		running = true;
		try {
			await load();
		} catch (error) {
			console.error("Falha ao atualizar indicadores", error);
		} finally {
			running = false;
			if (dirty) {
				dirty = false;
				void refresh();
			}
		}
	}
	const timer = window.setInterval(() => {
		if (!running) void refresh();
	}, interval);
	document.addEventListener("visibilitychange", refresh);
	void refresh();
	return {
		refresh,
		stop() {
			disposed = true;
			window.clearInterval(timer);
			document.removeEventListener("visibilitychange", refresh);
		},
	};
}
