import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { setAgentDir, __resetDirsFromEnvForTests, removeWithRetries } from "@linxiraos/pi-utils";
import { Settings } from "@linxiraos/zeta/config/settings";
import { createAgentsHubDeps } from "@linxiraos/zeta/modes/agents-hub-deps";
import { USER_AGENT_GROUP_FILE } from "@linxiraos/zeta/task/agent-groups";

describe("agents hub group persistence deps", () => {
	let tempRoot: string;
	let cwd: string;
	let originalAgentDir: string | undefined;

	beforeEach(async () => {
		originalAgentDir = process.env.ZETA_CODING_AGENT_DIR;
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-hub-groups-"));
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

	test("creates, renames, deletes, and reloads persistent project user groups", async () => {
		const deps = createAgentsHubDeps(cwd, Settings.isolated(), {} as never, () => ({}) as never);
		const created = await deps.createGroup!({
			label: "前端小组",
			parentId: "team",
			scope: "project",
		});
		expect(created.id).toBe("user:group-1");
		expect(created.scope).toBe("project");
		const filePath = path.join(cwd, ".zeta", USER_AGENT_GROUP_FILE);
		expect(await fs.readFile(filePath, "utf8")).toContain("前端小组");

		const loaded = await deps.loadGroups!();
		expect(loaded.some(group => group.id === "user:group-1" && group.label === "前端小组")).toBe(true);

		const renamed = await deps.renameGroup!("user:group-1", "页面小组");
		expect(renamed.label).toBe("页面小组");
		expect((await deps.loadGroups!()).some(group => group.label === "页面小组")).toBe(true);

		await deps.deleteGroup!("user:group-1");
		expect((await deps.loadGroups!()).some(group => group.id === "user:group-1")).toBe(false);
	});

	test("persists user-scope groups through the same seam", async () => {
		const deps = createAgentsHubDeps(cwd, Settings.isolated(), {} as never, () => ({}) as never);
		const created = await deps.createGroup!({
			label: "后台小组",
			parentId: "vibe",
			scope: "user",
		});
		expect(created.scope).toBe("user");
		const filePath = path.join(tempRoot, "agent", USER_AGENT_GROUP_FILE);
		expect(await fs.readFile(filePath, "utf8")).toContain("后台小组");
		await deps.renameGroup!(created.id, "服务端小组");
		expect((await deps.loadGroups!()).some(group => group.label === "服务端小组" && group.scope === "user")).toBe(
			true,
		);
		await deps.deleteGroup!(created.id);
	});

	test("does not recycle a deleted group id still referenced by a preset", async () => {
		const deps = createAgentsHubDeps(cwd, Settings.isolated(), {} as never, () => ({}) as never);
		const first = await deps.createGroup!({ label: "第一组", parentId: "ordinary", scope: "project" });
		expect(first.id).toBe("user:group-1");
		const agentsDir = path.join(cwd, ".zeta", "agents");
		await fs.mkdir(agentsDir, { recursive: true });
		await fs.writeFile(
			path.join(agentsDir, "orphan.md"),
			"---\nname: orphan\ndescription: Preset still referencing the deleted group\n" +
				'groups: ["user:group-1"]\n---\n\nObjective: inspect the assigned files.\n',
		);
		await deps.deleteGroup!(first.id);
		const second = await deps.createGroup!({ label: "第二组", parentId: "ordinary", scope: "project" });
		expect(second.id).toBe("user:group-2");
	});
});
