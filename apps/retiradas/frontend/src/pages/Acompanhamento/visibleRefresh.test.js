import { afterEach, expect, it, vi } from "vitest";
import { visibleRefresh } from "./visibleRefresh";

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

it("pausa a leitura oculta e atualiza na volta sem sobrepor requisições", async () => {
	vi.useFakeTimers();
	const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
	let finish;
	const load = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	const poll = visibleRefresh(load, 1000);
	await vi.advanceTimersByTimeAsync(5000);
	expect(load).not.toHaveBeenCalled();
	hidden.mockReturnValue(false);
	document.dispatchEvent(new Event("visibilitychange"));
	await vi.advanceTimersByTimeAsync(5000);
	void poll.refresh();
	void poll.refresh();
	expect(load).toHaveBeenCalledTimes(1);
	finish();
	await vi.advanceTimersByTimeAsync(0);
	expect(load).toHaveBeenCalledTimes(2);
	poll.stop();
	document.dispatchEvent(new Event("visibilitychange"));
	await vi.advanceTimersByTimeAsync(10000);
	expect(load).toHaveBeenCalledTimes(2);
});
