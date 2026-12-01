import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { clearCache as clearFsCache } from "@linxiraos/zeta/capability/fs";
import { type SlashCommand, slashCommandCapability } from "@linxiraos/zeta/capability/slash-command";
import { resetSettingsForTest } from "@linxiraos/zeta/config/settings";
import { loadCapability } from "@linxiraos/zeta/discovery";
import { removeWithRetries } from "@linxiraos/pi-utils";

async function writeFile(filePath: string, content: string): Promise<void> {
	await fs.mkdir(path.dirname(filePath), { recursive: true });
	await fs.writeFile(filePath, content);
}

describe("Claude Code slash command discovery", () => {
	let root = "";
	let project = "";
	let originalForeignSources: string | undefined;

	beforeEach(async () => {
		clearFsCache();
		resetSettingsForTest();
		// `.claude/` is a foreign project source: this fixture is the approval.
		originalForeignSources = process.env.ZETA_FOREIGN_PROJECT_SOURCES;
		process.env.ZETA_FOREIGN_PROJECT_SOURCES = "claude";
		root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-claude-commands-"));
		project = path.join(root, "project");
		await fs.mkdir(path.join(project, ".git"), { recursive: true });
	});

	afterEach(async () => {
		clearFsCache();
		resetSettingsForTest();
		if (originalForeignSources === undefined) delete process.env.ZETA_FOREIGN_PROJECT_SOURCES;
		else process.env.ZETA_FOREIGN_PROJECT_SOURCES = originalForeignSources;
		await removeWithRetries(root);
	});

	test("loads subdirectory commands under both basename and namespace names", async () => {
		await writeFile(path.join(project, ".claude", "commands", "triage.md"), "Triage prompt\n");
		await writeFile(path.join(project, ".claude", "commands", "opsx", "apply.md"), "Apply prompt\n");

		const result = await loadCapability<SlashCommand>(slashCommandCapability.id, {
			cwd: project,
			providers: ["claude"],
		});
		const names = result.items.map(command => command.name);

		expect(result.warnings).toEqual([]);
		expect(names).toContain("triage");
		expect(names).toContain("apply");
		expect(names).toContain("opsx:apply");
	});

	test("keeps root commands ahead of nested basename duplicates", async () => {
		const rootApply = path.join(project, ".claude", "commands", "apply.md");
		const nestedApply = path.join(project, ".claude", "commands", "agent", "apply.md");
		await writeFile(rootApply, "Root apply prompt\n");
		await writeFile(nestedApply, "Nested apply prompt\n");

		const result = await loadCapability<SlashCommand>(slashCommandCapability.id, {
			cwd: project,
			providers: ["claude"],
		});
		const apply = result.items.find(command => command.name === "apply");
		const agentApply = result.items.find(command => command.name === "agent:apply");

		expect(result.warnings).toEqual([]);
		expect(apply?.path).toBe(rootApply);
		expect(apply?.content).toBe("Root apply prompt\n");
		expect(agentApply?.path).toBe(nestedApply);
		expect(agentApply?.content).toBe("Nested apply prompt\n");
	});
});
