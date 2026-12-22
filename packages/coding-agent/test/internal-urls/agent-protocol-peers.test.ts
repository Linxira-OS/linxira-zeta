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
import { compareMeshPeers, type MeshPeer } from "@linxiraos/zeta/irc/mesh-protocol";

const tempDirs: TempDir[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) dir.removeSync();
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
