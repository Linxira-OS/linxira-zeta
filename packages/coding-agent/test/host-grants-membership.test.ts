import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { removeWithRetries, setAgentDir, __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { Settings } from "@linxiraos/zeta/config/settings";
import {
	assertReleaseCommandAllowed,
	channelSendAllowed,
	HOST_GRANT_EXTERNAL_SEND,
	HOST_GRANT_RELEASE_PUSH,
	requiredReleaseGrants,
} from "@linxiraos/zeta/host-grants";
import { createAgentsHubDeps } from "@linxiraos/zeta/modes/agents-hub-deps";
import { updateAgentGroupsInFile, validateAgentGroupMembership } from "@linxiraos/zeta/task/agent-presets";
import { ChannelSendTool } from "@linxiraos/zeta/tools/channel-send";

describe("host grants", () => {
	test("external send requires an explicit Host grant and never trusts prompt text", () => {
		expect(
			channelSendAllowed({ agentName: "external-liaison", requiredHostGrants: [HOST_GRANT_EXTERNAL_SEND] }),
		).toBe(false);
		expect(
			channelSendAllowed({
				agentName: "external-liaison",
				hostGrants: [HOST_GRANT_EXTERNAL_SEND],
				requiredHostGrants: [HOST_GRANT_EXTERNAL_SEND],
			}),
		).toBe(true);
		// A normal session without required external grants keeps the existing behavior.
		expect(channelSendAllowed({})).toBe(true);
	});

	test("channel_send rejects an external-liaison session without the grant", async () => {
		let called = false;
		const tool = new ChannelSendTool({
			cwd: process.cwd(),
			hasUI: false,
			getSessionFile: () => null,
			getSessionSpawns: () => "*",
			settings: Settings.isolated(),
			agentName: "external-liaison",
			requiredHostGrants: [HOST_GRANT_EXTERNAL_SEND],
			channelSend: async () => {
				called = true;
			},
		});
		const result = await tool.execute("call-1", { text: "hello" });
		expect(result.isError).toBe(true);
		expect(called).toBe(false);
	});

	test("release-manager remote commands are denied by default and allowed by explicit grant", () => {
		expect(requiredReleaseGrants("bun run test")).toEqual([]);
		expect(requiredReleaseGrants("git push origin main")).toEqual([HOST_GRANT_RELEASE_PUSH]);
		const context = {
			agentName: "release-manager",
			requiredHostGrants: [HOST_GRANT_RELEASE_PUSH, "release.tag", "release.publish"],
		};
		expect(() => assertReleaseCommandAllowed(context, "git push origin main")).toThrow("missing explicit Host grant");
		expect(() => assertReleaseCommandAllowed(context, "git tag v1.2.3")).toThrow("missing explicit Host grant");
		expect(() => assertReleaseCommandAllowed(context, "bun publish")).toThrow("missing explicit Host grant");
		expect(() =>
			assertReleaseCommandAllowed({ ...context, hostGrants: [HOST_GRANT_RELEASE_PUSH] }, "git push origin main"),
		).not.toThrow();
		expect(() => assertReleaseCommandAllowed({ agentName: "release-manager" }, "git push origin main")).not.toThrow();
	});
});

describe("direct group membership editing", () => {
	let tempRoot: string;
	let cwd: string;
	const originalAgentDir = process.env.ZETA_CODING_AGENT_DIR;

	beforeEach(async () => {
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-membership-"));
		cwd = path.join(tempRoot, "project");
		await fs.mkdir(cwd, { recursive: true });
		setAgentDir(path.join(tempRoot, "agent"));
	});

	afterEach(async () => {
		if (originalAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
		else process.env.ZETA_CODING_AGENT_DIR = originalAgentDir;
		__resetDirsFromEnvForTests();
		await removeWithRetries(tempRoot);
	});

	test("updates groups in an existing preset without dropping its prompt body", async () => {
		const file = path.join(tempRoot, "custom.md");
		await fs.writeFile(
			file,
			"---\nname: custom\ndescription: Custom task\ngroups: ordinary:default\ntools: read\n---\n\n# Task contract\n\nObjective: keep me.\n",
		);
		await updateAgentGroupsInFile(file, ["vibe:enhanced", "team:enhanced"]);
		const written = await fs.readFile(file, "utf8");
		expect(written).toContain("vibe:enhanced");
		expect(written).toContain("team:enhanced");
		expect(written).toContain("Objective: keep me.");
		expect(() => validateAgentGroupMembership(["nope"])).toThrow("Unknown group id");
		expect(() => validateAgentGroupMembership([])).toThrow("at least one group");
	});

	test("writes a project override when editing a bundled preset's groups", async () => {
		const roots = () => ({ explicit: [], mode: "merge" as const, configured: [], configuredLevel: "user" as const });
		const deps = createAgentsHubDeps(cwd, Settings.isolated(), {} as never, roots);
		await deps.setAgentGroups!("release-manager", ["team:enhanced"]);
		const override = path.join(cwd, ".zeta", "agents", "release-manager.md");
		const text = await fs.readFile(override, "utf8");
		expect(text).toContain("name: release-manager");
		expect(text).toContain("team:enhanced");
		expect(text).toContain("release.push");
		expect(text).toContain("Task contract");
	});
});
