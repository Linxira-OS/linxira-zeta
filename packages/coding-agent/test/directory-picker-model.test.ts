/**
 * `/cd` view model: level navigation, filtering, pins and refresh.
 *
 * The overlay only routes keys; these tests pin down the listing behaviour the
 * host relies on (use/parent/pin/root/dir rows and the filtered projection).
 */
import { describe, expect, it, vi } from "bun:test";
import type {
	DirectoryPickerListing,
	DirectoryPickerSource,
} from "@linxiraos/zeta/modes/view-model/overlays/directory-picker";
import { DirectoryPickerModel } from "@linxiraos/zeta/modes/view-model/overlays/directory-picker";

const PINS = ["/pins/zed"];

const TREE: Record<string, { parent: string | null; dirs: string[] }> = {
	"/work": { parent: "/", dirs: ["alpha", "beta"] },
	"/work/alpha": { parent: "/work", dirs: [] },
	"/work/beta": { parent: "/work", dirs: [] },
	"/pins/zed": { parent: "/", dirs: ["deep"] },
	"/": { parent: null, dirs: ["work"] },
};

function fakeSource(unavailablePins: readonly string[] = []): DirectoryPickerSource {
	let pins = [...PINS];
	return {
		list(directory: string | null): DirectoryPickerListing {
			const pinRows = pins.map(pin => ({
				name: pin.split("/").at(-1) ?? pin,
				path: pin,
				...(unavailablePins.includes(pin) ? { unavailable: true } : {}),
			}));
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
		async togglePin(directory: string): Promise<boolean> {
			const pinned = pins.includes(directory);
			pins = pinned ? pins.filter(pin => pin !== directory) : [directory, ...pins];
			return !pinned;
		},
	};
}

function create(overrides: Partial<ConstructorParameters<typeof DirectoryPickerModel>[0]> = {}) {
	const onSelect = vi.fn();
	const onResume = vi.fn();
	const onCancel = vi.fn();
	const model = new DirectoryPickerModel({
		source: fakeSource(),
		initialPath: "/work",
		home: "/home/me",
		onSelect,
		onResume,
		onCancel,
		...overrides,
	});
	return { model, onSelect, onResume, onCancel };
}

describe("DirectoryPickerModel", () => {
	it("lists use, parent, pins and folders in that order", () => {
		const { model } = create();
		expect(model.rows.map(row => row.kind)).toEqual(["use", "parent", "pin", "dir", "dir"]);
		expect(model.rows.map(row => row.label)).toEqual(["Use this folder", "..", "zed", "alpha/", "beta/"]);
		expect(model.visibleRows).toEqual(model.rows.slice());
	});

	it("navigates into a folder and back up to the roots screen", () => {
		const { model } = create();
		model.navigate("/work");
		model.move(3);
		expect(model.selectedRow?.entry.path).toBe("/work/alpha");
		model.activate();
		expect(model.current).toBe("/work/alpha");

		model.goUp();
		expect(model.current).toBe("/work");
		model.goUp();
		expect(model.current).toBe("/");
		model.goUp();
		expect(model.current).toBeNull();
	});

	it("opens the POSIX root as a selectable level", () => {
		const { model, onSelect } = create();
		model.navigate("/");

		expect(model.listing.parent).toBeNull();
		expect(model.listing.selectable).toBe(true);
		expect(model.rows[0]?.kind).toBe("use");
		model.activate(0);
		expect(onSelect).toHaveBeenCalledWith("/");
	});

	it("keeps an unavailable pin visible but does not switch to it", () => {
		const { model, onSelect } = create({ source: fakeSource(["/pins/zed"]) });
		model.move(2);

		expect(model.selectedRow?.kind).toBe("pin");
		expect(model.rows[2]?.description).toContain("Unavailable");
		model.activate();
		expect(onSelect).not.toHaveBeenCalled();
		expect(model.closed).toBe(false);
		expect(model.statusText).toContain("Unavailable");
	});

	it("filters rows and activates the filtered selection", () => {
		const { model, onSelect } = create();
		model.startFiltering("be");
		expect(model.visibleRows.map(row => row.label)).toEqual(["beta/"]);
		model.activate();
		expect(model.current).toBe("/work/beta");

		model.cancelFiltering();
		model.setFilter("");
		model.move(2);
		expect(model.selectedRow?.kind).toBe("pin");
		model.activate();
		expect(onSelect).toHaveBeenCalledWith("/pins/zed");
	});

	it("reports an already-current folder without selecting", () => {
		const { model, onSelect } = create();
		model.activate(0);
		expect(onSelect).not.toHaveBeenCalled();
		expect(model.statusText).toContain("Already in");
		expect(model.closed).toBe(false);
	});

	it("toggles the highlighted pin and refreshes the current level", async () => {
		const refresh = vi.fn(async () => {});
		const { model } = create({
			source: { ...fakeSource(), refresh },
		});
		model.move(2);
		await model.togglePin();
		expect(model.statusText).toContain("Unpinned /pins/zed");
		expect(model.listing.pins).toEqual([]);

		await model.refresh(false);
		expect(refresh).toHaveBeenCalledWith("/work", { force: true });
		expect(model.statusText).toBe("Refreshed");
	});

	it("closes on cancel and resume only once", () => {
		const { model, onCancel, onResume } = create();
		model.cancel();
		model.cancel();
		expect(onCancel).toHaveBeenCalledTimes(1);

		const resumed = create();
		resumed.model.move(2);
		resumed.model.resume("/pins/zed");
		resumed.model.cancel();
		expect(resumed.onResume).toHaveBeenCalledWith("/pins/zed");
		expect(resumed.onCancel).not.toHaveBeenCalled();
	});
});
