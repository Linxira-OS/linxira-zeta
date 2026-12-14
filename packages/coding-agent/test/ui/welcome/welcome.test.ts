/**
 * `composer/welcome` corpus: the welcome card across tip rolls, version
 * changes, self-update activity and the intro animation (terminal clock).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { jsx, resolveChildren, type UiNode } from "@linxiraos/pi-tui";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { stripEscapes } from "@linxiraos/pi-tui/text/ansi";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { CORPUS_NOW } from "@linxiraos/pi-tui/testing/corpus";
import { Settings } from "../../../src/config/settings";
import "../../../src/ui/styles/welcome";
import { initTheme } from "../../../src/ui/theme/service";
import { welcomeTip } from "../../../src/ui/welcome/tips";
import { WELCOME_UPDATE_ACTION, type VersionUpdate, Welcome, WelcomeModel } from "../../../src/ui/welcome/welcome";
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

/** The card's single root node. */
function welcomeRoot(update: VersionUpdate | null, tip?: string): UiNode {
	const model = new WelcomeModel("1.5.30");
	model.update.set(update);
	const nodes = resolveChildren(
		jsx(Welcome, {
			version: model.version,
			update: model.update,
			tip: () => tip,
			keys: () => ({ preset: "unicode", platform: "darwin" }),
			introStart: model.introStart,
		}),
	)();
	if (nodes.length !== 1) throw new Error(`welcome tree has ${nodes.length} roots`);
	return nodes[0]!;
}

/** The node with `role` below `node`. */
function findByRole(node: UiNode, role: string): UiNode | undefined {
	if ((node.props() as { role?: string }).role === role) return node;
	for (const child of node.children()) {
		const found = findByRole(child, role);
		if (found) return found;
	}
	return undefined;
}

describe("welcome update line", () => {
	let term: ModeTerminal | undefined;

	afterEach(() => {
		term?.dispose();
		term = undefined;
	});
	test("an offered update is a hit that bands on hover and clears on leave", () => {
		initTheme();
		const env = staticEnvironment(currentTheme());
		const root = welcomeRoot({ phase: "available", version: "1.5.31" });
		const block = paintNode(env, root, 90);
		const hit = block.hits?.find(candidate => candidate.act === WELCOME_UPDATE_ACTION);
		expect(hit).toBeDefined();
		const plain = block.rows.map(stripEscapes);
		expect(plain[hit!.row]).toContain("v1.5.30");
		expect(plain[hit!.row]).toContain("update available");
		expect(visibleWidth(plain[hit!.row]!)).toBeLessThanOrEqual(90);
		const resting = block.rows[hit!.row]!;

		env.setHover({ node: hit!.node, act: hit!.act });
		const hovered = paintNode(env, root, 90);
		expect(hovered.rows[hit!.row]).not.toBe(resting);
		expect(stripEscapes(hovered.rows[hit!.row]!)).toBe(plain[hit!.row]!);

		env.setHover(null);
		expect(paintNode(env, root, 90).rows[hit!.row]).toBe(resting);
	});

	test("no update, an install in progress, and a finished one leave a non-clickable label", () => {
		initTheme();
		const env = staticEnvironment(currentTheme());
		for (const update of [
			null,
			{ phase: "updating", version: "1.5.31", fraction: 0.5 } as const,
			{ phase: "ready", version: "1.5.31" } as const,
			{ phase: "failed", version: "1.5.31" } as const,
		]) {
			const block = paintNode(env, welcomeRoot(update), 90);
			expect(block.hits ?? []).toEqual([]);
			expect(block.rows.map(stripEscapes).join("\n")).toContain("v1.5.30");
		}
	});

	test("the version line stays under the lockup and the tip follows it", () => {
		initTheme();
		const block = paintNode(staticEnvironment(currentTheme()), welcomeRoot(null, "Use /help"), 90);
		const plain = block.rows.map(stripEscapes);
		const version = plain.findIndex(row => row.includes("v1.5.30"));
		const tip = plain.findIndex(row => row.includes("Tip:"));
		expect(version).toBeGreaterThan(0);
		expect(tip).toBeGreaterThan(version);
		// Centered under the lockup, not at a frame edge.
		expect(plain[version]!.search(/\S/)).toBeGreaterThan(0);
		expect(plain[version]!.search(/\S/) + "v1.5.30".length).toBeLessThan(90);
	});

	test("narrow terminals keep the centered version line and never overflow", () => {
		initTheme();
		const env = staticEnvironment(currentTheme());
		const root = welcomeRoot({ phase: "available", version: "1.5.31" });
		for (const width of [44, 30, 10]) {
			const block = paintNode(env, root, width);
			for (const row of block.rows) expect(visibleWidth(row)).toBeLessThanOrEqual(width);
			expect(block.rows.map(stripEscapes).join("\n")).toContain("v1.5.30");
		}
		expect(paintNode(env, root, 5).rows).toEqual([]);
	});

	test("only the version text is clickable in the TSP tree", () => {
		initTheme();
		const offered = welcomeRoot({ phase: "available", version: "1.5.31" });
		const offeredVersion = findByRole(offered, "zeta.welcome.version");
		expect(offeredVersion).toBeDefined();
		expect((offeredVersion!.props() as { actions?: { click?: string } }).actions).toEqual({
			click: WELCOME_UPDATE_ACTION,
		});

		const idle = welcomeRoot({ phase: "ready", version: "1.5.31" });
		const idleVersion = findByRole(idle, "zeta.welcome.version");
		expect((idleVersion!.props() as { actions?: unknown }).actions).toBeUndefined();
	});

	test("the card's action runs only while an update is on offer", () => {
		initTheme();
		const model = new WelcomeModel("1.5.30");
		const installed: string[] = [];
		model.onUpdate = version => installed.push(version);
		const tree = jsx(Welcome, {
			version: model.version,
			update: model.update,
			tip: () => undefined,
			keys: () => ({ preset: "unicode", platform: "darwin" }),
			introStart: model.introStart,
			onUpdate: () => model.requestUpdate(),
		});
		const card = resolveChildren(tree)()[0]!;
		const act = (): void =>
			card.handlers.onAction?.(WELCOME_UPDATE_ACTION, {
				type: "action",
				key: "",
				act: WELCOME_UPDATE_ACTION,
				mods: [],
			});

		act();
		expect(installed).toEqual([]);

		model.offerUpdate("1.5.31");
		act();
		expect(installed).toEqual(["1.5.31"]);

		model.update.set({ phase: "updating", version: "1.5.31" });
		act();
		expect(installed).toEqual(["1.5.31"]);
	});

	test("a click on the rendered line installs the offered version once, then goes inert", async () => {
		initTheme();
		term = createModeTerminal({
			columns: 100,
			rows: 30,
			version: "1.5.30",
			settings: Settings.isolated({ "startup.quiet": false }),
		});
		await term.start();
		const installed: string[] = [];
		term.frame.welcome.onUpdate = version => installed.push(version);
		term.frame.welcome.offerUpdate("1.5.31");
		await term.waitFor(rows => rows.some(row => row.includes("update available")), 5000);
		term.frame.shell.setInlineMouse("any");
		await term.settle();

		const engine = term.engine;
		const row = term.screen().findIndex(line => line.includes("update available"));
		expect(row).toBeGreaterThanOrEqual(0);
		if (row < 0) throw new Error("update row missing");
		const col = term.screen()[row]!.indexOf("→") + 1;
		const bg = (): string => JSON.stringify(Array.from({ length: 10 }, (_, x) => engine.cell(col + x, row)?.bg));
		const resting = bg();
		term.mouse({ x: col, y: row, button: "none", action: "move" });
		await term.waitFor(() => bg() !== resting);
		expect(bg()).not.toBe(resting);

		term.mouse({ x: col, y: row });
		await term.waitFor(() => installed.length > 0);
		expect(installed).toEqual(["1.5.31"]);

		// No offer: the same line is a label and a click does nothing.
		term.frame.welcome.update.set(null);
		await term.waitFor(rows => !rows.some(line => line.includes("update available")), 5000);
		const plainRow = term.screen().findIndex(line => line.includes("v1.5.30"));
		term.mouse({ x: Math.max(0, term.screen()[plainRow]!.indexOf("v1.5.30")), y: plainRow });
		await term.settle();
		expect(installed).toEqual(["1.5.31"]);
	});
});
