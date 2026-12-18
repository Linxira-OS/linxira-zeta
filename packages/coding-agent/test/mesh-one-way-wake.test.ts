/**
 * Contract: the default workspace is outbound-only on the mesh.
 *
 * 1. Default workspace gears are fixed to outbound open, inbound closed; its
 *    project layer cannot reopen inbound.
 * 2. Other workspaces can receive default-workspace outbound messages, but
 *    cannot deliver to, queue mail for, or send a wake envelope to it.
 * 3. Offline mail or wake delivered to the default workspace is dropped on
 *    drain instead of waking it.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { isDefaultWorkspace } from "../src/default-workspace";
import {
	DEFAULT_WORKSPACE_MESH_GEARS,
	type MeshEnvelope,
	MeshMailbox,
	MeshNode,
	MESH_PROTOCOL_VERSION,
	defaultGearsForRoot,
	evaluateGearCall,
	meshPathsAt,
	readMeshToken,
	readWorkspaceGears,
	sendMeshEnvelope,
} from "../src/mesh";

let tempDir: TempDir;
let previousDefault: string | undefined;
const nodes: MeshNode[] = [];

beforeEach(() => {
	tempDir = TempDir.createSync("@mesh-one-way-");
	previousDefault = process.env.ZETA_DEFAULT_WORKSPACE;
});

afterEach(async () => {
	for (const node of nodes.splice(0)) await node.stop().catch(() => {});
	if (previousDefault === undefined) delete process.env.ZETA_DEFAULT_WORKSPACE;
	else process.env.ZETA_DEFAULT_WORKSPACE = previousDefault;
	tempDir.removeSync();
});

async function makeWorkspace(name: string): Promise<string> {
	const dir = path.join(tempDir.path(), name);
	await fs.mkdir(dir, { recursive: true });
	return dir;
}

function startNode(workspaceRoot: string, meshRoot: string, delivered: MeshEnvelope[]): Promise<MeshNode> {
	return MeshNode.start({
		workspaceRoot,
		meshRoot,
		localAgents: () => [{ id: "Main", role: "main", status: "idle" }],
		deliver: async envelope => {
			delivered.push(envelope);
			return { outcome: "injected" };
		},
	}).then(node => {
		nodes.push(node);
		return node;
	});
}

describe("default workspace mesh boundary", () => {
	it("fixes the default workspace to outbound-open and inbound-closed", async () => {
		const defaultDir = await makeWorkspace("default");
		const repoDir = await makeWorkspace("repo");
		process.env.ZETA_DEFAULT_WORKSPACE = defaultDir;
		expect(isDefaultWorkspace(defaultDir)).toBe(true);

		expect(defaultGearsForRoot(defaultDir)).toEqual(DEFAULT_WORKSPACE_MESH_GEARS);
		expect(defaultGearsForRoot(repoDir)).toEqual({ inbound: "open", outbound: "open" });
		await fs.mkdir(path.join(defaultDir, ".zeta"), { recursive: true });
		await Bun.write(
			path.join(defaultDir, ".zeta", "settings.json"),
			JSON.stringify({ mesh: { inboundGear: "open", outboundGear: "closed" } }),
		);
		expect(await readWorkspaceGears(defaultDir)).toEqual(DEFAULT_WORKSPACE_MESH_GEARS);

		const repo = {
			workspaceId: "repo",
			isDefaultWorkspace: false,
			role: "main" as const,
			address: "repo/Main",
		};
		const coordinator = {
			workspaceId: "default",
			isDefaultWorkspace: true,
			role: "main" as const,
			address: "default/Main",
		};
		expect(
			evaluateGearCall({
				sender: repo,
				target: coordinator,
				senderOutbound: "open",
				targetInbound: "closed",
			}).allowed,
		).toBe(false);
		expect(
			evaluateGearCall({
				sender: coordinator,
				target: repo,
				senderOutbound: "open",
				targetInbound: "open",
			}).allowed,
		).toBe(true);
	});

	it("lets the default workspace call out while refusing inbound messages and wakes", async () => {
		const defaultDir = await makeWorkspace("default");
		const repoDir = await makeWorkspace("repo");
		const meshRoot = path.join(tempDir.path(), "mesh");
		process.env.ZETA_DEFAULT_WORKSPACE = defaultDir;
		const defaultDelivered: MeshEnvelope[] = [];
		const repoDelivered: MeshEnvelope[] = [];
		const defaultNode = await startNode(defaultDir, meshRoot, defaultDelivered);
		const repoNode = await startNode(repoDir, meshRoot, repoDelivered);

		const inbound = await repoNode.send({
			from: "Main",
			to: `${defaultNode.workspaceId}/Main`,
			body: "wake up",
		});
		expect(inbound.outcome).toBe("failed");
		expect(inbound.error).toContain('inbound messaging gear "closed"');
		expect(defaultDelivered).toHaveLength(0);

		const outbound = await defaultNode.send({
			from: "Main",
			to: `${repoNode.workspaceId}/Main`,
			body: "delegate this task",
		});
		expect(outbound.outcome).toBe("injected");
		expect(repoDelivered).toHaveLength(1);
		expect(repoDelivered[0]?.from).toBe(`${defaultNode.workspaceId}/Main`);

		// A raw wake envelope must not bypass the same inbound refusal.
		const token = await readMeshToken(meshPathsAt(meshRoot).tokenFile(defaultNode.workspaceId));
		if (!token) throw new Error("expected a default workspace mesh token");
		const wake: MeshEnvelope = {
			v: MESH_PROTOCOL_VERSION,
			id: "raw-wake-1",
			from: `${repoNode.workspaceId}/Main`,
			to: `${defaultNode.workspaceId}/Main`,
			kind: "wake",
			body: JSON.stringify({ agent: "Main" }),
			sentAt: Date.now(),
		};
		const wakeResult = await sendMeshEnvelope({
			endpoint: defaultNode.endpoint,
			token,
			envelope: wake,
			timeoutMs: 1_000,
		});
		expect(wakeResult.delivered).toBe(true);
		expect(wakeResult.payload?.ok).toBe(false);
		expect(wakeResult.payload?.error).toContain('inbound messaging gear "closed"');
		expect(defaultDelivered).toHaveLength(0);
	});

	it("refuses offline mail and drops queued inbound mail on drain", async () => {
		const defaultDir = await makeWorkspace("default");
		const repoDir = await makeWorkspace("repo");
		const meshRoot = path.join(tempDir.path(), "mesh");
		process.env.ZETA_DEFAULT_WORKSPACE = defaultDir;
		const defaultDelivered: MeshEnvelope[] = [];
		const repoDelivered: MeshEnvelope[] = [];
		const defaultNode = await startNode(defaultDir, meshRoot, defaultDelivered);
		const repoNode = await startNode(repoDir, meshRoot, repoDelivered);
		const defaultId = defaultNode.workspaceId;
		const repoId = repoNode.workspaceId;
		await defaultNode.stop();

		const offline = await repoNode.send({
			from: "Main",
			to: `${defaultId}/Main`,
			body: "offline wake",
		});
		expect(offline.outcome).toBe("failed");
		expect(offline.error).toContain('inbound messaging gear "closed"');
		expect(await new MeshMailbox(meshPathsAt(meshRoot)).pending(defaultId, "Main")).toEqual([]);

		// Mail queued before the boundary existed (or by an older peer) is
		// re-checked on drain and dropped even at startup.
		const preQueued: MeshEnvelope = {
			v: MESH_PROTOCOL_VERSION,
			id: "pre-queued-1",
			from: `${repoId}/Main`,
			to: `${defaultId}/Main`,
			kind: "message",
			body: "legacy queued message",
			sentAt: Date.now(),
		};
		await new MeshMailbox(meshPathsAt(meshRoot)).enqueue(defaultId, "Main", preQueued);
		await startNode(defaultDir, meshRoot, defaultDelivered);
		expect(defaultDelivered).toHaveLength(0);
		expect(await new MeshMailbox(meshPathsAt(meshRoot)).pending(defaultId, "Main")).toEqual([]);
	});
});
