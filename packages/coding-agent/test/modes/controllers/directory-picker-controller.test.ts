/**
 * `/cd` wiring: the selector controller loads pins/source, mounts the overlay
 * in the editor area, and routes the result through the `/move` relocation.
 */
import { afterEach, describe, expect, it, vi } from "bun:test";
import type { JSXNode } from "@linxiraos/pi-tui";
import type {
	DirectoryPickerListing,
	DirectoryPickerSource,
} from "@linxiraos/zeta/modes/view-model/overlays/directory-picker";
import { SelectorController } from "@linxiraos/zeta/modes/controllers/selector-controller";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";
import * as directoryPickerSourceModule from "../../../src/modes/directory-picker-source";
import * as directoryPickerModule from "../../../src/ui/overlays/pickers/directory-picker";
import type { DirectoryPickerOverlayProps } from "../../../src/ui/overlays/pickers/directory-picker";

type OverlayOptionsLike = { onClose?: () => void };

const source: DirectoryPickerSource = {
	list(directory: string | null): DirectoryPickerListing {
		return {
			current: directory,
			parent: directory === null ? null : "/",
			rootsKind: "mounts",
			roots: directory === null ? [{ name: "/", path: "/" }] : [],
			pins: [],
			directories: [],
			selectable: directory !== null,
		};
	},
	async togglePin() {
		return true;
	},
};

function setup(streaming = false) {
	const mounted = Promise.withResolvers<void>();
	let props: DirectoryPickerOverlayProps | undefined;
	let onClose: (() => void) | undefined;
	const close = vi.fn(() => onClose?.());
	vi.spyOn(directoryPickerSourceModule, "loadDirectoryPickerSource").mockResolvedValue(source);
	vi.spyOn(directoryPickerModule, "DirectoryPickerOverlay").mockImplementation(overlayProps => {
		props = overlayProps;
		return [] as unknown as JSXNode;
	});
	const showEditorAreaDialog = vi.fn((factory: () => JSXNode, options?: OverlayOptionsLike) => {
		onClose = options?.onClose;
		factory();
		mounted.resolve();
		return { node: {}, closed: false, close };
	});
	const ctx = {
		session: { isStreaming: streaming },
		sessionManager: { getCwd: () => "/work" },
		handleMoveCommand: vi.fn(async () => {}),
		showWarning: vi.fn(),
		showError: vi.fn(),
		showEditorAreaDialog,
	} as unknown as InteractiveModeContext;
	const controller = new SelectorController(ctx);
	return { controller, ctx, mounted: mounted.promise, props: () => props, close, showEditorAreaDialog };
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("SelectorController.showDirectoryPicker", () => {
	it("mounts the overlay in the editor area and moves on selection", async () => {
		const { controller, ctx, mounted, props, close } = setup();
		const run = controller.showDirectoryPicker();
		await mounted;
		const overlay = props();
		if (!overlay) throw new Error("directory picker was not mounted");
		expect(overlay.initialPath).toBe("/work");
		overlay.onSelect("/work/beta");
		await run;
		expect(close).toHaveBeenCalledTimes(1);
		expect(ctx.handleMoveCommand).toHaveBeenCalledWith("/work/beta", { allowCreate: false });
	});

	it("cancels without moving", async () => {
		const { controller, ctx, mounted, props } = setup();
		const run = controller.showDirectoryPicker();
		await mounted;
		props()?.onCancel();
		await run;
		expect(ctx.handleMoveCommand).not.toHaveBeenCalled();
	});

	it("opens the resume picker scoped to the highlighted folder", async () => {
		const { controller, ctx, mounted, props } = setup();
		const resume = vi.spyOn(controller, "showSessionSelector").mockResolvedValue();
		const run = controller.showDirectoryPicker();
		await mounted;
		props()?.onResume("/pins/zed");
		await run;
		expect(resume).toHaveBeenCalledWith(undefined, { workspacePath: "/pins/zed" });
		expect(ctx.handleMoveCommand).not.toHaveBeenCalled();
	});

	it("refuses while the session is streaming", async () => {
		const { controller, ctx, showEditorAreaDialog } = setup(true);
		await controller.showDirectoryPicker();
		expect(ctx.showWarning).toHaveBeenCalledTimes(1);
		expect(showEditorAreaDialog).not.toHaveBeenCalled();
	});
});
