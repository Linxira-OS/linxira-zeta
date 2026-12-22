import { describe, expect, test } from "vitest";
import type { ClientEvent, PagesClient, SubscriptionScope, Unsubscribe } from "@linxiraos/pages-contract";
import {
	HOST_RESYNC_REASONS,
	HostEventGate,
	createHostEventController,
	createSingleFlight,
	isHostInvalidationEvent,
	type HostInvalidation,
} from "../hostEvents";
import { PagesWebClient } from "../client";

function event(
	kind: ClientEvent["kind"],
	cursor: string,
	overrides: Record<string, unknown> = {},
): ClientEvent {
	return {
		kind,
		authorityEpoch: 1,
		stateVersion: 1,
		cursor,
		occurredAt: "2026-12-21T00:00:00.000Z",
		...overrides,
	} as ClientEvent;
}

function resync(cursor: string, reason: string, epoch = 1): ClientEvent {
	return {
		kind: "resync.required",
		reason,
		authorityEpoch: epoch,
		stateVersion: 1,
		cursor,
		occurredAt: "2026-12-21T00:00:00.000Z",
	};
}

describe("HostEventGate", () => {
	test("drops duplicate event envelopes", () => {
		const gate = new HostEventGate();
		const first = event("state.changed", "1");
		expect(gate.accept(first)).toEqual([first]);
		expect(gate.accept(first)).toEqual([]);
		// A duplicate after another event is still recognized inside the seen window.
		expect(gate.accept(event("state.changed", "2")).length).toBe(1);
		expect(gate.accept(first)).toEqual([]);
	});

	test("synthesizes one local resync for a non-contiguous cursor", () => {
		const gate = new HostEventGate();
		const first = event("state.changed", "1");
		const gap = event("state.changed", "3");
		expect(gate.accept(first)).toEqual([first]);
		const accepted = gate.accept(gap);
		expect(accepted.map(entry => entry.kind)).toEqual(["resync.required", "state.changed"]);
		const synthetic = accepted[0]!;
		expect(synthetic.kind === "resync.required" && synthetic.reason).toBe(HOST_RESYNC_REASONS.cursorGap);
		expect(accepted[1]).toBe(gap);
		// Cursor 4 follows the gap event: no second synthetic resync.
		expect(gate.accept(event("state.changed", "4"))).toHaveLength(1);
	});

	test("synthesizes one local resync when the authority epoch changes", () => {
		const gate = new HostEventGate();
		gate.accept(event("state.changed", "1", { authorityEpoch: 1 }));
		const changed = event("conversation.changed", "1", {
			authorityEpoch: 2,
			sessionId: "session-1" as never,
			streamSeq: 1,
			eventSeq: 1,
			update: {},
		});
		const accepted = gate.accept(changed);
		expect(accepted.map(entry => entry.kind)).toEqual(["resync.required", "conversation.changed"]);
		const synthetic = accepted[0]!;
		expect(synthetic.kind === "resync.required" && synthetic.reason).toBe(
			HOST_RESYNC_REASONS.authorityEpochChanged,
		);
		expect(synthetic.authorityEpoch).toBe(2);
		expect(gate.accept(event("state.changed", "2", { authorityEpoch: 2 }))).toHaveLength(1);
	});

	test("handles host resync.required once without double-synthesizing", () => {
		const gate = new HostEventGate();
		gate.accept(event("state.changed", "1"));
		const hostResync = resync("4", "host asked for a full refresh");
		expect(gate.accept(hostResync)).toEqual([hostResync]);
		expect(gate.accept(hostResync)).toEqual([]);
		expect(gate.accept(event("state.changed", "5"))).toHaveLength(1);
	});

	test("identifies only invalidating event kinds", () => {
		for (const kind of [
			"snapshot",
			"state.changed",
			"resync.required",
			"conversation.changed",
			"computer.changed",
		] as const) {
			expect(isHostInvalidationEvent(event(kind, "1"))).toBe(true);
		}
		expect(isHostInvalidationEvent(event("diagnostics.changed", "1"))).toBe(false);
	});
});

class EventSource {
	listener: ((event: ClientEvent) => void) | undefined;
	subscribe(_scope: SubscriptionScope, listener: (event: ClientEvent) => void): Unsubscribe {
		this.listener = listener;
		return () => {
			if (this.listener === listener) this.listener = undefined;
		};
	}
	emit(next: ClientEvent): void {
		this.listener?.(next);
	}
}

async function flushMicrotasks(): Promise<void> {
	await Promise.resolve();
	await Promise.resolve();
}

function json(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(payload), {
		status,
		headers: { "content-type": "application/json", ...headers },
	});
}

class FakeSocket {
	sent: string[] = [];
	closed = false;
	onopen?: () => void;
	onmessage?: (event: { data: string }) => void;
	onclose?: () => void;
	/** Deterministic open signal for reconnect tests (no wall-clock polling). */
	openHook?: () => void;

	constructor() {
		queueMicrotask(() => {
			if (this.closed) return;
			this.onopen?.();
			this.openHook?.();
		});
	}

	send(data: string): void {
		this.sent.push(data);
	}

	close(): void {
		this.drop();
	}

	drop(): void {
		if (this.closed) return;
		this.closed = true;
		this.onclose?.();
	}

	receive(payload: unknown): void {
		this.onmessage?.({ data: JSON.stringify(payload) });
	}
}

describe("host invalidation controller", () => {
	test("coalesces a burst of invalidating events into one listener call", async () => {
		const source = new EventSource();
		const controller = createHostEventController(source as unknown as Pick<PagesClient, "subscribe">);
		const calls: HostInvalidation[] = [];
		const off = controller.subscribe(invalidation => calls.push(invalidation));

		source.emit(event("state.changed", "1"));
		source.emit(event("conversation.changed", "2", { update: {} }));
		source.emit(event("computer.changed", "3", { change: {} }));
		expect(calls).toEqual([]);
		await flushMicrotasks();
		expect(calls).toHaveLength(1);

		// Non-invalidating events and identical repeats do not schedule another refresh.
		source.emit(event("diagnostics.changed", "4"));
		source.emit(event("state.changed", "5"));
		source.emit(event("state.changed", "5"));
		await flushMicrotasks();
		expect(calls).toHaveLength(2);

		off();
		controller.dispose();
		source.emit(event("state.changed", "6"));
		await flushMicrotasks();
		expect(calls).toHaveLength(2);
	});

	test("delivers a host or reconnect resync as an invalidation", async () => {
		const source = new EventSource();
		const controller = createHostEventController(source as unknown as Pick<PagesClient, "subscribe">);
		const reasons: string[] = [];
		controller.subscribe(invalidation => reasons.push(invalidation.reason));
		source.emit(resync("4", HOST_RESYNC_REASONS.reconnect));
		await flushMicrotasks();
		expect(reasons).toEqual([HOST_RESYNC_REASONS.reconnect]);
		controller.dispose();
	});

	test("skips a refresh while the previous one is still in flight", async () => {
		const source = new EventSource();
		const controller = createHostEventController(source as unknown as Pick<PagesClient, "subscribe">);
		const flight = createSingleFlight();
		const deferred = Promise.withResolvers<void>();
		let fetches = 0;
		controller.subscribe(() => {
			void flight.run(async () => {
				fetches += 1;
				await deferred.promise;
			});
		});

		source.emit(event("state.changed", "1"));
		await flushMicrotasks();
		expect(fetches).toBe(1);
		source.emit(event("state.changed", "2"));
		await flushMicrotasks();
		source.emit(event("state.changed", "3"));
		await flushMicrotasks();
		expect(fetches).toBe(1);

		deferred.resolve();
		await flushMicrotasks();
		expect(flight.busy).toBe(false);
		source.emit(event("state.changed", "4"));
		await flushMicrotasks();
		expect(fetches).toBe(2);
		controller.dispose();
	});

	test("single-flight reports busy and rejects concurrent tasks", async () => {
		const flight = createSingleFlight();
		const deferred = Promise.withResolvers<void>();
		let runs = 0;
		const first = flight.run(async () => {
			runs += 1;
			await deferred.promise;
		});
		await flushMicrotasks();
		expect(flight.busy).toBe(true);
		await expect(
			flight.run(() => {
				runs += 1;
			}),
		).resolves.toBe(false);
		expect(runs).toBe(1);
		deferred.resolve();
		await expect(first).resolves.toBe(true);
		expect(flight.busy).toBe(false);
	});
});

describe("PagesWebClient event consumption", () => {
	test("drops duplicate envelopes and synthesizes a resync on cursor gap and epoch change", async () => {
		const sockets: FakeSocket[] = [];
		const fetcher = async (input: RequestInfo | URL): Promise<Response> => {
			const url = String(input);
			if (url.endsWith("/api/v1/bootstrap")) return json({ contractVersion: 2 }, 200, { "x-pages-csrf": "csrf" });
			throw new Error(`unexpected request ${url}`);
		};
		const client = new PagesWebClient({
			baseUrl: "http://127.0.0.1:43143",
			fetcher,
			webSocketFactory: () => {
				const socket = new FakeSocket();
				sockets.push(socket);
				return socket;
			},
		});
		const received: ClientEvent[] = [];
		const off = client.subscribe({ scope: "all" }, next => received.push(next));
		await client.bootstrap();
		const socket = sockets[0]!;

		const first = event("snapshot", "1", { snapshot: {} });
		socket.receive(first);
		const gap = event("state.changed", "3");
		socket.receive(gap);
		socket.receive(gap);
		expect(received.map(entry => entry.kind)).toEqual([
			"snapshot",
			"resync.required",
			"state.changed",
		]);
		const gapResync = received[1]!;
		expect(gapResync.kind === "resync.required" && gapResync.reason).toBe(HOST_RESYNC_REASONS.cursorGap);

		const epochChanged = event("state.changed", "1", { authorityEpoch: 2 });
		socket.receive(epochChanged);
		expect(received.at(-2)?.kind).toBe("resync.required");
		const epochResync = received.at(-2)!;
		expect(epochResync.kind === "resync.required" && epochResync.reason).toBe(
			HOST_RESYNC_REASONS.authorityEpochChanged,
		);
		expect(received.at(-1)).toEqual(epochChanged);

		off();
		await client.close();
	});

	test("emits one reconnect resync after the event socket reopens", async () => {
		const sockets: FakeSocket[] = [];
		const secondOpen = Promise.withResolvers<void>();
		const fetcher = async (input: RequestInfo | URL): Promise<Response> => {
			const url = String(input);
			if (url.endsWith("/api/v1/bootstrap")) return json({ contractVersion: 2 }, 200, { "x-pages-csrf": "csrf" });
			throw new Error(`unexpected request ${url}`);
		};
		const client = new PagesWebClient({
			baseUrl: "http://127.0.0.1:43143",
			fetcher,
			reconnectBaseMs: 0,
			retryDelayMs: 0,
			webSocketFactory: () => {
				const socket = new FakeSocket();
				sockets.push(socket);
				if (sockets.length === 2) socket.openHook = () => secondOpen.resolve();
				return socket;
			},
		});
		const received: ClientEvent[] = [];
		const off = client.subscribe({ scope: "all" }, next => received.push(next));
		await client.bootstrap();
		expect(sockets).toHaveLength(1);
		sockets[0]!.receive(event("state.changed", "1"));
		expect(received.at(-1)?.kind).toBe("state.changed");

		sockets[0]!.drop();
		await secondOpen.promise;
		await flushMicrotasks();
		expect(sockets.length).toBe(2);
		expect(sockets[1]!.sent).toEqual([JSON.stringify({ scope: { scope: "all" } })]);
		const reconnect = received.find(
			entry => entry.kind === "resync.required" && entry.reason === HOST_RESYNC_REASONS.reconnect,
		);
		expect(reconnect).toBeDefined();
		expect(reconnect?.authorityEpoch).toBe(1);
		expect(reconnect?.cursor).toBe("1");

		off();
		await client.close();
	});
});
