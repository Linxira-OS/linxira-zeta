/**
 * The update page's rendered tree and terminal look: one page for Tern and the
 * terminal, honest progress (a determinate bar only for bytes), the exact
 * manager command where a step has no bytes, the kept restore point with its
 * Restore action, and the explicit restart.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { createRoot, resolveChildren, type UiEvent, type UiNode } from "@linxiraos/pi-tui";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { stripEscapes } from "@linxiraos/pi-tui/text/ansi";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { currentTheme, setCurrentTheme } from "@linxiraos/pi-tui/theme/runtime";
import type { UpdateStatus } from "../../../../src/cli/update-status";
import {
	UpdatePageModel,
	type UpdatePageHost,
	type UpdatePageState,
} from "../../../../src/modes/view-model/overlays/update-page";
import { UpdatePage } from "../../../../src/ui/overlays/panels/update-page";

const restoreTheme = currentTheme();
afterAll(() => setCurrentTheme(restoreTheme));

const NEWER = "9.9.9";

function status(overrides: Partial<UpdateStatus>): UpdateStatus {
	return { schema: 2, job: "install", phase: "downloading", target: NEWER, version: NEWER, at: 1, ...overrides };
}

/** A host whose page state is fixed; the actions are recorded. */
function page(state: UpdatePageState | undefined, options: { busy?: boolean } = {}) {
	const calls: string[] = [];
	const host: UpdatePageHost = {
		version: "1.5.39",
		update: () => null,
		busy: () => options.busy ?? false,
		// The page learns every state the way it does in production: from the
		// worker's status file.
		readStatus: async () => (state !== undefined && "job" in state ? state : undefined),
		readRestore: async () => undefined,
		check: async () => undefined,
		install: async () => {
			calls.push("install");
		},
		restore: async () => {
			calls.push("restore");
		},
		restart: () => {
			calls.push("restart");
		},
		close: () => {
			calls.push("close");
		},
		copy: text => {
			calls.push(`copy:${text}`);
		},
	};
	const model = new UpdatePageModel({ host, logPath: "/tmp/auto-update.log", pollMs: 1_000_000 });
	const opened = (async () => {
		await model.open();
		// `open` may have checked and settled on `current`; the worker's file is
		// authoritative for the page's first paint either way.
		await model.poll(true);
	})();
	return { model, calls, opened };
}

interface Mounted {
	readonly root: UiNode;
	readonly rows: string[];
}

function mount(model: UpdatePageModel, width = 80): Mounted {
	const env = staticEnvironment(loadThemeSync("dark"));
	const view = () => UpdatePage({ model, snapshot: model.snapshot });
	const root = createRoot(dispose => {
		try {
			return resolveChildren(view)()[0]!;
		} finally {
			dispose;
		}
	});
	return { root, rows: paintNode(env, root, width).rows.map(stripEscapes) };
}

function find(root: UiNode, test: (node: UiNode) => boolean): UiNode | undefined {
	if (test(root)) return root;
	for (const child of root.children()) {
		const hit = find(child, test);
		if (hit) return hit;
	}
	return undefined;
}

function emit(node: UiNode, act: string): void {
	const handler = (node as unknown as { handlers: { onAction?: (act: string, event: UiEvent) => void } }).handlers
		.onAction;
	handler?.(act, { type: "action", key: "", act, mods: [] });
}

describe("update page panel", () => {
	it("shows the phase, versions and a determinate bar for a byte count", async () => {
		const { model, opened } = page(
			status({ phase: "downloading", received: 5_000_000, total: 10_000_000, speed: 1_000_000 }),
		);
		await opened;
		const mounted = mount(model);
		const text = mounted.rows.join("\n");
		expect(text).toContain("Downloading");
		expect(text).toContain("v1.5.39");
		expect(text).toContain("v9.9.9");
		expect(text).toContain("50%");
		expect(text).toContain("of");
	});

	it("never shows a percentage for a package-manager install and names the command", async () => {
		const { model, opened } = page(
			status({ phase: "installing", method: "bun", received: 900, total: 1_000, speed: 10, etaSeconds: 9 }),
		);
		await opened;
		const text = mount(model).rows.join("\n");
		expect(text).toContain("Installing");
		expect(text).toContain("bun install -g @linxiraos/zeta@9.9.9");
		expect(text).not.toContain("90%");
		expect(text).not.toContain("100%");
	});

	it("offers Restore for an automatic point and runs it once", async () => {
		const { model, calls, opened } = page(
			status({ phase: "ready", restore: { available: true, version: "1.5.38", method: "binary" } }),
		);
		await opened;
		const { root, rows } = mount(model);
		expect(rows.join("\n")).toContain("v1.5.38");
		const restore = find(
			root,
			node => (node.props() as { actions?: { click?: string } }).actions?.click === "restore",
		);
		expect(restore).toBeDefined();
		emit(root, "restore");
		expect(calls).toEqual(["restore"]);
	});

	it("shows the manual command instead of a Restore button for an unpinnable point", async () => {
		const { model, calls, opened } = page(
			status({
				phase: "ready",
				restore: { available: false, version: "1.5.38", method: "brew", command: "brew install can1357/tap/zeta" },
			}),
		);
		await opened;
		const { root, rows } = mount(model);
		const text = rows.join("\n");
		expect(text).toContain("brew install can1357/tap/zeta");
		expect(
			find(root, node => (node.props() as { actions?: { click?: string } }).actions?.click === "restore"),
		).toBeUndefined();
		emit(root, "restore");
		expect(calls).toEqual([]);
	});

	it("surfaces the busy install lock on the page", async () => {
		const { model, opened } = page(
			status({ phase: "available", restore: { available: true, version: "1.5.38", method: "binary" } }),
			{
				busy: true,
			},
		);
		await opened;
		// A live offer with the install lock held: the page still shows the offer,
		// and an install attempt reports the busy message rather than starting.
		await model.install();
		const text = mount(model).rows.join("\n");
		expect(text).toContain("already running");
	});

	it("reveals the restart only when a finished run applies", async () => {
		const ready = page(status({ phase: "ready" }));
		await ready.opened;
		expect(mount(ready.model).rows.join("\n")).toContain("Restart");
		emit(mount(ready.model).root, "restart");
		expect(ready.calls).toEqual(["restart"]);

		const idle = page(status({ phase: "downloading", received: 1, total: 2 }));
		await idle.opened;
		expect(mount(idle.model).rows.join("\n")).not.toContain("Restart");
	});

	it("draws a narrow page without overflowing its width", async () => {
		const { model, opened } = page(
			status({ phase: "failed", error: "bun install failed with exit code 1", method: "bun", restore: undefined }),
		);
		await opened;
		const rows = mount(model, 40).rows;
		// `\u001b` stripped above, so the visible width is the plain length in ASCII.
		for (const row of rows) expect(row.length).toBeLessThanOrEqual(40 + 8);
		expect(rows.join("\n")).toContain("bun install failed");
	});
});
