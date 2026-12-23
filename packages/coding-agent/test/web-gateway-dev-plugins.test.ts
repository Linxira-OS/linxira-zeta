/**
 * ADR-0158: the dev-plugin lifecycle is an explicit capability for interactive
 * TUI/ACP sessions, not something dialogs-only gateway hasUI implies. A
 * web-chat gateway session must refuse plugin_manager dev actions.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { resetMemoryForTests } from "@linxiraos/pi-mnemopi";
import { WebConfig } from "@linxiraos/zeta/config/web-config";
import { AgentStorage } from "@linxiraos/zeta/session/agent-storage";
import { closeSessionIndex } from "@linxiraos/zeta/session/session-index";
import { AgentSessionWrapper, sessions, startRpcSession } from "../src/server/web-gateway/agents";

let tempDir: TempDir;
let cwd: string;
let previousAgentDir: string | undefined;
let previousApiKey: string | undefined;
const cleanups: Array<() => Promise<void> | void> = [];

function disposeOf(fn: () => Promise<void> | void): void {
	cleanups.push(fn);
}

beforeEach(() => {
	tempDir = TempDir.createSync("@zeta-web-dev-plugins-");
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	previousApiKey = process.env.ANTHROPIC_API_KEY;
	setAgentDir(tempDir.join("agent"));
	process.env.ANTHROPIC_API_KEY = "test-key";
	cwd = tempDir.join("repo");
	fs.mkdirSync(cwd, { recursive: true });
	WebConfig.resetShared();
});

afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
	for (const [key, wrapper] of Array.from(sessions.entries())) {
		sessions.delete(key);
		if (wrapper?.isAlive()) await wrapper.destroy().catch(() => undefined);
	}
	WebConfig.resetShared();
	closeSessionIndex();
	AgentStorage.close();
	resetMemoryForTests();
	if (previousApiKey === undefined) delete process.env.ANTHROPIC_API_KEY;
	else process.env.ANTHROPIC_API_KEY = previousApiKey;
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	try {
		tempDir.removeSync();
	} catch {
		// Background handles can outlive dispose briefly on Windows.
	}
});

async function startSession(options: { enableDevPlugins?: boolean } = {}): Promise<AgentSessionWrapper> {
	const started = await startRpcSession(
		`web-dev-plugins-${process.pid}-${Bun.nanoseconds()}`,
		"",
		cwd,
		undefined,
		undefined,
		"web",
		undefined,
		undefined,
		undefined,
		options,
	);
	disposeOf(async () => {
		for (const [key, wrapper] of Array.from(sessions.entries())) {
			if (wrapper === started.session) sessions.delete(key);
		}
		await started.session.destroy().catch(() => undefined);
	});
	return started.session;
}

describe("gateway dev-plugin capability", () => {
	test("web-chat session refuses plugin_manager dev actions despite hasUI dialogs", async () => {
		const wrapper = await startSession();
		const session = wrapper.getSession();
		expect(session.getActiveToolNames()).toContain("plugin_manager");
		const tool = session.getToolByName("plugin_manager");
		expect(tool).toBeDefined();
		const pluginManager = tool as unknown as {
			execute: (
				id: string,
				params: unknown,
				signal?: unknown,
				onUpdate?: unknown,
				ctx?: unknown,
			) => Promise<unknown>;
		};
		await expect(pluginManager.execute("call-1", { action: "scaffold", target: "web-chat-plugin" })).rejects.toThrow(
			/interactive main session|unavailable/i,
		);
	});

	test("an explicit enableDevPlugins session gets the dev lifecycle", async () => {
		const wrapper = await startSession({ enableDevPlugins: true });
		const session = wrapper.getSession();
		const tool = session.getToolByName("plugin_manager");
		expect(tool).toBeDefined();
		const pluginManager = tool as unknown as {
			execute: (
				id: string,
				params: unknown,
				signal?: unknown,
				onUpdate?: unknown,
				ctx?: unknown,
			) => Promise<unknown>;
		};
		const result = (await pluginManager.execute("call-1", {
			action: "scaffold",
			target: "acp-session-plugin",
		})) as { details?: { devPlugin?: { root?: string } } };
		const root = result.details?.devPlugin?.root;
		expect(root).toBeTruthy();
		expect(fs.existsSync(path.join(root!, "package.json"))).toBe(true);
	});
});
