/**
 * Peer roster and peer metadata contracts for `agent://`:
 * - `agent://peers` lists the current project by default and all projects with `?all`,
 *   ordered by most recent activity.
 * - `agent://<pid>` includes title/project/session/status/activity metadata even when
 *   that peer has not written a session file yet.
 * - `agent://<pid>/<id>` prepends peer metadata to document reads while preserving raw
 *   JSON-path extraction values.
 */
import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentProtocolHandler, type AgentMeshView } from "@linxiraos/zeta/internal-urls/agent-protocol";
import { parseInternalUrl } from "@linxiraos/zeta/internal-urls/parse";
import { IrcBus, type IrcBusApi, type IrcSend } from "@linxiraos/zeta/irc/bus";
import {
	type MeshPeer,
	type MeshRoot,
	type MeshSubagent,
	compareMeshPeers,
	meshPeerMatchesProject,
} from "@linxiraos/zeta/irc/mesh-protocol";
import type { AgentRegistryApi } from "@linxiraos/zeta/registry/agent-registry";
import { CURRENT_SESSION_VERSION } from "@linxiraos/zeta/session/session-entries";
import type { ToolSession } from "@linxiraos/zeta/tools";

const tempDirs: TempDir[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) dir.removeSync();
	IrcBus.resetGlobalForTests();
});

function settingContext() {
	return { settings: Settings.isolated({ "task.crossInstance": true }) };
}

function makePeer(overrides: Partial<MeshPeer> & Pick<MeshPeer, "pid" | "project">): MeshPeer {
	return {
		sessionFile: null,
		status: "idle",
		agents: [],
		...overrides,
	};
}

describe("agent:// peers", () => {
	it("orders peers by recent activity, then prefers running on ties", () => {
		const old = makePeer({ pid: 11, project: "/work/alpha", status: "running", lastActivityAt: 1_000 });
		const idle = makePeer({ pid: 12, project: "/work/alpha", status: "idle", lastActivityAt: 5_000 });
		const running = makePeer({ pid: 13, project: "/work/alpha", status: "running", lastActivityAt: 5_000 });
		expect([old, idle, running].sort(compareMeshPeers).map(peer => peer.pid)).toEqual([13, 12, 11]);
	});

	it("lists current-project peers by default and every project with ?all, most recent first", async () => {
		const temp = TempDir.createSync("@zeta-agent-peer-");
		tempDirs.push(temp);
		const sessionFile = path.join(temp.path(), "alpha.jsonl");
		const artifactsDir = sessionFile.slice(0, -".jsonl".length);
		await fs.mkdir(artifactsDir, { recursive: true });
		await fs.writeFile(path.join(artifactsDir, "Worker.md"), "worker report\n");
		await fs.writeFile(path.join(artifactsDir, "Worker.json"), JSON.stringify({ data: "ok" }));

		const peers: MeshPeer[] = [
			makePeer({
				pid: 101,
				project: "/work/alpha",
				title: "Alpha old",
				sessionId: "session-old",
				lastActivityAt: 1_000,
			}),
			makePeer({
				pid: 102,
				project: "/work/alpha",
				title: "Alpha active",
				sessionId: "session-active",
				sessionFile,
				status: "running",
				lastActivityAt: 5_000,
				agents: [{ id: "Worker", status: "running", sessionFile: path.join(artifactsDir, "Worker.jsonl") }],
			}),
			makePeer({
				pid: 201,
				project: "/work/beta",
				title: "Beta latest",
				sessionId: "session-beta",
				lastActivityAt: 9_000,
			}),
		];
		const mesh: AgentMeshView = {
			project: "/work/alpha",
			peers: options =>
				(options?.allProjects ? peers : peers.filter(peer => peer.project === "/work/alpha")).slice(),
			peer: pid => peers.find(peer => peer.pid === pid),
		};
		const handler = new AgentProtocolHandler(() => mesh);

		const current = await handler.resolve(new URL("agent://peers") as never, settingContext() as never);
		expect(current.content).toContain("# Agent peers (this project: /work/alpha)");
		expect(current.content).toContain("agent://102 — Alpha active · running");
		expect(current.content).toContain("session-active");
		expect(current.content).toContain("folder alpha");
		expect(current.content).toContain("1 subagent");
		expect(current.content).not.toContain("Beta latest");
		expect(current.content.indexOf("agent://102")).toBeLessThan(current.content.indexOf("agent://101"));

		const all = await handler.resolve(new URL("agent://peers?all") as never, settingContext() as never);
		expect(all.content).toContain("# Agent peers (all projects)");
		expect(all.content).toContain("project /work/beta");
		expect(all.content.indexOf("agent://201")).toBeLessThan(all.content.indexOf("agent://102"));
		expect(all.content.indexOf("agent://102")).toBeLessThan(all.content.indexOf("agent://101"));
	});

	it("shows peer metadata before the no-session-file notice", async () => {
		const peer = makePeer({
			pid: 101,
			project: "/work/alpha",
			title: "Alpha old",
			sessionId: "session-old",
			status: "idle",
			lastActivityAt: 1_000,
		});
		const handler = new AgentProtocolHandler(() => ({
			project: "/work/alpha",
			peers: () => [peer],
			peer: pid => (pid === peer.pid ? peer : undefined),
		}));

		const resource = await handler.resolve(new URL("agent://101") as never, settingContext() as never);
		expect(resource.content).toStartWith("# Alpha old\n\n");
		expect(resource.content).toContain('- Peer: pid 101 ("Alpha old")');
		expect(resource.content).toContain("- Project: /work/alpha (alpha)");
		expect(resource.content).toContain("- Session: session-old");
		expect(resource.content).toContain("- Status: idle");
		expect(resource.content).toContain("No session file is available for this peer yet (status: idle).");
	});

	it("prefixes metadata to remote subagent docs without corrupting JSON-path extraction", async () => {
		const temp = TempDir.createSync("@zeta-agent-peer-sub-");
		tempDirs.push(temp);
		const sessionFile = path.join(temp.path(), "alpha.jsonl");
		const artifactsDir = sessionFile.slice(0, -".jsonl".length);
		await fs.mkdir(artifactsDir, { recursive: true });
		await fs.writeFile(path.join(artifactsDir, "Worker.md"), "worker report\n");
		await fs.writeFile(path.join(artifactsDir, "Worker.json"), JSON.stringify({ data: "ok" }));
		const peer = makePeer({
			pid: 102,
			project: "/work/alpha",
			title: "Alpha active",
			sessionId: "session-active",
			sessionFile,
			status: "running",
			lastActivityAt: 5_000,
			agents: [{ id: "Worker", status: "running", sessionFile: path.join(artifactsDir, "Worker.jsonl") }],
		});
		const handler = new AgentProtocolHandler(() => ({
			project: "/work/alpha",
			peers: () => [peer],
			peer: pid => (pid === peer.pid ? peer : undefined),
		}));

		const doc = await handler.resolve(new URL("agent://102/Worker") as never, settingContext() as never);
		expect(doc.content).toStartWith("# Alpha active/Worker\n\n");
		expect(doc.content).toContain("- Subagent: Worker · running");
		expect(doc.content).toContain("worker report");
		expect(doc.notes).toContain("Peer metadata");

		const value = await handler.resolve(new URL("agent://102/Worker/data") as never, settingContext() as never);
		expect(value.content).toBe("ok");
		expect(value.notes?.some(note => note.startsWith("Peer: Alpha active"))).toBeTrue();
	});

	it("reports a missing peer with the cross-project roster hint", async () => {
		const handler = new AgentProtocolHandler(() => ({
			project: "/work/alpha",
			peers: () => [],
			peer: () => undefined,
		}));
		await expect(handler.resolve(new URL("agent://999") as never, settingContext() as never)).rejects.toThrow(
			"agent://peers?all",
		);
	});
});

/** A serve-host peer: a primary `Main` root plus a second top-level root in another project. */
function multiRootPeer(sessionFiles: { alpha: string | null; beta: string | null }): MeshPeer {
	const betaWorker: MeshSubagent | undefined = sessionFiles.beta
		? {
				id: "BetaWorker",
				status: "running",
				sessionFile: path.join(sessionFiles.beta.slice(0, -".jsonl".length), "BetaWorker.jsonl"),
			}
		: undefined;
	const roots: MeshRoot[] = [
		{
			id: "Main",
			project: "/work/alpha",
			sessionFile: sessionFiles.alpha,
			status: "running",
			agents: [{ id: "Worker", status: "running", sessionFile: "/work/alpha/Worker.jsonl" }],
			title: "Alpha",
			sessionId: "sess-alpha",
			lastActivityAt: 5_000,
		},
		{
			id: "sess-beta",
			project: "/work/beta",
			sessionFile: sessionFiles.beta,
			status: "idle",
			agents: betaWorker ? [betaWorker] : [],
			title: "Beta",
			sessionId: "sess-beta",
			lastActivityAt: 9_000,
		},
	];
	return makePeer({
		pid: 300,
		project: "/work/alpha",
		sessionFile: sessionFiles.alpha,
		status: "running",
		title: "Alpha",
		roots,
	});
}

/** The mesh surface as `AgentMesh` exposes it: peer filtering matches any root's project. */
function meshView(peers: MeshPeer[], project = "/work/alpha"): AgentMeshView {
	return {
		project,
		peers: options => (options?.allProjects ? peers : peers.filter(peer => meshPeerMatchesProject(peer, project))),
		peer: pid => peers.find(peer => peer.pid === pid),
	};
}

function sessionHeader(id: string, cwd: string): string {
	return `${JSON.stringify({ type: "session", version: CURRENT_SESSION_VERSION, id, timestamp: new Date().toISOString(), cwd })}\n`;
}

/** Records what `write agent://<pid>...` hands to the bus; the bus itself is not under test here. */
function captureBus(): { from: string; to: string; body: string; localOnly?: boolean }[] {
	const sent: { from: string; to: string; body: string; localOnly?: boolean }[] = [];
	IrcBus.installGlobal({
		send: async (msg: IrcSend) => {
			sent.push({ from: msg.from, to: msg.to, body: msg.body, localOnly: msg.localOnly });
			return { to: msg.to, outcome: "injected" };
		},
	} as unknown as IrcBusApi);
	return sent;
}

function writeSession(): ToolSession {
	const registry = {
		get: () => undefined,
		list: () => [],
		resolveMainAlias: () => undefined,
	} as unknown as AgentRegistryApi;
	return {
		settings: Settings.isolated({ "task.crossInstance": true }),
		taskDepth: 0,
		enableIrc: true,
		agentRegistry: registry,
		getAgentId: () => "Main",
	} as unknown as ToolSession;
}

describe("agent:// multi-root peers", () => {
	it("lists every root of a host as its own addressable agent, filtered by project", async () => {
		const host = multiRootPeer({ alpha: "/work/alpha.jsonl", beta: "/work/beta.jsonl" });
		const otherProject = makePeer({ pid: 201, project: "/work/beta", status: "idle", title: "Solo" });
		const handler = new AgentProtocolHandler(() => meshView([host, otherProject]));

		const current = await handler.resolve(new URL("agent://peers") as never, settingContext() as never);
		expect(current.content).toContain("- agent://300 — Alpha · running");
		expect(current.content).toContain("folder alpha");
		expect(current.content).toContain("1 subagent: Worker");
		expect(current.content).toContain("- agent://300/sess-beta — Beta · idle");
		expect(current.content).toContain("project /work/beta");
		expect(current.content).toContain("session sess-beta");
		expect(current.content.indexOf("agent://300 —")).toBeLessThan(current.content.indexOf("agent://300/sess-beta"));
		// The other project's peer is not listed, but the host's own root in it is.
		expect(current.content).not.toContain("agent://201");

		const all = await handler.resolve(new URL("agent://peers?all") as never, settingContext() as never);
		expect(all.content).toContain("# Agent peers (all projects)");
		expect(all.content).toContain("- agent://300/sess-beta — Beta · idle");
		expect(all.content).toContain("project /work/alpha");
		expect(all.content).toContain("agent://201 — Solo");
	});

	it("reads a non-primary root and its subagent from that root's own transcript", async () => {
		const temp = TempDir.createSync("@zeta-agent-peer-root-");
		tempDirs.push(temp);
		const alphaSession = path.join(temp.path(), "alpha.jsonl");
		const betaSession = path.join(temp.path(), "beta.jsonl");
		await fs.writeFile(alphaSession, sessionHeader("sess-alpha", "/work/alpha"));
		await fs.writeFile(betaSession, sessionHeader("sess-beta", "/work/beta"));
		const betaDir = betaSession.slice(0, -".jsonl".length);
		await fs.mkdir(betaDir, { recursive: true });
		await fs.writeFile(path.join(betaDir, "BetaWorker.md"), "beta worker report\n");
		await fs.writeFile(path.join(betaDir, "BetaWorker.json"), JSON.stringify({ data: "ok" }));

		const host = multiRootPeer({ alpha: alphaSession, beta: betaSession });
		const handler = new AgentProtocolHandler(() => meshView([host]));

		const primary = await handler.resolve(new URL("agent://300") as never, settingContext() as never);
		expect(primary.content).toStartWith("# Alpha\n\n");
		expect(primary.content).toContain('- Peer: pid 300 ("Alpha")');
		expect(primary.content).toContain("# 300 (running)");
		expect(primary.content).not.toContain("- Root: Main");

		const root = await handler.resolve(new URL("agent://300/sess-beta") as never, settingContext() as never);
		expect(root.content).toStartWith("# Beta\n\n");
		expect(root.content).toContain('- Peer: pid 300/sess-beta ("Beta")');
		expect(root.content).toContain("- Project: /work/beta (beta)");
		expect(root.content).toContain("- Root: sess-beta (idle)");
		expect(root.content).toContain("# 300/sess-beta (idle)");
		expect(root.notes).toContain("Peer metadata");

		const sub = await handler.resolve(new URL("agent://300/BetaWorker") as never, settingContext() as never);
		expect(sub.content).toStartWith("# Beta/BetaWorker\n\n");
		expect(sub.content).toContain("- Subagent: BetaWorker · running");
		expect(sub.content).toContain("beta worker report");

		const value = await handler.resolve(new URL("agent://300/BetaWorker/data") as never, settingContext() as never);
		expect(value.content).toBe("ok");
		expect(value.notes?.some(note => note.startsWith("Peer: Beta (pid 300/sess-beta)"))).toBeTrue();
	});

	it("shows a non-primary root without a session file instead of borrowing the primary transcript", async () => {
		const host = multiRootPeer({ alpha: null, beta: null });
		const handler = new AgentProtocolHandler(() => meshView([host]));

		const root = await handler.resolve(new URL("agent://300/sess-beta") as never, settingContext() as never);
		expect(root.content).toStartWith("# Beta\n\n");
		expect(root.content).toContain("No session file is available for 300/sess-beta yet (status: idle).");
		expect(root.content).not.toContain("this peer");
	});

	it("names the valid roots and subagents when a peer address misses", async () => {
		const host = multiRootPeer({ alpha: null, beta: "/work/beta.jsonl" });
		const handler = new AgentProtocolHandler(() => meshView([host]));
		await expect(handler.resolve(new URL("agent://300/Ghost") as never, settingContext() as never)).rejects.toThrow(
			"Its agents: Main, Worker, sess-beta, BetaWorker",
		);
	});

	it("addresses writes to the named root and labels them with that root's title", async () => {
		const host = multiRootPeer({ alpha: null, beta: "/work/beta.jsonl" });
		const handler = new AgentProtocolHandler(() => meshView([host]));
		const sent = captureBus();
		const context = { session: writeSession() };

		const toRoot = await handler.write(parseInternalUrl("agent://300/sess-beta"), "hello beta", context);
		const toPrimary = await handler.write(parseInternalUrl("agent://300/Main"), "hello alpha", context);
		const toPeer = await handler.write(parseInternalUrl("agent://300"), "hello host", context);

		expect(sent.map(entry => entry.to)).toEqual(["300/sess-beta", "300/Main", "300"]);
		expect(sent.every(entry => entry.localOnly === false)).toBeTrue();
		expect(toRoot.details?.message?.toLabel).toBe("Beta");
		expect(toPrimary.details?.message?.toLabel).toBe("Alpha");
		expect(toPeer.details?.message?.toLabel).toBe("Alpha");
	});
});
