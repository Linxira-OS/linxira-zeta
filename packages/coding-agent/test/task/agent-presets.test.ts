import { describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Effort } from "@linxiraos/pi-ai";
import { parseFrontmatter, TempDir } from "@linxiraos/pi-utils";
import { renderAgentDefinitionMarkdown, updateAgentGroupsInFile } from "@linxiraos/zeta/task/agent-presets";
import { parseAgent } from "@linxiraos/zeta/task/agents";
import type { AgentDefinition } from "@linxiraos/zeta/task/types";

describe("agent definition frontmatter round-trip", () => {
	test("renderAgentDefinitionMarkdown preserves every AgentDefinition field", () => {
		const agent: AgentDefinition = {
			name: "full-preset",
			displayName: "完整预设",
			description: "Preset exercising every frontmatter field.",
			systemPrompt: "Objective: preserve every definition field.",
			tools: ["read", "write"],
			spawns: ["scout"],
			groups: ["ordinary:default"],
			model: ["@slow"],
			output: { properties: { verdict: { type: "string" } } },
			thinkingLevel: Effort.High,
			blocking: true,
			structured: true,
			ownsTodo: true,
			autoloadSkills: ["team-review-rubric"],
			readSummarize: false,
			prewalk: "@smol",
			advisor: "openai/gpt-5",
			requiredHostGrants: ["external.send"],
			source: "bundled",
		};

		const markdown = renderAgentDefinitionMarkdown(agent, ["team:enhanced", "vibe:enhanced"]);
		expect(markdown).toContain("display-name:");
		expect(markdown).toContain("read-summarize: false");
		expect(markdown).toContain("blocking: true");
		expect(markdown).toContain("structured: true");
		expect(markdown).toContain("prewalk:");
		expect(markdown).toContain("advisor:");
		expect(markdown).toContain("autoloadSkills:");
		expect(markdown).toContain("requires-host-grants:");
		expect(markdown).toContain("output:");

		const parsed = parseAgent("override.md", markdown, "project");
		expect(parsed).toMatchObject({
			name: "full-preset",
			displayName: "完整预设",
			description: "Preset exercising every frontmatter field.",
			systemPrompt: "Objective: preserve every definition field.",
			tools: ["read", "write"],
			spawns: ["scout"],
			groups: ["team:enhanced", "vibe:enhanced"],
			model: ["@slow"],
			output: { properties: { verdict: { type: "string" } } },
			thinkingLevel: Effort.High,
			blocking: true,
			structured: true,
			ownsTodo: true,
			autoloadSkills: ["team-review-rubric"],
			readSummarize: false,
			prewalk: "@smol",
			advisor: "openai/gpt-5",
			requiredHostGrants: ["external.send"],
		});
	});

	test("preserves explicit false booleans and empty tools allowlists", () => {
		const agent: AgentDefinition = {
			name: "false-preset",
			description: "Explicit false flags.",
			systemPrompt: "Objective: keep false values.",
			tools: [],
			blocking: false,
			structured: false,
			readSummarize: true,
			prewalk: false,
			advisor: false,
			ownsTodo: false,
			source: "bundled",
		};
		const markdown = renderAgentDefinitionMarkdown(agent, ["ordinary:default"]);
		const parsed = parseAgent("override.md", markdown, "project");
		expect(parsed.tools).toEqual([]);
		expect(parsed.blocking).toBe(false);
		expect(parsed.structured).toBe(false);
		expect(parsed.readSummarize).toBe(true);
		expect(parsed.prewalk).toBe(false);
		expect(parsed.advisor).toBe(false);
		expect(parsed.ownsTodo).toBe(false);
	});
});

describe("updateAgentGroupsInFile raw preservation", () => {
	test("patches groups in place without normalizing kebab/unknown keys or comments", async () => {
		using tmp = TempDir.createSync("@omp-agent-presets-raw-");
		const file = path.join(tmp.path(), "custom.md");
		const original = [
			"---",
			"# keep this comment",
			"name: custom",
			"display-name: 自定义",
			"x-custom: keep-me",
			"thinking-level: medium",
			"groups:",
			"  - ordinary:default",
			"  - vibe:enhanced",
			"tools: [read, write]",
			"---",
			"",
			"# Task contract",
			"",
			"Objective: keep me.",
			"",
		].join("\n");
		await fs.writeFile(file, original);

		await updateAgentGroupsInFile(file, ["team:enhanced", "vibe:enhanced"]);
		const written = await fs.readFile(file, "utf8");

		expect(written).toContain("# keep this comment");
		expect(written).toContain("display-name: 自定义");
		expect(written).not.toContain("displayName:");
		expect(written).toContain("x-custom: keep-me");
		expect(written).toContain("thinking-level: medium");
		expect(written).toContain("tools: [read, write]");
		expect(written).toContain("Objective: keep me.");
		const { frontmatter } = parseFrontmatter(written, { location: file, level: "fatal" });
		expect(frontmatter.groups).toEqual(["team:enhanced", "vibe:enhanced"]);
	});

	test("preserves trailing comments and other keys when groups was inline", async () => {
		using tmp = TempDir.createSync("@omp-agent-presets-inline-");
		const file = path.join(tmp.path(), "inline.md");
		await fs.writeFile(
			file,
			[
				"---",
				"name: inline",
				"x-custom: true # inline comment",
				"groups: [ordinary:default] # group comment",
				"display-name: 中文",
				"---",
				"Objective: body.",
				"",
			].join("\n"),
		);

		await updateAgentGroupsInFile(file, ["team:enhanced"]);
		const written = await fs.readFile(file, "utf8");

		expect(written).toContain("x-custom: true # inline comment");
		expect(written).toContain("display-name: 中文");
		expect(written).toContain("groups: [team:enhanced] # group comment");
	});

	test("still rejects malformed frontmatter without writing the file", async () => {
		using tmp = TempDir.createSync("@omp-agent-presets-malformed-");
		const file = path.join(tmp.path(), "broken.md");
		const original = "---\nname: [unclosed\ngroups: [ordinary:default]\n---\n\nbody\n";
		await fs.writeFile(file, original);

		await expect(updateAgentGroupsInFile(file, ["team:enhanced"])).rejects.toThrow(
			/Failed to parse YAML frontmatter/,
		);
		expect(await fs.readFile(file, "utf8")).toBe(original);
	});

	test("errors on an unclosed frontmatter block", async () => {
		using tmp = TempDir.createSync("@omp-agent-presets-unclosed-");
		const file = path.join(tmp.path(), "unclosed.md");
		await fs.writeFile(file, "---\nname: unclosed\ngroups: [ordinary:default]\n");
		await expect(updateAgentGroupsInFile(file, ["team:enhanced"])).rejects.toThrow(/Malformed frontmatter/);
	});
});
