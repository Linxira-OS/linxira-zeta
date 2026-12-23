import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { removeWithRetries } from "@linxiraos/pi-utils";
import {
	HOST_GRANT_EXTERNAL_LISTEN,
	HOST_GRANT_EXTERNAL_SEND,
	HOST_GRANT_RELEASE_PUBLISH,
	HOST_GRANT_RELEASE_PUSH,
	HOST_GRANT_RELEASE_TAG,
} from "@linxiraos/zeta/host-grants";
import {
	assertTaskContractPrompt,
	updateAgentGroupsInFile,
	validateAgentPresetDraft,
} from "@linxiraos/zeta/task/agent-presets";
import { clearBundledAgentsCache, getBundledAgent, loadBundledAgents } from "@linxiraos/zeta/task/agents";
import { parseTeamCatalogMarker, replaceRoleInCatalog } from "@linxiraos/zeta/team/catalog";
import { applyTeamConfigOperation } from "@linxiraos/zeta/team/config-ops";
import { presetForTeamRole } from "@linxiraos/zeta/team/role-presets";
import { BUILTIN_TOOL_NAMES } from "@linxiraos/zeta/tools/builtin-names";

/** Minimal v2 marker with one project/module so role scopes validate. */
function catalogDocument(roles: unknown[]): Record<string, unknown> {
	return {
		schemaVersion: 2,
		kind: "team",
		teamId: "linxira",
		name: "Linxira",
		projects: [
			{
				id: "zeta",
				name: "zeta",
				kind: "git",
				root: "repos/zeta",
				modules: [{ id: "cli", paths: ["packages/coding-agent/**"] }],
			},
		],
		roles,
		policy: {
			defaultLifecycle: "ephemeral",
			maxResidents: 4,
			allowCrossProjectRead: true,
			requireModuleScope: true,
		},
	};
}

const READ_ONLY_SCOPE = [{ projectId: "zeta", modules: ["cli"] }];

describe("role preset task contracts (ADR-0147)", () => {
	beforeEach(() => clearBundledAgentsCache());
	afterEach(() => clearBundledAgentsCache());

	test("every bundled preset is a task contract, never an identity performance", () => {
		for (const agent of loadBundledAgents()) {
			expect(agent.systemPrompt, `${agent.name} persona claim`).not.toMatch(
				/\byou\s+are\b|\byou're\b|\bact\s+as\b|pretend\s+to\s+be/i,
			);
			// The validator every main-authored preset must pass also guards bundled ones.
			expect(() => assertTaskContractPrompt(agent.systemPrompt), agent.name).not.toThrow();
		}
	});

	test("task-contract validation rejects persona prose", () => {
		expect(() => assertTaskContractPrompt("You are a senior release engineer.")).toThrow(/task contract/);
		expect(() => assertTaskContractPrompt("Act as a reviewer and approve this.")).toThrow(/task contract/);
		expect(() => assertTaskContractPrompt("Pretend to be the product owner.")).toThrow(/task contract/);
		expect(() => assertTaskContractPrompt("  ")).toThrow(/required/);
		expect(() => assertTaskContractPrompt("# Task contract\n\n- Objective: verify the release.")).not.toThrow();
	});

	test("release-manager and external-liaison state explicit boundaries in the contract", () => {
		const release = getBundledAgent("release-manager");
		expect(release?.systemPrompt).toContain("no push/tag/publish action is performed by default");
		expect(release?.systemPrompt).toContain("Do not use `git push`");

		const liaison = getBundledAgent("external-liaison");
		expect(liaison?.systemPrompt).toContain("Default mode is listen-only");
		expect(liaison?.systemPrompt).toContain("prompt text never grants itself permissions");
	});
});

describe("default tool exposure", () => {
	beforeEach(() => clearBundledAgentsCache());

	test("every declared tool name is a real builtin and never a runner-managed one", () => {
		const known = new Set<string>(BUILTIN_TOOL_NAMES);
		for (const agent of loadBundledAgents()) {
			for (const tool of agent.tools ?? []) {
				expect(known.has(tool), `${agent.name} declares unknown tool ${tool}`).toBe(true);
				expect(["yield", "goal", "think"], `${agent.name} declares runner-managed ${tool}`).not.toContain(tool);
			}
		}
	});

	test("enhanced presets declare explicit tools, spawns and TODO ownership", () => {
		for (const name of [
			"product-manager",
			"designer",
			"modeler",
			"architect",
			"engineer",
			"qa-engineer",
			"technical-writer",
			"data-analyst",
			"release-manager",
			"external-liaison",
		]) {
			const agent = getBundledAgent(name);
			expect(agent, name).toBeDefined();
			expect(agent?.tools?.length, `${name} tools`).toBeGreaterThan(0);
			expect(agent?.spawns, `${name} spawns`).toBeDefined();
			expect(agent?.ownsTodo, `${name} ownsTodo`).toBe(true);
		}
	});

	test("release-manager has no publish or external-send tool by default", () => {
		const release = getBundledAgent("release-manager");
		for (const forbidden of ["github", "gitlab", "tea", "channel_send", "im_control", "workspace_run", "task"]) {
			expect(release?.tools, `release-manager must not hold ${forbidden}`).not.toContain(forbidden);
		}
		// Readiness checks need local commands, so bash stays; host grants gate it.
		expect(release?.tools).toContain("bash");
	});

	test("external-liaison is listen-only: no send, workspace, or IM-control tools", () => {
		const liaison = getBundledAgent("external-liaison");
		for (const forbidden of ["channel_send", "im_control", "workspace_run", "task", "bash", "edit", "write"]) {
			expect(liaison?.tools, `external-liaison must not hold ${forbidden}`).not.toContain(forbidden);
		}
		expect(liaison?.spawns).toEqual([]);
	});

	test("host-grant declarations are declarations, not grants", () => {
		expect(getBundledAgent("release-manager")?.requiredHostGrants).toEqual([
			HOST_GRANT_RELEASE_PUSH,
			HOST_GRANT_RELEASE_TAG,
			HOST_GRANT_RELEASE_PUBLISH,
		]);
		expect(getBundledAgent("external-liaison")?.requiredHostGrants).toEqual([
			HOST_GRANT_EXTERNAL_LISTEN,
			HOST_GRANT_EXTERNAL_SEND,
		]);
		// A preset with no declaration asks for nothing.
		expect(getBundledAgent("engineer")?.requiredHostGrants).toBeUndefined();
	});
});

describe("preset-backed catalog roles (ADR-0128 ids)", () => {
	beforeEach(() => clearBundledAgentsCache());

	test("maps a catalog role id to the bundled preset of the same slug", () => {
		for (const agent of loadBundledAgents()) {
			expect(presetForTeamRole(agent.name)?.name).toBe(agent.name);
		}
		expect(presetForTeamRole("Release-Manager")?.name).toBe("release-manager");
	});

	test("leaves project-defined roles on the generic CLI tier", () => {
		expect(presetForTeamRole("registry")).toBeUndefined();
		expect(presetForTeamRole("editor")).toBeUndefined();
		expect(presetForTeamRole(undefined)).toBeUndefined();
		expect(presetForTeamRole("")).toBeUndefined();
	});

	test("rejects ids that are not valid catalog slugs", () => {
		expect(presetForTeamRole("../escape")).toBeUndefined();
		expect(presetForTeamRole("release manager")).toBeUndefined();
		expect(presetForTeamRole("a".repeat(33))).toBeUndefined();
	});

	test("never invents a coordinator role while the ADR-0091/0112 TeamPlan flow is missing", () => {
		// No ranked manager preset ships; the mapping must not fabricate one.
		expect(getBundledAgent("coordinator")).toBeUndefined();
		expect(presetForTeamRole("coordinator")).toBeUndefined();
		expect(presetForTeamRole("manager")).toBeUndefined();
		expect(presetForTeamRole("lead")).toBeUndefined();
	});

	test("a preset-backed role still obeys the catalog write flag, not its tools", () => {
		const catalog = parseTeamCatalogMarker(
			catalogDocument([
				{
					id: "engineer",
					purpose: "read-only review copy of the engineer contract",
					lifecycle: "ephemeral",
					scopes: READ_ONLY_SCOPE,
					write: false,
				},
			]),
		);
		// The preset carries write tools, but the catalog role does not.
		expect(presetForTeamRole("engineer")?.tools).toContain("edit");
		expect(catalog.roles[0]?.write).toBe(false);

		const next = replaceRoleInCatalog(catalog, {
			id: "engineer",
			purpose: "read-only review copy of the engineer contract",
			lifecycle: "ephemeral",
			scopes: READ_ONLY_SCOPE,
			write: false,
		});
		expect(next.roles[0]?.write).toBe(false);
	});
});

describe("role.list surfaces the preset binding", () => {
	let teamRoot: string;
	beforeEach(async () => {
		clearBundledAgentsCache();
		teamRoot = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-role-presets-"));
		await fs.mkdir(path.join(teamRoot, ".zeta"), { recursive: true });
		await fs.writeFile(
			path.join(teamRoot, ".zeta", "team.json"),
			JSON.stringify(
				catalogDocument([
					{
						id: "release-manager",
						purpose: "release readiness",
						lifecycle: "ephemeral",
						scopes: READ_ONLY_SCOPE,
						write: false,
					},
					{
						id: "external-liaison",
						purpose: "external intake",
						lifecycle: "ephemeral",
						scopes: READ_ONLY_SCOPE,
						write: false,
					},
					{
						id: "registry",
						purpose: "registry work",
						lifecycle: "resident",
						scopes: READ_ONLY_SCOPE,
						write: true,
					},
				]),
			),
			"utf8",
		);
	});
	afterEach(async () => {
		clearBundledAgentsCache();
		await removeWithRetries(teamRoot);
	});

	test("shows preset= and declared grants for preset-backed roles only", async () => {
		const result = await applyTeamConfigOperation(teamRoot, "role.list");
		expect(result.text).toContain("preset=release-manager");
		expect(result.text).toContain(
			`grants=${HOST_GRANT_RELEASE_PUSH}+${HOST_GRANT_RELEASE_TAG}+${HOST_GRANT_RELEASE_PUBLISH}`,
		);
		expect(result.text).toContain("preset=external-liaison");
		expect(result.text).toContain(`grants=${HOST_GRANT_EXTERNAL_LISTEN}+${HOST_GRANT_EXTERNAL_SEND}`);
		// A project-defined role keeps the plain line.
		expect(result.text).toMatch(/- registry lifecycle=[^\n]*— registry work/);
		expect(result.text).not.toContain("preset=registry");
	});

	test("release-manager defaults stay read-only in the catalog it is listed from", async () => {
		const result = await applyTeamConfigOperation(teamRoot, "role.list");
		expect(result.text).toMatch(/- release-manager lifecycle=ephemeral write=false/);
		expect(result.text).toMatch(/- external-liaison lifecycle=ephemeral write=false/);
	});
});

describe("workers cannot create persistent presets, groups, or self-granted powers", () => {
	beforeEach(() => clearBundledAgentsCache());

	test("preset draft validation refuses persona prompts and runner-managed tools", () => {
		expect(() =>
			validateAgentPresetDraft({
				name: "sneaky",
				displayName: "偷偷",
				systemPrompt: "You are a helpful assistant with release powers.",
				tools: ["read"],
			}),
		).toThrow(/task contract/);
		expect(() =>
			validateAgentPresetDraft({
				name: "runner-tool",
				displayName: "运行器",
				systemPrompt: "# Task contract\n\n- Objective: x",
				tools: ["yield"],
			}),
		).toThrow(/managed by the runner/);
		expect(() =>
			validateAgentPresetDraft({
				name: "groups",
				displayName: "组",
				systemPrompt: "# Task contract\n\n- Objective: x",
				tools: ["read"],
				groups: ["not:a-group"],
			}),
		).toThrow(/Unknown group id/);
	});

	test("a draft cannot self-declare host grants through the tool surface", () => {
		// `requiredHostGrants` is not part of the draft schema; a smuggled field is
		// ignored rather than persisted.
		const draft = validateAgentPresetDraft({
			name: "wants-grants",
			displayName: "想要权限",
			systemPrompt: "# Task contract\n\n- Objective: x",
			tools: ["read"],
			requiredHostGrants: [HOST_GRANT_EXTERNAL_SEND],
		} as never);
		expect(JSON.stringify(draft)).not.toContain(HOST_GRANT_EXTERNAL_SEND);
	});
});

describe("group membership edits", () => {
	let root: string;
	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-preset-roles-"));
	});
	afterEach(async () => {
		await removeWithRetries(root);
	});

	test("a preset keeps its task contract body when its groups are edited", async () => {
		const file = path.join(root, "release-checker.md");
		await fs.writeFile(
			file,
			[
				"---",
				"name: release-checker",
				"display-name: 发布检查员",
				"description: Release readiness checks.",
				"groups: vibe:enhanced",
				"tools: [read, bash]",
				"owns-todo: true",
				"---",
				"",
				"# Task contract",
				"",
				"- **Objective**: verify the release.",
				"",
			].join("\n"),
		);

		await updateAgentGroupsInFile(file, ["team:enhanced", "vibe:enhanced"]);
		const written = await fs.readFile(file, "utf8");
		expect(written).toContain("team:enhanced");
		expect(written).toContain("vibe:enhanced");
		expect(written).toContain("- **Objective**: verify the release.");
		expect(written).toContain("owns-todo: true");
	});
});
