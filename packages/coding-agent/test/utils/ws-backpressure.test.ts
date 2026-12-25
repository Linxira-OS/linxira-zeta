import { describe, expect, it, vi } from "bun:test";
import { isSocketBackpressured, sendBounded, WS_BACKPRESSURE_THRESHOLD } from "../../src/utils/ws-backpressure";

describe("WebSocket backpressure", () => {
	it("sends below the high-water mark", () => {
		const send = vi.fn();
		expect(sendBounded({ bufferedAmount: WS_BACKPRESSURE_THRESHOLD - 1, send }, "frame")).toBe("sent");
		expect(send).toHaveBeenCalledWith("frame");
		expect(isSocketBackpressured({ bufferedAmount: WS_BACKPRESSURE_THRESHOLD - 1 })).toBe(false);
	});

	it("closes instead of sending at or above the high-water mark", () => {
		const send = vi.fn();
		expect(sendBounded({ bufferedAmount: WS_BACKPRESSURE_THRESHOLD, send }, "frame")).toBe("closed");
		expect(send).not.toHaveBeenCalled();
		expect(isSocketBackpressured({ bufferedAmount: WS_BACKPRESSURE_THRESHOLD })).toBe(true);
	});

	it("treats a throwing send as closed so the caller can drop the socket", () => {
		const send = vi.fn(() => {
			throw new Error("socket gone");
		});
		expect(sendBounded({ send }, "frame")).toBe("closed");
	});
});
