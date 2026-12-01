import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { type MCPServer, mcpCapability } from "@linxiraos/zeta/capability/mcp";
import { loadCapability } from "@linxiraos/zeta/discovery";
import { removeWithRetries } from "@linxiraos/pi-utils";

// The Claude importer previously dropped the per-server `enabled` flag (issue #7652).
// Codex/OpenCode/native already propagate it and are covered elsewhere.
describe("translated MCP importers propagate enabled: false", () => {
	let tempCwd = "";
	let originalForeignSources: string | undefined;

	beforeEach(async () => {
		originalForeignSources = process.env.ZETA_FOREIGN_PROJECT_SOURCES;
		// Foreign project sources are inert until approved (Zeta native-only policy).
		process.env.ZETA_FOREIGN_PROJECT_SOURCES = "claude";
		tempCwd = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-mcp-enabled-cwd-"));
	});

	afterEach(async () => {
		if (originalForeignSources === undefined) delete process.env.ZETA_FOREIGN_PROJECT_SOURCES;
		else process.env.ZETA_FOREIGN_PROJECT_SOURCES = originalForeignSources;
		await removeWithRetries(tempCwd);
	});

	test("claude carries enabled: false", async () => {
		const filePath = path.join(tempCwd, ".claude/.mcp.json");
		await fs.mkdir(path.dirname(filePath), { recursive: true });
		await fs.writeFile(
			filePath,
			JSON.stringify({
				mcpServers: { markitdown: { command: "uvx", args: ["markitdown-mcp"], type: "stdio", enabled: false } },
			}),
		);

		const result = await loadCapability<MCPServer>(mcpCapability.id, { cwd: tempCwd, providers: ["claude"] });
		const server = result.items.find(item => item.name === "markitdown");

		expect(server).toBeDefined();
		expect(server?.enabled).toBe(false);
	});
});
