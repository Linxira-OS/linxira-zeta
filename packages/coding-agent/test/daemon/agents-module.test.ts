/**
 * Daemon `agents` room v4 wire compatibility: a room keyed by pid carries
 * each member's full multi-root MeshState through roster/peer broadcasts and
 * forwards sends/receipts by target root/subagent id.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { agentsModule } from "../../src/daemon/modules/agents";
import type { ModuleClient, ModuleContext, ModuleOpen, ModuleTunnel } from "../../src/daemon/module";
import {
	AGENT_MESH_VERSION,
	type MeshDown,
	type MeshPeer,
	type MeshRoot,
	type MeshState,
	type MeshUp,
} from "../../src/irc/mesh-protocol";

const units: { stop(reason: string): Promise<void> }[] = [];

afterEach(async () => {
	for (const unit of units.splice(0)) await unit.stop("test done");
});

class FakeModuleTunnel implements ModuleTunnel {
	readonly client: ModuleClient;
	readonly sent: MeshDown[] = [];
	closed = false;
	#onData?: (chunk: Uint8Array) => void;
	#onClose?: () => void;

	constructor(pid: number) {
		this.client = { connectionId: `c-${pid}`, pid, build: "test" };
	}

	send(data: string | Uint8Array): boolean {
		const text = typeof data === "string" ? data : new TextDecoder().decode(data);
		for (const line of text.split("\n")) {
			const trimmed = line.trim();
			if (trimmed) this.sent.push(JSON.parse(trimmed) as MeshDown);
		}
		return true;
	}

	drained(): Promise<void> {
		return Promise.resolve();
	}

	start(onData: (chunk: Uint8Array) => void, onClose: () => void): void {
		this.#onData = onData;
		this.#onClose = onClose;
	}

	close(): void {
		this.closed = true;
	}

	emit(message: MeshUp): void {
		this.#onData?.(new TextEncoder().encode(`${JSON.stringify(message)}\n`));
	}

	/** Drop the tunnel as a dead process does: the room hears the close callback. */
	disconnect(): void {
		this.#onClose?.();
	}
}

const mainRoot: MeshRoot = {
	id: "Main",
	project: "/work/alpha",
	sessionFile: "/work/alpha.jsonl",
	status: "running",
	agents: [{ id: "Worker", status: "idle", sessionFile: "/work/alpha/Worker.jsonl" }],
	title: "Alpha",
	sessionId: "sess-alpha",
	lastActivityAt: 1_000,
};

const secondRoot: MeshRoot = {
	id: "sess-beta",
	project: "/work/beta",
	sessionFile: "/work/beta.jsonl",
	status: "idle",
	agents: [],
	title: "Beta",
	sessionId: "sess-beta",
	lastActivityAt: 2_000,
};

const hostState: MeshState = {
	project: "/work/alpha",
	sessionFile: "/work/alpha.jsonl",
	status: "running",
	agents: mainRoot.agents,
	title: "Alpha",
	sessionId: "sess-alpha",
	lastActivityAt: 1_000,
	roots: [mainRoot, secondRoot],
};

describe("daemon agents module v4", () => {
	it("forwards multi-root peer state and routes deliveries/receipts by agent id", async () => {
		expect(agentsModule.version).toBe(AGENT_MESH_VERSION);
		const unit = await agentsModule.open({} as ModuleContext, {} as ModuleOpen);
		units.push(unit);

		const first = new FakeModuleTunnel(500);
		const second = new FakeModuleTunnel(501);
		unit.attach(first, undefined);
		unit.attach(second, undefined);
		first.emit({ t: "state", state: hostState });

		const peerFrame = second.sent.find(message => message.t === "peer");
		expect(peerFrame?.t).toBe("peer");
		if (peerFrame?.t !== "peer") throw new Error("expected peer frame");
		const peer: MeshPeer = peerFrame.peer;
		expect(peer).toMatchObject({ pid: 500, ...hostState });
		expect(peer.roots).toEqual([mainRoot, secondRoot]);

		// A late joiner gets the full multi-root state in its roster.
		const third = new FakeModuleTunnel(502);
		unit.attach(third, undefined);
		const roster = third.sent.find(message => message.t === "roster");
		expect(roster?.t).toBe("roster");
		if (roster?.t !== "roster") throw new Error("expected roster frame");
		expect(roster.peers.find(entry => entry.pid === 500)?.roots).toEqual([mainRoot, secondRoot]);

		second.emit({
			t: "send",
			id: "send-1",
			toPid: 500,
			to: "sess-beta",
			from: "Main",
			body: "hello beta",
		});
		const deliver = first.sent.find(message => message.t === "deliver");
		expect(deliver).toMatchObject({
			t: "deliver",
			fromPid: 501,
			from: "Main",
			to: "sess-beta",
			body: "hello beta",
		});
		if (deliver?.t !== "deliver") throw new Error("expected deliver frame");
		expect(second.sent.some(message => message.t === "receipt")).toBe(false);

		first.emit({
			t: "receipt",
			id: deliver.id,
			receipt: { to: "sess-beta", outcome: "injected" },
		});
		const receipt = second.sent.find(message => message.t === "receipt");
		expect(receipt).toEqual({
			t: "receipt",
			id: "send-1",
			receipt: { to: "sess-beta", outcome: "injected" },
		});

		// A departed instance leaves the roster: its pid stops being a peer.
		first.disconnect();
		const afterLeave = third.sent.filter(message => message.t === "roster").at(-1);
		expect(afterLeave?.t).toBe("roster");
		if (afterLeave?.t !== "roster") throw new Error("expected roster frame");
		expect(afterLeave.peers.some(entry => entry.pid === 500)).toBe(false);
		second.emit({ t: "send", id: "send-gone", toPid: 500, to: "Main", from: "Main", body: "hello" });
		expect(second.sent.at(-1)).toMatchObject({
			t: "receipt",
			id: "send-gone",
			receipt: { to: "Main", outcome: "failed" },
		});

		second.emit({ t: "send", id: "send-missing", toPid: 999, to: "Main", from: "Main", body: "hello" });
		expect(second.sent.at(-1)).toMatchObject({
			t: "receipt",
			id: "send-missing",
			receipt: { to: "Main", outcome: "failed" },
		});
	});
});
