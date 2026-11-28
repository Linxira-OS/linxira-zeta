/**
 * `/cd` overlay: rendering, key routing, filtering, pins and pointer picks.
 *
 * The overlay is mounted on the real terminal backend (the same key/pointer
 * dispatch as the TUI), with a fixed filesystem source so no test touches the
 * developer's drives or pin store.
 */
import { afterEach, describe, expect, it, vi } from "bun:test";
import * as path from "node:path";
import type { TestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import type {
	DirectoryPickerListing,
	DirectoryPickerSource,
} from "@linxiraos/zeta/modes/view-model/overlays/directory-picker";
import { DirectoryPickerOverlay } from "../../../../src/ui/overlays/pickers/directory-picker";
import { mountOverlay } from "../../../helpers/overlay-terminal";

const TREE: Record<string, { parent: string | null; dirs: string[] }> = {
	"/work": { parent: "/", dirs: ["alpha", "beta"] },
	"/work/alpha": { parent: "/work", dirs: [] },
	"/work/beta": { parent: "/work", dirs: [] },
	"/pins/zed": { parent: "/", dirs: ["deep"] },
	"/": { parent: null, dirs: ["work"] },
};

function fakeSource(): DirectoryPickerSource {
	let pins = ["/pins/zed"];
	return {
		list(directory: string | null): DirectoryPickerListing {
			const pinRows = pins.map(path => ({ name: path.split("/").at(-1) ?? path, path }));
			if (directory === null) {
				return {
					current: null,
					parent: null,
					rootsKind: "mounts",
					roots: [{ name: "/", path: "/" }],
					pins: pinRows,
					directories: [],
					selectable: false,
				};
			}
			const level = TREE[directory];
			return {
				current: directory,
				parent: level?.parent ?? null,
				roots: [],
				pins: pinRows,
				directories: (level?.dirs ?? []).map(name => ({ name, path: `${directory}/${name}` })),
				selectable: true,
			};
		},
		togglePin: vi.fn(async (directory: string) => {
			const pinned = pins.includes(directory);
			pins = pinned ? pins.filter(pin => pin !== directory) : [directory, ...pins];
			return !pinned;
		}),
		refresh: vi.fn(async () => {}),
	};
}

function mount() {
	const source = fakeSource();
	const onSelect = vi.fn();
	const onResume = vi.fn();
	const onCancel = vi.fn();
	const term = mountOverlay(
		() =>
			DirectoryPickerOverlay({
				source,
				initialPath: "/work",
				home: "/home/me",
				onSelect,
				onResume,
				onCancel,
			}),
		{ columns: 120, rows: 40, focusKind: "list" },
	);
	return { term, source, onSelect, onResume, onCancel };
}

const text = (term: TestTerminal): string => {
	term.render();
	return term.screen().join("\n");
};

afterEach(() => {
	vi.restoreAllMocks();
});

describe("DirectoryPickerOverlay", () => {
	it("renders the breadcrumb, use row, parent, pins and folders", () => {
		const { term } = mount();
		const screen = text(term);
		term.dispose();
		expect(screen).toContain("Change directory");
		expect(screen).toContain(path.resolve("/work"));
		expect(screen).toContain("Use this folder");
		expect(screen).toContain("..");
		expect(screen).toContain("zed");
		expect(screen).toContain(path.resolve("/pins/zed"));
		expect(screen).toContain("alpha/");
		expect(screen).toContain("beta/");
		expect(screen).toContain("pin");
	});

	it("moves with j/k and selects a pin with Enter", () => {
		const { term, onSelect } = mount();
		term.press("j");
		term.press("j");
		term.press("enter");
		term.dispose();
		expect(onSelect).toHaveBeenCalledWith("/pins/zed");
	});

	it("opens a folder, reports an empty level, and goes back up with Backspace", () => {
		const { term } = mount();
		term.press("enter");
		expect(text(term)).toContain("Already in");
		term.press("down");
		term.press("down");
		term.press("down");
		term.press("down");
		term.press("enter");
		expect(text(term)).toContain("This folder is empty");
		expect(text(term)).toContain(path.resolve("/work/beta"));
		term.press("backspace");
		expect(text(term)).toContain("alpha/");
		term.dispose();
	});

	it("filters as the user types, clears on Esc, then cancels", () => {
		const { term, onCancel } = mount();
		term.type("be");
		const filtered = text(term);
		expect(filtered).toContain("Filter: be");
		expect(filtered).toContain("beta/");
		expect(filtered).not.toContain("alpha/");
		term.press("escape");
		expect(text(term)).toContain("alpha/");
		expect(onCancel).not.toHaveBeenCalled();
		term.press("escape");
		term.dispose();
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	it("starts an explicit filter with / and edits it with Backspace", async () => {
		const { term } = mount();
		term.press("/");
		term.type("be");
		expect(text(term)).toContain("Filter: be");
		term.press("backspace");
		expect(text(term)).toContain("Filter: b");
		await Promise.resolve();
		term.dispose();
	});

	it("pins and unpins the highlighted folder with Ctrl+P", async () => {
		const { term, source } = mount();
		term.press("down");
		term.press("down");
		term.press("ctrl+p");
		await Promise.resolve();
		const screen = text(term);
		term.dispose();
		expect(source.togglePin).toHaveBeenCalledWith("/pins/zed");
		expect(screen).toContain("Unpinned /pins/zed");
	});

	it("resumes the highlighted folder with Ctrl+R", () => {
		const { term, onResume } = mount();
		term.press("down");
		term.press("down");
		term.press("ctrl+r");
		term.dispose();
		expect(onResume).toHaveBeenCalledWith("/pins/zed");
	});

	it("refreshes the current level with r", async () => {
		const { term, source } = mount();
		// Let the background refresh the model starts on open settle first.
		await Promise.resolve();
		await Promise.resolve();
		term.press("r");
		await Promise.resolve();
		term.dispose();
		expect(source.refresh).toHaveBeenLastCalledWith("/work", { force: true });
	});

	it("activates the clicked row", () => {
		const { term } = mount();
		const screen = term.screen();
		const row = screen.findIndex(line => line.includes("beta/"));
		expect(row).toBeGreaterThanOrEqual(0);
		const col = screen[row]!.indexOf("beta/");
		term.mouse({ row, col, button: "left", action: "press", mods: [] });
		const after = text(term);
		term.dispose();
		expect(after).toContain("This folder is empty");
	});
});
