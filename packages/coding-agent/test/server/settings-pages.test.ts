/**
 * Pages web Settings panel operations (ADR-0183):
 *
 * - `settings.panel.get` normalizes the gateway `GET /api/settings` payload,
 *   localizes language, and always masks/redacts credential rows;
 * - `settings.panel.set` validates unknown/credential paths and value types
 *   before persisting through the existing `PUT /api/settings` writer, returns
 *   the refreshed panel, and publishes the existing settings invalidation.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir } from "@linxiraos/pi-utils";
import { lookup } from "@linxiraos/zeta/config/registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { WebConfig } from "@linxiraos/zeta/config/web-config";
import { AgentStorage } from "@linxiraos/zeta/session/agent-storage";
import type { PagesHostContext } from "../../src/server/pages-host";
import type { CommandInput, QueryInput } from "../../src/server/pages-host/contract/index.js";
import type { PagesSelection } from "../../src/server/pages-host/selection";
import { settingsOps } from "../../src/server/pages-host/ops/settings";
import { workspaceIdFor } from "../../src/server/pages-host/ops/workspace-id";
import { subscribeStateInvalidation, type StateInvalidationEvent } from "../../src/server/state-invalidation";
import { resetSharedAuthStateForTests } from "../../src/server/web-gateway/auth";

const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_DEFAULT_WORKSPACE",
	"ZETA_TRASH_DIR",
	"ZETA_PROFILE",
	"PI_PROFILE",
	"XDG_DATA_HOME",
	"XDG_STATE_HOME",
	"XDG_CACHE_HOME",
	"XDG_CONFIG_HOME",
] as const;

const previousEnv: Record<string, string | undefined> = {};
let tempRoot = "";
let agentDir = "";
let workspace = "";

beforeAll(() => {
	for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-settings-pages-"));
	const home = path.join(tempRoot, "home");
	agentDir = path.join(home, ".zeta", "agent");
	workspace = path.join(tempRoot, "workspace");
	fs.mkdirSync(agentDir, { recursive: true });
	fs.mkdirSync(workspace, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	process.env.ZETA_DEFAULT_WORKSPACE = workspace;
	process.env.ZETA_TRASH_DIR = path.join(tempRoot, "trash");
	delete process.env.ZETA_PROFILE;
	delete process.env.PI_PROFILE;
	delete process.env.XDG_DATA_HOME;
	delete process.env.XDG_STATE_HOME;
	delete process.env.XDG_CACHE_HOME;
	delete process.env.XDG_CONFIG_HOME;
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();
});

beforeEach(() => {
	fs.rmSync(path.join(agentDir, "config.yml"), { force: true });
	fs.rmSync(path.join(workspace, ".zeta"), { recursive: true, force: true });
	resetSettingsForTest();
	resetSharedAuthStateForTests();
	WebConfig.resetShared();
});

afterEach(() => {
	resetSettingsForTest();
	resetSharedAuthStateForTests();
	WebConfig.resetShared();
	__resetDirsFromEnvForTests();
});

afterAll(() => {
	for (const key of ENV_KEYS) {
		const value = previousEnv[key];
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	__resetDirsFromEnvForTests();
	resetSettingsForTest();
	resetSharedAuthStateForTests();
	WebConfig.resetShared();
	try {
		AgentStorage.close();
	} catch {
		// Best-effort handle close before removing the temp tree on Windows.
	}
	try {
		if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// Background handle may outlive the suite briefly on Windows.
	}
});

function selectionForWorkspace(): PagesSelection {
	return { workspaceId: workspaceIdFor(workspace), closed: false };
}

async function getPanel(input: QueryInput<"settings.panel.get">, selection: PagesSelection = selectionForWorkspace()) {
	const handler = settingsOps.queries?.["settings.panel.get"];
	if (!handler) throw new Error("settings.panel.get is not registered");
	// Handler context uses only `selection`; production supplies the capabilities manifest.
	const context = { selection } as unknown as PagesHostContext;
	return await handler(input, context);
}

async function setPanel(
	input: CommandInput<"settings.panel.set">,
	selection: PagesSelection = selectionForWorkspace(),
) {
	const handler = settingsOps.commands?.["settings.panel.set"];
	if (!handler) throw new Error("settings.panel.set is not registered");
	// Handler context uses only `selection`; production supplies the capabilities manifest.
	const context = { selection } as unknown as PagesHostContext;
	const result = await handler(input, context);
	if (result === undefined) throw new Error("settings.panel.set returned no result");
	return result;
}

async function errorFrom(promise: Promise<unknown>): Promise<Error> {
	let caught: unknown;
	try {
		await promise;
	} catch (error) {
		caught = error;
	}
	if (!(caught instanceof Error)) throw new Error("expected an error");
	return caught;
}

function expectInvalid(error: Error): void {
	if (!("code" in error)) throw new Error("expected a Pages operation error");
	expect(error.code).toBe("INVALID_ARGUMENT");
}

describe("pages settings panel", () => {
	test("settings.panel.get normalizes the gateway panel, localizes and masks credentials", async () => {
		const secret = "credential-value-not-for-output";
		fs.writeFileSync(path.join(agentDir, "config.yml"), `hindsight:\n  apiToken: ${secret}\n`, "utf8");
		fs.mkdirSync(path.join(workspace, ".zeta"), { recursive: true });
		fs.writeFileSync(path.join(workspace, ".zeta", "config.yml"), "tools:\n  approvalMode: write\n", "utf8");

		const panel = await getPanel({ lang: "en" });
		expect(panel.lang).toBe("en");
		expect(Number.isNaN(Date.parse(panel.updatedAt))).toBe(false);
		expect(panel.tabs.length).toBeGreaterThan(0);
		expect(panel.tabs.find(tab => tab.id === "appearance")?.label).toBe("appearance");
		expect(panel.groups["appearance"]).toBeDefined();

		const approval = panel.settings.find(entry => entry.path === "tools.approvalMode");
		expect(approval).toBeDefined();
		expect(approval).toMatchObject({
			path: "tools.approvalMode",
			type: "submenu",
			value: "write",
			secret: false,
			redacted: false,
			readonly: false,
			scopes: ["global"],
			visible: true,
		});
		expect(approval?.options?.map(option => option.value)).toEqual(
			expect.arrayContaining(["always-ask", "always-ask-cached", "write", "yolo"]),
		);

		const credential = panel.settings.find(entry => entry.path === "hindsight.apiToken");
		expect(credential).toBeDefined();
		expect(credential).toMatchObject({
			path: "hindsight.apiToken",
			value: "••••",
			secret: true,
			redacted: true,
			readonly: true,
		});
		expect(credential && "default" in credential).toBe(false);
		expect(JSON.stringify(panel)).not.toContain(secret);

		const localized = await getPanel({ lang: "zh" });
		expect(localized.lang).toBe("zh");
		expect(localized.tabs.find(tab => tab.id === "appearance")?.label).toBe("外观");
		expect(JSON.stringify(localized)).not.toContain(secret);

		const badLang = await errorFrom(getPanel({ lang: "fr" as never }));
		expectInvalid(badLang);
	});

	test("settings.panel.set writes through the gateway, returns the refreshed panel and publishes invalidation", async () => {
		const events: StateInvalidationEvent[] = [];
		const unsubscribe = subscribeStateInvalidation(event => events.push(event));
		try {
			const result = await setPanel({ path: "tools.approvalMode", value: "write", lang: "zh" });
			expect(result).toMatchObject({ ok: true, path: "tools.approvalMode", value: "write" });
			expect(result.overriddenBy).toBeUndefined();
			expect(result.panel.lang).toBe("zh");
			expect(result.panel.settings.find(entry => entry.path === "tools.approvalMode")?.value).toBe("write");

			expect(events.at(-1)).toMatchObject({
				domain: "settings",
				scope: "global",
				cwd: workspace,
				detail: "tools.approvalMode",
			});

			const persisted = await Settings.loadIsolated({ cwd: workspace, agentDir });
			expect(lookup("tools.approvalMode")?.get(persisted)).toBe("write");
			const file = fs.readFileSync(path.join(agentDir, "config.yml"), "utf8");
			expect(file).toContain("approvalMode");
			expect(file).toContain("write");

			const refreshed = await getPanel({ lang: "en" });
			expect(refreshed.settings.find(entry => entry.path === "tools.approvalMode")?.value).toBe("write");
		} finally {
			unsubscribe();
		}
	});

	test("settings.panel.set reports a shadowing project override while persisting the global write", async () => {
		fs.mkdirSync(path.join(workspace, ".zeta"), { recursive: true });
		fs.writeFileSync(path.join(workspace, ".zeta", "config.yml"), "tools:\n  approvalMode: yolo\n", "utf8");

		const result = await setPanel({ path: "tools.approvalMode", value: "write" });
		expect(result).toMatchObject({
			ok: true,
			path: "tools.approvalMode",
			value: "yolo",
			overriddenBy: "project",
		});
		expect(result.panel.settings.find(entry => entry.path === "tools.approvalMode")?.value).toBe("yolo");
		const globalFile = fs.readFileSync(path.join(agentDir, "config.yml"), "utf8");
		expect(globalFile).toContain("approvalMode");
		expect(globalFile).toContain("write");
	});

	test("settings.panel.set rejects unknown/credential paths and invalid values without writing or invalidating", async () => {
		const secret = "credential-value-not-for-output";
		fs.writeFileSync(path.join(agentDir, "config.yml"), `hindsight:\n  apiToken: ${secret}\n`, "utf8");
		const before = fs.readFileSync(path.join(agentDir, "config.yml"), "utf8");
		const events: StateInvalidationEvent[] = [];
		const unsubscribe = subscribeStateInvalidation(event => events.push(event));
		try {
			const unknown = await errorFrom(setPanel({ path: "does.not.exist", value: true }));
			expectInvalid(unknown);
			expect(unknown.message).toMatch(/Unknown setting path/);

			const credential = await errorFrom(setPanel({ path: "hindsight.apiToken", value: "new-secret" }));
			expectInvalid(credential);
			expect(credential.message).toMatch(/credential|read-only/i);
			expect(credential.message).not.toContain("new-secret");

			const wrongEnum = await errorFrom(setPanel({ path: "tools.approvalMode", value: 42 }));
			expectInvalid(wrongEnum);
			expect(wrongEnum.message).toContain("tools.approvalMode");
			expect(wrongEnum.message).not.toContain("42");

			const badApproval = await errorFrom(setPanel({ path: "tools.approvalMode", value: "bogus" }));
			expectInvalid(badApproval);
			expect(badApproval.message).toMatch(/one of/);
			expect(badApproval.message).not.toContain("bogus");

			const wrongBoolean = await errorFrom(setPanel({ path: "display.cacheMissMarker", value: "yes" }));
			expectInvalid(wrongBoolean);
			expect(wrongBoolean.message).toContain("display.cacheMissMarker");
			expect(wrongBoolean.message).not.toContain("yes");

			const badLang = await errorFrom(setPanel({ path: "tools.approvalMode", value: "write", lang: "fr" as never }));
			expectInvalid(badLang);
			expect(badLang.message).toMatch(/lang/);

			const missingPath = await errorFrom(setPanel({ path: "", value: true }));
			expectInvalid(missingPath);

			expect(events).toHaveLength(0);
			expect(fs.readFileSync(path.join(agentDir, "config.yml"), "utf8")).toBe(before);

			const panel = await getPanel({ lang: "en" });
			const credentialEntry = panel.settings.find(entry => entry.path === "hindsight.apiToken");
			expect(credentialEntry).toMatchObject({ value: "••••", secret: true, redacted: true, readonly: true });
			expect(JSON.stringify(panel)).not.toContain(secret);
		} finally {
			unsubscribe();
		}
	});
});
