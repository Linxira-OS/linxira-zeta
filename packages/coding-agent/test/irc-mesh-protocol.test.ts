/**
 * Multi-root mesh protocol helpers: legacy single-root synthesis, primary-root
 * selection, target lookup (Main alias, other roots, subagents), address forms,
 * project matching and best-across-roots peer ordering.
 */
import { describe, expect, it } from "bun:test";
import {
	AGENT_MESH_VERSION,
	compareMeshPeers,
	findMeshTarget,
	meshPeerMatchesProject,
	meshRootAddress,
	meshRoots,
	primaryMeshRoot,
	type MeshPeer,
	type MeshRoot,
	type MeshSubagent,
} from "../src/irc/mesh-protocol";

function makePeer(overrides: Partial<MeshPeer> & Pick<MeshPeer, "pid" | "project">): MeshPeer {
	return {
		sessionFile: null,
		status: "idle",
		agents: [],
		...overrides,
	};
}

const worker: MeshSubagent = {
	id: "Worker",
	status: "running",
	sessionFile: "/work/alpha/Worker.jsonl",
};

const helper: MeshSubagent = {
	id: "Helper",
	status: "idle",
	sessionFile: "/work/beta/Helper.jsonl",
};

describe("mesh protocol v4", () => {
	it("bumps the protocol version", () => {
		expect(AGENT_MESH_VERSION).toBe(4);
	});

	it("synthesizes a legacy Main root for peers without roots", () => {
		const peer = makePeer({
			pid: 7,
			project: "/work/alpha",
			sessionFile: "/work/alpha.jsonl",
			status: "running",
			agents: [worker],
			title: "Alpha",
			sessionId: "sess-alpha",
			lastActivityAt: 1_000,
		});

		expect(meshRoots(peer)).toEqual([
			{
				id: "Main",
				project: "/work/alpha",
				sessionFile: "/work/alpha.jsonl",
				status: "running",
				agents: [worker],
				title: "Alpha",
				sessionId: "sess-alpha",
				lastActivityAt: 1_000,
			},
		]);
		expect(primaryMeshRoot(peer).id).toBe("Main");
		expect(findMeshTarget(peer)).toEqual({ root: meshRoots(peer)[0]! });
		expect(findMeshTarget(peer, "main")?.root.id).toBe("Main");
		expect(findMeshTarget(peer, "Main")?.root.id).toBe("Main");
		expect(findMeshTarget(peer, "MAIN")?.root.id).toBe("Main");
		expect(findMeshTarget(peer, "Worker")).toEqual({ root: meshRoots(peer)[0]!, subagent: worker });
		expect(findMeshTarget(peer, "Missing")).toBeUndefined();
		expect(meshRootAddress(7, meshRoots(peer)[0]!)).toBe("agent://7");
		expect(meshPeerMatchesProject(peer, "/work/alpha")).toBe(true);
		expect(meshPeerMatchesProject(peer, "/work/beta")).toBe(false);
		expect(meshPeerMatchesProject(peer, undefined)).toBe(false);
	});

	it("resolves every root and subagent of a multi-root peer", () => {
		const mainRoot: MeshRoot = {
			id: "Main",
			project: "/work/alpha",
			sessionFile: "/work/alpha.jsonl",
			status: "idle",
			agents: [worker],
			title: "Alpha",
			sessionId: "sess-alpha",
			lastActivityAt: 1_000,
		};
		const secondRoot: MeshRoot = {
			id: "sess-beta",
			project: "/work/beta",
			sessionFile: "/work/beta.jsonl",
			status: "running",
			agents: [helper],
			title: "Beta",
			sessionId: "sess-beta",
			lastActivityAt: 5_000,
		};
		// Deliberately out of order: Main is still the primary root.
		const peer = makePeer({
			pid: 8,
			project: "/work/alpha",
			sessionFile: "/work/alpha.jsonl",
			status: "idle",
			agents: [worker],
			title: "Alpha",
			roots: [secondRoot, mainRoot],
		});

		expect(meshRoots(peer)).toEqual([secondRoot, mainRoot]);
		expect(primaryMeshRoot(peer)).toBe(mainRoot);
		expect(findMeshTarget(peer)).toEqual({ root: mainRoot });
		expect(findMeshTarget(peer, "Main")).toEqual({ root: mainRoot });
		expect(findMeshTarget(peer, "mAiN")).toEqual({ root: mainRoot });
		expect(findMeshTarget(peer, "sess-beta")).toEqual({ root: secondRoot });
		expect(findMeshTarget(peer, "Worker")).toEqual({ root: mainRoot, subagent: worker });
		expect(findMeshTarget(peer, "Helper")).toEqual({ root: secondRoot, subagent: helper });
		expect(findMeshTarget(peer, "Missing")).toBeUndefined();
		expect(meshRootAddress(8, mainRoot)).toBe("agent://8");
		expect(meshRootAddress(8, secondRoot)).toBe("agent://8/sess-beta");
		expect(meshPeerMatchesProject(peer, "/work/alpha")).toBe(true);
		expect(meshPeerMatchesProject(peer, "/work/beta")).toBe(true);
		expect(meshPeerMatchesProject(peer, "/work/gamma")).toBe(false);
	});

	it("falls back to the first root when no Main root exists", () => {
		const onlyRoot: MeshRoot = {
			id: "sess-only",
			project: "/work/only",
			sessionFile: null,
			status: "idle",
			agents: [],
		};
		const peer = makePeer({ pid: 9, project: "/work/only", roots: [onlyRoot] });
		expect(primaryMeshRoot(peer)).toBe(onlyRoot);
		expect(findMeshTarget(peer)).toEqual({ root: onlyRoot });
		expect(findMeshTarget(peer, "main")).toEqual({ root: onlyRoot });
		expect(meshRootAddress(9, onlyRoot)).toBe("agent://9/sess-only");
	});

	it("orders peers by the best activity and status across roots", () => {
		const busySecondary = makePeer({
			pid: 20,
			project: "/work/alpha",
			status: "idle",
			roots: [
				{
					id: "Main",
					project: "/work/alpha",
					sessionFile: null,
					status: "idle",
					agents: [],
					lastActivityAt: 1_000,
				},
				{
					id: "sess-busy",
					project: "/work/alpha",
					sessionFile: null,
					status: "idle",
					agents: [],
					lastActivityAt: 9_000,
				},
			],
		});
		const olderPrimary = makePeer({
			pid: 21,
			project: "/work/alpha",
			status: "running",
			lastActivityAt: 8_000,
		});
		expect([olderPrimary, busySecondary].sort(compareMeshPeers).map(peer => peer.pid)).toEqual([20, 21]);

		const runningSecondary = makePeer({
			pid: 30,
			project: "/work/alpha",
			status: "idle",
			lastActivityAt: 5_000,
			roots: [
				{
					id: "Main",
					project: "/work/alpha",
					sessionFile: null,
					status: "idle",
					agents: [],
					lastActivityAt: 5_000,
				},
				{
					id: "sess-run",
					project: "/work/alpha",
					sessionFile: null,
					status: "running",
					agents: [],
					lastActivityAt: 5_000,
				},
			],
		});
		const allIdle = makePeer({
			pid: 31,
			project: "/work/alpha",
			status: "idle",
			lastActivityAt: 5_000,
		});
		expect([allIdle, runningSecondary].sort(compareMeshPeers).map(peer => peer.pid)).toEqual([30, 31]);
	});
});
