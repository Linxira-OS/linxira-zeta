import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Settings } from "@linxiraos/zeta/config/settings";
import { cfgStartupChangelogMode, cfgStartupShowSplash, cfgThemeDark } from "@linxiraos/zeta/modes/settings";
import { AgentStorage } from "@linxiraos/zeta/session/agent-storage";
import { cfgRetryFallbackChains, cfgTemperature } from "@linxiraos/zeta/session/settings";
import { getProjectAgentDir, TempDir } from "@linxiraos/pi-utils";
import { YAML } from "bun";
import { beginSettingsTest, restoreSettingsTestState, type SettingsTestState } from "../helpers/settings-test-state";

// A write that leaves the persisted value unchanged must not rewrite config.yml: each rewrite is a
// read, fsync, and rename that also wakes every other process watching the file.
describe("Settings no-op saves", () => {
	let state: SettingsTestState | undefined;
	let tempDir: TempDir;
	let agentDir: string;
	let cwd: string;

	beforeEach(() => {
		state = beginSettingsTest();
		tempDir = TempDir.createSync("@pi-settings-noop-");
		agentDir = tempDir.join("agent");
		cwd = tempDir.join("project");
		for (const dir of [agentDir, cwd]) fs.mkdirSync(dir, { recursive: true });
	});

	afterEach(() => {
		restoreSettingsTestState(state);
		state = undefined;
		AgentStorage.close();
		// SQLite keeps agent.db open until GC finalizes its statements; Windows cannot delete an open file.
		Bun.gc(true);
		tempDir.removeSync();
	});

	const configPath = () => path.join(agentDir, "config.yml");

	/** Backdates config.yml so any rewrite is visible in its mtime; returns the bytes and mtime. */
	function snapshotConfig(): { text: string; mtimeMs: number } {
		const past = new Date(Date.now() - 3_600_000);
		fs.utimesSync(configPath(), past, past);
		return { text: fs.readFileSync(configPath(), "utf8"), mtimeMs: fs.statSync(configPath()).mtimeMs };
	}

	it("re-setting persisted values, entries, and model roles leaves config.yml untouched", async () => {
		await Bun.write(
			configPath(),
			YAML.stringify({
				theme: { dark: "titanium" },
				retry: { fallbackChains: { slow: ["user/slow"] } },
				modelRoles: { default: "openai/gpt-5" },
			}),
		);
		const settings = await Settings.loadIsolated({ agentDir, cwd });
		const before = snapshotConfig();

		cfgThemeDark.set(settings, "titanium");
		cfgRetryFallbackChains.setEntry(settings, "slow", ["user/slow"]);
		settings.setModelRole("default", "openai/gpt-5");
		settings.setModelRole("absent-role", undefined);
		await settings.flush();

		expect({ text: fs.readFileSync(configPath(), "utf8"), mtimeMs: fs.statSync(configPath()).mtimeMs }).toEqual(
			before,
		);
	});

	it("preserves hand-authored comments, CRLF, and a disjoint external edit on a real save", async () => {
		const original = [
			"# User configuration",
			"",
			"startup: # Startup behavior",
			"  # Keep the splash opt-in",
			"  showSplash: false  # Startup animation",
			"temperature: 0.2 # Sampling",
			"",
		].join("\r\n");
		await Bun.write(configPath(), original);
		const settings = await Settings.loadIsolated({ agentDir, cwd });

		const external = original.replace(
			"temperature: 0.2 # Sampling",
			"# External edit\r\ntemperature: 0.5 # Sampling",
		);
		cfgStartupShowSplash.set(settings, true);
		fs.writeFileSync(configPath(), external);
		await settings.flush();

		const reopened = await Settings.loadIsolated({ agentDir, cwd });
		expect(cfgStartupShowSplash.get(reopened)).toBe(true);
		expect(cfgTemperature.get(reopened)).toBe(0.5);
		const before = snapshotConfig();
		cfgStartupShowSplash.set(reopened, true);
		await reopened.flush();
		expect({ text: fs.readFileSync(configPath(), "utf8"), mtimeMs: fs.statSync(configPath()).mtimeMs }).toEqual(
			before,
		);
		expect(before.text).toBe(external.replace("showSplash: false", "showSplash: true"));
	});

	it("adds and resets settings while keeping actual comments and an untouched multiline scalar", async () => {
		const original = [
			"# Preferences",
			"startup: # Startup behavior",
			"    # Keep this note",
			"    showSplash: false  # Animation",
			"description: |+ # Header",
			"  text with # content",
			"",
			"# Footer",
			"",
		].join("\r\n");
		await Bun.write(configPath(), original);
		const settings = await Settings.loadIsolated({ agentDir, cwd });

		cfgStartupChangelogMode.set(settings, "hidden");
		await settings.flush();
		const added = original.replace("# Animation\r\n", "# Animation\r\n    changelogMode: hidden\r\n");
		expect(fs.readFileSync(configPath(), "utf8")).toBe(added);

		cfgStartupShowSplash.unset(settings);
		cfgStartupChangelogMode.unset(settings);
		await settings.flush();
		const reset = fs.readFileSync(configPath(), "utf8");
		expect(reset).toBe(
			added
				.replace("startup: # Startup behavior", "# Startup behavior")
				.replace("showSplash: false  # Animation\r\n    changelogMode: hidden\r\n", "# Animation\r\n"),
		);
		expect(YAML.parse(reset)).toEqual({ description: "text with # content\n\n" });
	});

	it("updates and resets global model roles in flow mappings without normalizing siblings", async () => {
		const original = "modelRoles: {default: 'openai/gpt-5', smol: openai/smol,} # Roles\n";
		await Bun.write(configPath(), original);
		const settings = await Settings.loadIsolated({ agentDir, cwd });
		settings.setModelRole("default", "openai/gpt-5.1");
		settings.setModelRole("smol", undefined);
		settings.setModelRole("slow", "openai/slow");
		await settings.flush();

		const saved = fs.readFileSync(configPath(), "utf8");
		expect(saved).toBe("modelRoles: {default: openai/gpt-5.1, slow: openai/slow ,} # Roles\n");
		expect(YAML.parse(saved)).toEqual({ modelRoles: { default: "openai/gpt-5.1", slow: "openai/slow" } });
	});

	it("updates project model roles with multiline values and preserves external siblings", async () => {
		const projectDir = getProjectAgentDir(cwd);
		fs.mkdirSync(projectDir, { recursive: true });
		const projectPath = path.join(projectDir, "config.yml");
		const original = [
			"modelRoles:",
			"  default: >-  # Project default",
			"    openai/gpt-5 # Scalar content",
			"  smol: openai/smol # Project small",
			"",
		].join("\r\n");
		await Bun.write(projectPath, original);
		const settings = await Settings.loadIsolated({ agentDir, cwd });
		settings.setProjectModelRole("default", "openai/gpt-5.1");
		fs.writeFileSync(projectPath, original.replace("openai/smol", "external/smol"));
		await settings.flush();
		const saved =
			"modelRoles:\r\n  default: openai/gpt-5.1  # Project default\r\n  smol: external/smol # Project small\r\n";
		expect(fs.readFileSync(projectPath, "utf8")).toBe(saved);
		settings.clearProjectModelRole("default");
		await settings.flush();
		const cleared = saved.replace("default: openai/gpt-5.1", "default: null");
		expect(fs.readFileSync(projectPath, "utf8")).toBe(cleared);
		expect(YAML.parse(cleared)).toEqual({ modelRoles: { default: null, smol: "external/smol" } });

		const past = new Date(Date.now() - 3_600_000);
		fs.utimesSync(projectPath, past, past);
		const mtimeMs = fs.statSync(projectPath).mtimeMs;
		settings.clearProjectModelRole("default");
		await settings.flush();
		expect(fs.statSync(projectPath).mtimeMs).toBe(mtimeMs);
		expect(fs.readFileSync(projectPath, "utf8")).toBe(cleared);
	});

	it("keeps Bun directive and duplicate-key semantics when replacing or resetting a key", async () => {
		const original = "%YAML 1.1\n---\nlegacy: yes\ntemperature: 0.1 # Earlier\ntemperature: 0.2 # Effective\n...\n";
		await Bun.write(configPath(), original);
		const settings = await Settings.loadIsolated({ agentDir, cwd });
		expect(cfgTemperature.get(settings)).toBe(0.2);
		cfgTemperature.set(settings, 0.8);
		await settings.flush();
		expect(fs.readFileSync(configPath(), "utf8")).toBe(original.replace("0.2", "0.8"));
		cfgTemperature.unset(settings);
		await settings.flush();
		const reset = fs.readFileSync(configPath(), "utf8");
		expect(reset).toBe("%YAML 1.1\n---\nlegacy: yes\n# Earlier\n# Effective\n...\n");
		expect(YAML.parse(reset)).toEqual({ legacy: "yes" });
	});

	it("detaches a directly edited alias and adds a local override for an inherited merge key", async () => {
		const original = "defaults: &defaults {showSplash: false}\nstartup: *defaults # Alias\n";
		await Bun.write(configPath(), original);
		const settings = await Settings.loadIsolated({ agentDir, cwd });
		cfgStartupShowSplash.set(settings, true);
		await settings.flush();
		expect(fs.readFileSync(configPath(), "utf8")).toBe(original.replace("*defaults", "{showSplash: true}"));

		const merged = original.replace("*defaults # Alias", "{<<: *defaults, changelogMode: hidden} # Merge");
		fs.writeFileSync(configPath(), merged);
		await settings.reloadFromDisk();
		cfgStartupShowSplash.set(settings, true);
		await settings.flush();
		expect(fs.readFileSync(configPath(), "utf8")).toBe(
			merged.replace("changelogMode: hidden}", "changelogMode: hidden, showSplash: true}"),
		);
	});

	it("leaves the locked file untouched when an anchor edit would change a sibling", async () => {
		const original = "startup: &startup {showSplash: false} # Anchor\nother: *startup # Alias\n";
		await Bun.write(configPath(), original);
		const settings = await Settings.loadIsolated({ agentDir, cwd });
		const before = snapshotConfig();
		cfgStartupShowSplash.set(settings, true);
		await expect(settings.flush()).rejects.toThrow("The YAML edit changes values outside the intended settings");
		expect({ text: fs.readFileSync(configPath(), "utf8"), mtimeMs: fs.statSync(configPath()).mtimeMs }).toEqual(
			before,
		);
		expect(fs.readdirSync(agentDir).filter(name => name.includes(".broken-") || name.endsWith(".tmp"))).toEqual([]);
	});

	it("skips a save whose merged YAML matches the file, while a real change still writes", async () => {
		const settings = await Settings.loadIsolated({ agentDir, cwd });
		cfgThemeDark.set(settings, "anthracite");
		await settings.flush();
		const before = snapshotConfig();

		// Changed and reverted before the debounced save runs: the merge reproduces the file.
		cfgThemeDark.set(settings, "titanium");
		cfgThemeDark.set(settings, "anthracite");
		await settings.flush();
		expect(fs.statSync(configPath()).mtimeMs).toBe(before.mtimeMs);
		expect(fs.readFileSync(configPath(), "utf8")).toBe(before.text);

		cfgThemeDark.set(settings, "titanium");
		await settings.flush();
		expect(fs.statSync(configPath()).mtimeMs).toBeGreaterThan(before.mtimeMs);
		expect(YAML.parse(fs.readFileSync(configPath(), "utf8"))).toEqual({ theme: { dark: "titanium" } });
	});
});
