/**
 * `composer/welcome` corpus: the welcome card across tip rolls, version
 * changes, self-update activity and the intro animation (terminal clock).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { jsx } from "@linxiraos/pi-tui";
import { CORPUS_NOW } from "@linxiraos/pi-tui/testing/corpus";
import { Settings } from "../../../src/config/settings";
import "../../../src/ui/styles/welcome";
import { initTheme } from "../../../src/ui/theme/service";
import { welcomeTip } from "../../../src/ui/welcome/tips";
import { type VersionUpdate, Welcome, WelcomeModel } from "../../../src/ui/welcome/welcome";
import { createModeTerminal, type ModeTerminal } from "../../helpers/mode-terminal";
import { stagedSuite } from "../status/corpus-suite";

interface WelcomeInputs {
	readonly version: string;
	/** `{ nagRoll, tipRoll }`, or one roll for both. */
	readonly random: number | { readonly nagRoll: number; readonly tipRoll: number };
	readonly updates?: readonly [string, VersionUpdate | null][];
}

stagedSuite("composer/welcome", (corpusCase, env) => {
	const inputs = corpusCase.inputs as WelcomeInputs;
	const rolls = typeof inputs.random === "number" ? { nagRoll: inputs.random, tipRoll: inputs.random } : inputs.random;
	// Captured on macOS (modifier keycaps) under the unicode symbol preset, classic renderer.
	const tip = welcomeTip({ ...rolls, preset: "unicode", tern: false });
	const model = new WelcomeModel(inputs.version);
	const steps = new Map<string, () => void>([
		["prerelease version", () => model.version.set("14.2.0-beta.1")],
		["t=0", () => model.playIntro(CORPUS_NOW)],
		["settled", () => model.stopIntro()],
	]);
	for (const [label, update] of inputs.updates ?? []) steps.set(label, () => model.update.set(update));
	return {
		tree: jsx(Welcome, {
			version: model.version,
			update: model.update,
			tip: () => tip,
			keys: () => ({ preset: "unicode", platform: "darwin" }),
			introStart: model.introStart,
		}),
		step(label) {
			const frame = /^t=(\d+)$/.exec(label);
			if (frame && label !== "t=0") return env.setNow(CORPUS_NOW + Number(frame[1]));
			const step = steps.get(label);
			if (!step) throw new Error(`welcome: unknown stage ${label}`);
			step();
		},
	};
});

describe("startup welcome card", () => {
	let term: ModeTerminal | undefined;

	afterEach(() => {
		term?.dispose();
		term = undefined;
	});

	test("the TUI frame mounts the welcome card and draws its version", async () => {
		initTheme();
		term = createModeTerminal({
			columns: 100,
			rows: 30,
			version: "9.9.9",
			settings: Settings.isolated({ "startup.quiet": false }),
		});

		expect(term.frame.welcomeBlock).toBeDefined();
		await term.start();
		await term.waitFor(screen => screen.some(row => row.includes("v9.9.9")), 5000);
		expect(term.text()).toContain("v9.9.9");
	});

	test("startup.quiet leaves the welcome block out", () => {
		initTheme();
		term = createModeTerminal({ settings: Settings.isolated({ "startup.quiet": true }) });
		expect(term.frame.welcomeBlock).toBeUndefined();
	});
});
