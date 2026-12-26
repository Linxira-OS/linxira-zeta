/**
 * AgentMesh instance behavior over a fake daemon tunnel: multi-root peer
 * filtering, target validation/address wire shape, label resolution,
 * source-driven republish without fake activity, and local delivery alias
 * normalization / sender address preservation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import { TempDir } from "@linxiraos/pi-utils";
import { Settings } from "@linxiraos/zeta/config/settings";
import * as daemonClientModule from "../src/daemon/client";
import { canonicalProjectDir } from "../src/daemon/paths";
import { AgentProtocolHandler } from "../src/internal-urls/agent-protocol";
import { parseInternalUrl } from "../src/internal-urls/parse";
import type { DaemonClient, DaemonTunnel } from "../src/daemon/protocol";
import { IrcBus } from "../src/irc/bus";
import type { IrcMessage } from "../src/irc/irc-types";
import { agentMesh, bindHostAgentMesh } from "../src/irc/mesh";
import { AgentMesh, type AgentMeshSource } from "../src/irc/mesh-link";
import {
	AGENT_MESH_KIND,
	AGENT_MESH_VERSION,
	formatPeerAddress,
	type MeshDown,
	type MeshPeer,
	type MeshRoot,
	type MeshState,
	type MeshSubagent,
	type MeshUp,
} from "../src/irc/mesh-protocol";
import { AgentRegistry } from "../src/registry/agent-registry";
import type { AgentSessionHandle } from "../src/session/agent-session-handle";

const meshes: AgentMesh[] = [];

class FakeTunnel implements DaemonTunnel {
	readonly unit = {} as never;
	readonly sent: MeshUp[] = [];
	closed = false;
	#onData?: (chunk: Uint8Array) => void;

	send(data: string | Uint8Array): boolean {
		const text = typeof data === "string" ? data : new TextDecoder().decode(data);
		for (const line of text.split("\n")) {
			const trimmed = line.trim();
			if (trimmed) this.sent.push(JSON.parse(trimmed) as MeshUp);
		}
		return true;
	}

	drained(): Promise<void> {
		return Promise.resolve();
	}

	start(onData: (chunk: Uint8Array) => void, _onClose: (reason: string | null) => void): void {
		this.#onData = onData;
	}

	close(): void {
		this.closed = true;
	}

	ref(): void {}

	unref(): void {}

	emit(message: MeshDown): void {
		this.#onData?.(new TextEncoder().encode(`${JSON.stringify(message)}\n`));
	}
}

async function waitFor<T>(what: string, probe: () => T | undefined): Promise<T> {
	// The fake daemon and tunnel settle entirely in microtasks; yield through
	// them deterministically instead of waiting on the wall clock.
	for (let tick = 0; tick < 200; tick += 1) {
		const value = probe();
		if (value !== undefined) return value;
		await Promise.resolve();
	}
	throw new Error(`timed out waiting for ${what}`);
}

function fakeClient(tunnel: FakeTunnel): DaemonClient {
	return {
		welcome: { caps: { [AGENT_MESH_KIND]: AGENT_MESH_VERSION } },
		onReconnect: () => () => {},
		open: async () => ({ lease: "lease-1", unit: { id: "unit-1" } }),
		release: async () => {},
		attach: async () => tunnel,
	} as unknown as DaemonClient;
}

interface TestSource extends AgentMeshSource {
	setState(state: MeshState): void;
	notify(): void;
}

function testSource(initial: MeshState, project = initial.project): TestSource {
	let current = initial;
	const listeners = new Set<() => void>();
	return {
		snapshot: () => current,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		project: () => project,
		setState(next) {
			current = next;
		},
		notify() {
			for (const listener of listeners) listener();
		},
	};
}

async function connectMesh(
	source: AgentMeshSource,
	options?: { publishIntervalMs?: number },
): Promise<{
	mesh: AgentMesh;
	tunnel: FakeTunnel;
}> {
	const tunnel = new FakeTunnel();
	vi.spyOn(daemonClientModule, "daemonClient").mockResolvedValue(fakeClient(tunnel));
	const mesh = new AgentMesh(source, options);
	meshes.push(mesh);
	await waitFor("initial mesh state", () => tunnel.sent.find(message => message.t === "state"));
	return { mesh, tunnel };
}

const worker: MeshSubagent = {
	id: "Sub",
	status: "running",
	sessionFile: "/work/caller/Sub.jsonl",
};

const mainRoot: MeshRoot = {
	id: "Main",
	project: "/work/caller",
	sessionFile: "/work/caller.jsonl",
	status: "idle",
	agents: [worker],
	title: "Alpha",
	sessionId: "sess-alpha",
	lastActivityAt: 1_000,
};

const secondaryRoot: MeshRoot = {
	id: "sess-beta",
	project: "/work/other",
	sessionFile: "/work/other.jsonl",
	status: "idle",
	agents: [],
	title: "Beta",
	sessionId: "sess-beta",
	lastActivityAt: 5_000,
};

function selfState(): MeshState {
	return {
		project: "/work/caller",
		sessionFile: "/work/caller.jsonl",
		status: "idle",
		agents: [worker],
		title: "Local",
		sessionId: "sess-alpha",
		lastActivityAt: 1_000,
		roots: [mainRoot],
	};
}

function peerList(): MeshPeer[] {
	return [
		{
			pid: 200,
			project: "/work/caller",
			sessionFile: "/work/caller.jsonl",
			status: "idle",
			agents: [worker],
			title: "Alpha",
			roots: [mainRoot, secondaryRoot],
		},
		{
			pid: 201,
			project: "/work/other",
			sessionFile: "/work/other.jsonl",
			status: "idle",
			agents: [],
			title: "Beta",
			roots: [
				{
					id: "Main",
					project: "/work/other",
					sessionFile: "/work/other.jsonl",
					status: "idle",
					agents: [],
					title: "Beta",
					lastActivityAt: 4_000,
				},
			],
		},
		{
			pid: 202,
			project: "/work/caller",
			sessionFile: null,
			status: "idle",
			agents: [],
			title: "Gamma",
			lastActivityAt: 3_000,
		},
	];
}

beforeEach(() => {
	AgentRegistry.resetGlobalForTests();
	IrcBus.resetGlobalForTests();
});

afterEach(() => {
	for (const mesh of meshes.splice(0)) mesh.stop();
	vi.restoreAllMocks();
	IrcBus.resetGlobalForTests();
	AgentRegistry.resetGlobalForTests();
});

describe("AgentMesh", () => {
	it("filters peers by any matching root, with explicit project and allProjects overrides", async () => {
		const { mesh, tunnel } = await connectMesh(testSource(selfState()), { publishIntervalMs: 0 });
		tunnel.emit({ t: "roster", peers: peerList() });

		expect(mesh.peers().map(peer => peer.pid)).toEqual([200, 202]);
		expect(mesh.peers({ project: "/work/other" }).map(peer => peer.pid)).toEqual([200, 201]);
		expect(mesh.peers({ allProjects: true }).map(peer => peer.pid)).toEqual([200, 201, 202]);
		expect(mesh.peer(200)?.pid).toBe(200);
		expect(mesh.peer(process.pid)).toBeUndefined();
		expect(mesh.project).toBe("/work/caller");
	});

	it("resolves labels for primary, alias, secondary roots and subagents", async () => {
		const { mesh, tunnel } = await connectMesh(testSource(selfState()), { publishIntervalMs: 0 });
		tunnel.emit({ t: "roster", peers: peerList() });

		expect(mesh.label({ pid: 200 })).toBe("Alpha");
		expect(mesh.label({ pid: 200, id: "Main" })).toBe("Alpha");
		expect(mesh.label({ pid: 200, id: "main" })).toBe("Alpha");
		expect(mesh.label({ pid: 200, id: "Sub" })).toBe("Alpha/Sub");
		expect(mesh.label({ pid: 200, id: "sess-beta" })).toBe("Beta");
		expect(mesh.label({ pid: 200, id: "Missing" })).toBeUndefined();
		expect(mesh.label({ pid: 999 })).toBeUndefined();
	});

	it("validates target root/subagent existence and routes agent addresses", async () => {
		const { mesh, tunnel } = await connectMesh(testSource(selfState()), { publishIntervalMs: 0 });
		tunnel.emit({ t: "roster", peers: peerList() });

		const missingSub = await mesh.send({ pid: 200, id: "Ghost" }, "Main", "hello");
		expect(missingSub).toMatchObject({ to: "200/Ghost", outcome: "failed" });
		expect(missingSub.error).toContain('No agent "Ghost"');
		const missingPeer = await mesh.send({ pid: 999 }, "Main", "hello");
		expect(missingPeer).toMatchObject({ to: "999", outcome: "failed" });
		expect(missingPeer.error).toContain("999");
		expect(tunnel.sent.filter(message => message.t === "send")).toEqual([]);

		const sendAndSettle = async (to: { pid: number; id?: string }, expectedWireTo: string): Promise<void> => {
			const pending = mesh.send(to, "Main", "hello");
			const wire = tunnel.sent.at(-1);
			expect(wire?.t).toBe("send");
			if (wire?.t !== "send") throw new Error("expected a send frame");
			expect(wire.to).toBe(expectedWireTo);
			expect(wire.toPid).toBe(to.pid);
			tunnel.emit({
				t: "receipt",
				id: wire.id,
				receipt: { to: expectedWireTo, outcome: "injected" },
			});
			const receipt = await pending;
			expect(receipt.outcome).toBe("injected");
			expect(receipt.to).toBe(formatPeerAddress(to));
		};

		await sendAndSettle({ pid: 200 }, "Main");
		await sendAndSettle({ pid: 200, id: "main" }, "Main");
		await sendAndSettle({ pid: 200, id: "sess-beta" }, "sess-beta");
		await sendAndSettle({ pid: 200, id: "Sub" }, "Sub");
		await sendAndSettle({ pid: 202 }, "Main");
	});

	it("drops a root a peer stops advertising so stale roots are not addressable", async () => {
		const { mesh, tunnel } = await connectMesh(testSource(selfState()), { publishIntervalMs: 0 });
		tunnel.emit({ t: "roster", peers: peerList() });
		expect(mesh.label({ pid: 200, id: "sess-beta" })).toBe("Beta");

		// A host that closes one root republishes without it: the stale root must stop resolving.
		tunnel.emit({ t: "peer", peer: { ...peerList()[0]!, roots: [mainRoot] } });
		expect(mesh.label({ pid: 200, id: "sess-beta" })).toBeUndefined();
		const stale = await mesh.send({ pid: 200, id: "sess-beta" }, "Main", "hello");
		expect(stale).toMatchObject({ to: "200/sess-beta", outcome: "failed" });
		expect(stale.error).toContain("Main, Sub");

		// A pid missing from the roster (its instance left) is gone entirely.
		tunnel.emit({ t: "roster", peers: [] });
		expect(mesh.peers({ allProjects: true })).toEqual([]);
		expect((await mesh.send({ pid: 200 }, "Main", "hello")).outcome).toBe("failed");
	});

	it("republishes source changes without changing the activity timestamp", async () => {
		const source = testSource(selfState());
		const { tunnel } = await connectMesh(source, { publishIntervalMs: 0 });
		const initial = tunnel.sent.find(message => message.t === "state");
		expect(initial?.t).toBe("state");
		if (initial?.t !== "state") throw new Error("expected initial state");
		const initialActivity = initial.state.lastActivityAt;

		const nextRoot = { ...mainRoot, title: "Alpha Renamed" };
		source.setState({ ...selfState(), title: "Alpha Renamed", roots: [nextRoot] });
		source.notify();
		const updated = await waitFor("updated metadata state", () => {
			const states = tunnel.sent.filter(
				(message): message is Extract<MeshUp, { t: "state" }> => message.t === "state",
			);
			return states.length > 1 ? states.at(-1) : undefined;
		});
		expect(updated.state.title).toBe("Alpha Renamed");
		expect(updated.state.roots?.[0]?.title).toBe("Alpha Renamed");
		expect(updated.state.lastActivityAt).toBe(initialActivity);
		expect(updated.state.roots?.[0]?.lastActivityAt).toBe(initialActivity);
	});

	it("installs the process-global host mesh and disposes it idempotently", async () => {
		const projectDir = await daemonClientModule.canonicalProjectDir(process.cwd());
		AgentRegistry.global().registerRoot({
			displayName: "Host Main",
			kind: "main",
			session: {
				sessionName: "Host Main",
				sessionManager: {
					getCwd: () => projectDir,
					getSessionId: () => "sess-host",
					getSessionFile: () => undefined,
					getArtifactsDir: () => null,
					getUsageStatistics: () => ({}) as never,
				},
			} as unknown as AgentSessionHandle,
			sessionFile: null,
			status: "idle",
			sessionId: "sess-host",
		});
		const tunnels: FakeTunnel[] = [];
		vi.spyOn(daemonClientModule, "daemonClient").mockImplementation(async () => {
			const tunnel = new FakeTunnel();
			tunnels.push(tunnel);
			return fakeClient(tunnel);
		});
		const dispose = bindHostAgentMesh(projectDir);
		try {
			const initial = await waitFor("host mesh state", () => {
				const state = tunnels[0]?.sent.find(message => message.t === "state");
				return state?.t === "state" ? state : undefined;
			});
			expect(agentMesh()).toBeDefined();
			expect(initial.state.roots?.map(root => root.id)).toEqual(["Main"]);
			expect(initial.state.roots?.[0]).toMatchObject({
				id: "Main",
				project: projectDir,
				title: "Host Main",
			});
			dispose();
			dispose();
			expect(agentMesh()).toBeUndefined();
			expect(tunnels[0]?.closed).toBe(true);
		} finally {
			dispose();
		}
	});

	it("normalizes the main alias for local delivery and preserves sender pid/pid-id addresses", async () => {
		const delivered: IrcMessage[] = [];
		const localHandle = (sessionId: string): AgentSessionHandle =>
			({
				deliverIrcMessage: async (message: IrcMessage) => {
					delivered.push(message);
					return "injected";
				},
				emitIrcRelayObservation: () => {},
				sessionManager: {
					getCwd: () => "/work/caller",
					getSessionId: () => sessionId,
					getSessionFile: () => undefined,
					getArtifactsDir: () => null,
					getUsageStatistics: () => ({}) as never,
				},
			}) as unknown as AgentSessionHandle;
		const registry = AgentRegistry.global();
		registry.registerRoot({
			displayName: "Local Main",
			kind: "main",
			session: localHandle("sess-local"),
			sessionFile: null,
			status: "idle",
			sessionId: "sess-local",
		});
		registry.registerRoot({
			displayName: "Local Second",
			kind: "main",
			session: localHandle("sess-second"),
			sessionFile: null,
			status: "idle",
			sessionId: "sess-second",
		});

		const { tunnel } = await connectMesh(testSource(selfState()), { publishIntervalMs: 0 });
		tunnel.emit({ t: "roster", peers: peerList() });

		const deliver = async (message: Extract<MeshDown, { t: "deliver" }>): Promise<void> => {
			tunnel.emit(message);
			await waitFor(`receipt ${message.id}`, () =>
				tunnel.sent.find(entry => entry.t === "receipt" && entry.id === message.id),
			);
		};

		await deliver({ t: "deliver", id: "d1", fromPid: 200, from: "Main", to: "main", body: "one" });
		await deliver({ t: "deliver", id: "d2", fromPid: 200, from: "Sub", to: "Main", body: "two" });
		await deliver({
			t: "deliver",
			id: "d3",
			fromPid: 200,
			from: "sess-beta",
			to: "sess-second",
			body: "three",
		});

		expect(delivered.map(message => ({ from: message.from, to: message.to, fromLabel: message.fromLabel }))).toEqual([
			{ from: "200", to: "Main", fromLabel: "Alpha" },
			{ from: "200/Sub", to: "Main", fromLabel: "Alpha/Sub" },
			{ from: "200/sess-beta", to: "sess-second", fromLabel: "Beta" },
		]);
		const receipts = tunnel.sent.filter(
			(message): message is Extract<MeshUp, { t: "receipt" }> => message.t === "receipt",
		);
		expect(receipts.map(receipt => receipt.receipt.outcome)).toEqual(["injected", "injected", "injected"]);
	});
});

describe("agent://peers project scope", () => {
	it("uses the calling session's cwd on a serve host, not the host's advertised anchor", async () => {
		const temp = TempDir.createSync("@zeta-peers-project-");
		try {
			await fs.mkdir(temp.join("alpha"), { recursive: true });
			await fs.mkdir(temp.join("beta"), { recursive: true });
			const alpha = await canonicalProjectDir(temp.join("alpha"));
			const beta = await canonicalProjectDir(temp.join("beta"));
			const hostAnchor = temp.path();
			const { mesh, tunnel } = await connectMesh(
				testSource({ project: hostAnchor, sessionFile: null, status: "idle", agents: [] }, hostAnchor),
				{ publishIntervalMs: 0 },
			);
			tunnel.emit({
				t: "roster",
				peers: [
					{
						pid: 300,
						project: alpha,
						sessionFile: null,
						status: "idle",
						agents: [],
						roots: [{ id: "Main", project: alpha, sessionFile: null, status: "idle", agents: [] }],
					},
					{
						pid: 301,
						project: beta,
						sessionFile: null,
						status: "idle",
						agents: [],
						roots: [{ id: "Main", project: beta, sessionFile: null, status: "idle", agents: [] }],
					},
				],
			});

			const handler = new AgentProtocolHandler(() => mesh);
			const settings = Settings.isolated();
			const alphaPeers = await handler.resolve(parseInternalUrl("agent://peers"), { cwd: alpha, settings });
			expect(alphaPeers.content).toContain("agent://300");
			expect(alphaPeers.content).not.toContain("agent://301");
			expect(alphaPeers.content).toContain(`this project: ${alpha}`);

			const betaPeers = await handler.resolve(parseInternalUrl("agent://peers"), { cwd: beta, settings });
			expect(betaPeers.content).toContain("agent://301");
			expect(betaPeers.content).not.toContain("agent://300");

			const allPeers = await handler.resolve(parseInternalUrl("agent://peers?all"), { cwd: alpha, settings });
			expect(allPeers.content).toContain("agent://300");
			expect(allPeers.content).toContain("agent://301");
		} finally {
			temp.removeSync();
		}
	});
});
