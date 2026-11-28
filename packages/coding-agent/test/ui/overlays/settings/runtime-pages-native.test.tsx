/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Runtime settings and the `/cd` picker on a real Tern (TSP) surface: the
 * Interaction page ends with the identity/IM rows, a child opens natively and
 * Back returns to Interaction; the folder picker paints and selects.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { TspPrefsProps } from "@linxiraos/pi-wire";
import { resetSettingsForTest, Settings } from "../../../../src/config/settings";
import { createSettingsHost } from "../../../../src/config/settings-ui";
import { createPluginSettingsHost } from "../../../../src/extensibility/plugins/settings-host";
import { layerContent } from "../../../../src/modes/controllers/selector-views";
import { createRuntimeSettingsPages } from "../../../../src/ui/overlays/settings/runtime-pages";
import { SettingsWindow } from "../../../../src/ui/overlays/settings/settings";
import { DirectoryPickerOverlay } from "../../../../src/ui/overlays/pickers/directory-picker";
import type {
	DirectoryPickerListing,
	DirectoryPickerSource,
} from "../../../../src/modes/view-model/overlays/directory-picker";
import { nativeShell } from "../../../helpers/native-shell";

beforeAll(async () => {
	resetSettingsForTest();
	await Settings.init({ inMemory: true });
});
afterAll(() => resetSettingsForTest());

const tick = (): Promise<void> => Bun.sleep(10);

test("Interaction ends with identity/IM rows; a child opens natively and Back returns", async () => {
	await using ui = await nativeShell();
	ui.shell.overlays.show(
		() => (
			<SettingsWindow
				context={{
					availableThinkingLevels: [],
					availableThemes: ["dark", "light"],
					providers: [],
					settings: createSettingsHost(),
					plugins: createPluginSettingsHost(process.cwd()),
				}}
				callbacks={{ onChange: () => {}, onCancel: () => {} }}
				runtimePages={createRuntimeSettingsPages()}
				initialPage="interaction"
			/>
		),
		{ focus: layerContent },
	);
	const prefs = (): TspPrefsProps => ui.node("prefs").p as unknown as TspPrefsProps;
	const rows = () => prefs().sections.flatMap(section => section.rows);
	const ids = () => rows().map(row => row.id);
	expect(ids()).toContain("runtime:identity");
	expect(ids()).toContain("runtime:im");
	// They are the last rows of the last Interaction section.
	const lastSection = prefs().sections.at(-1)!;
	expect(lastSection.rows.at(-2)?.id).toBe("runtime:identity");
	expect(lastSection.rows.at(-1)?.id).toBe("runtime:im");

	const prefsNode = ui.node("prefs");
	ui.send({ ev: "activate", sf: ui.sf, id: prefsNode.id, item: "runtime:identity" });
	await tick();
	// The child page replaces the Interaction rows (an unavailable serve shows its
	// retry view in tests, which is still the real page, not the parent rows).
	expect(ids()).not.toContain("runtime:identity");
	expect(String(prefs().lead).length).toBeGreaterThan(0);

	// Back/Esc returns to the Interaction rows, not out of Settings.
	ui.type("\x1b");
	await tick();
	expect(ids()).toContain("runtime:identity");
	expect(ids()).toContain("runtime:im");
});

test("the folder picker paints roots/directories and selects through the list", async () => {
	await using ui = await nativeShell();
	const listing = (current: string | null): DirectoryPickerListing =>
		current === null
			? {
					current: null,
					parent: null,
					rootsKind: "mounts",
					roots: [{ name: "/", path: "/" }],
					pins: [],
					directories: [],
					selectable: false,
				}
			: {
					current,
					parent: current === "/" ? null : "/",
					roots: [],
					pins: [],
					directories:
						current === "/"
							? [
									{ name: "work", path: "/work" },
									{ name: "wsl", path: "/mnt/c/work" },
								]
							: [],
					selectable: true,
				};
	const source: DirectoryPickerSource = {
		list: directory => listing(directory),
		togglePin: async () => false,
	};
	let picked: string | undefined;
	ui.shell.overlays.show(
		() =>
			DirectoryPickerOverlay({
				source,
				initialPath: "/",
				onSelect: directory => {
					picked = directory;
				},
				onResume: () => {},
				onCancel: () => {},
			}),
		{ focus: layerContent },
	);
	const list = ui.node("list");
	const items = ui.children(list);
	const labels = items.map(item => String(item.p.label).replace(/\/+$/, ""));
	expect(labels).toContain("work");
	expect(labels).toContain("wsl");
	const index = labels.indexOf("work");
	ui.send({ ev: "activate", sf: ui.sf, id: list.id, item: String(index) });
	// Enter on a folder browses into it; the first row then chooses the folder.
	const inside = ui.node("list");
	expect(String(ui.children(inside)[0]!.p.label).replace(/\/+$/, "")).toBe("Use this folder");
	ui.send({ ev: "activate", sf: ui.sf, id: inside.id, item: "0" });
	expect(picked).toBe("/work");
});
