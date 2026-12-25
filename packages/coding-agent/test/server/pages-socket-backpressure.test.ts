import { describe, expect, it, vi } from "bun:test";
import { PagesHost, PagesOperations } from "../../src/server/pages-host";
import type { PagesSocket } from "../../src/server/pages-host/server";
import { WS_BACKPRESSURE_THRESHOLD } from "../../src/utils/ws-backpressure";

describe("Pages socket backpressure", () => {
	it("drops a socket that has not drained while the session and other sockets stay live", () => {
		const host = new PagesHost(new PagesOperations(), { pairingCode: "123456" });
		const slowSend = vi.fn();
		const slowClose = vi.fn();
		const slow: PagesSocket = {
			bufferedAmount: WS_BACKPRESSURE_THRESHOLD,
			send: slowSend,
			close: slowClose,
		};
		const fast: string[] = [];
		const fastSocket: PagesSocket = { send: data => void fast.push(String(data)) };
		host.attachSocket("", slow);
		host.attachSocket("", fastSocket);
		try {
			host.notifyStateInvalidated();
			expect(slowSend).not.toHaveBeenCalled();
			expect(slowClose).toHaveBeenCalledTimes(1);
			expect(fast).toHaveLength(1);
			expect(fast[0]).toContain('"kind":"state.changed"');

			host.notifyStateInvalidated();
			expect(slowSend).not.toHaveBeenCalled();
			expect(slowClose).toHaveBeenCalledTimes(1);
			expect(fast).toHaveLength(2);
		} finally {
			host.detachSocket("", fastSocket);
		}
	});
});
