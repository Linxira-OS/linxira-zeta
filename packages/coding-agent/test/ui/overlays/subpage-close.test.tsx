/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Subpage close (ADR-0207 D9): one `overlay.close` route in the overlay stack,
 * the update sheet's close action, and the workdir menu's close/escape path.
 */
import { describe, expect, test } from "bun:test";
import { createRoot, type JSXNode, resolveChildren, type UiEvent, type UiNode } from "@linxiraos/pi-tui";
import type { KeyEvent } from "@linxiraos/pi-tui";
import { WorkdirMenuOverlay } from "../../../src/ui/overlays/pickers/workdir-menu";
import { UPDATE_PAGE_SHEET } from "../../../src/ui/overlays/panels/update-page";
import { Overlays } from "../../../src/ui/shell/overlays";

const closeEvent = (act: string): Extract<UiEvent, { type: "action" }> => ({
	type: "action",
	key: "",
	act,
	mods: [],
});

const escapeKey: KeyEvent = { id: "escape", kind: "press", raw: "\x1b", ctrl: false, alt: false, shift: false, meta: false } as KeyEvent;

function mount(node: JSXNode): UiNode {
	return createRoot(dispose => {
		try {
			return resolveChildren(node)()[0] as UiNode;
		} finally {
			dispose;
		}
	});
}

describe("subpage close", () => {
	test("the overlay stack closes every overlay on overlay.close and keeps page actions", () => {
		const overlays = new Overlays({ focused: () => null, focus: () => {}, fallback: () => null });
		const acts: string[] = [];
		let closed = 0;
		const handle = overlays.show(
			() => (
				<overlay key="page" closeAction="overlay.close" onAction={act => acts.push(act)}>
					<text key="body" text="body" />
				</overlay>
			),
			{ onClose: () => closed++ },
		);
		handle.node.handlers.onAction!("overlay.close", closeEvent("overlay.close"));
		expect(handle.closed).toBe(true);
		expect(closed).toBe(1);
		expect(acts).toEqual([]);

		const other = overlays.show(
			() => (
				<overlay key="page" onAction={act => acts.push(act)}>
					<text key="body" text="body" />
				</overlay>
			),
		);
		other.node.handlers.onAction!("keep", closeEvent("keep"));
		expect(other.closed).toBe(false);
		expect(acts).toEqual(["keep"]);
	});

	test("the update sheet is host-closed through the one action", () => {
		expect(UPDATE_PAGE_SHEET.closeAction).toBe("overlay.close");
		expect(UPDATE_PAGE_SHEET.modal).toBe(true);
	});

	test("the workdir menu closes on its glyph, overlay.close and Escape", () => {
		let cancelled = 0;
		const node = mount(
			WorkdirMenuOverlay({
				data: { cwd: "/work/project", quick: [], recent: [] },
				onCopyPath: () => {},
				onReveal: () => {},
				onSwitch: () => {},
				onSelectDirectory: () => {},
				onCancel: () => cancelled++,
			}),
		);
		expect(node.kind).toBe("overlay");
		expect(node.props().closeAction).toBe("overlay.close");
		node.handlers.onAction!("overlay.close", closeEvent("overlay.close"));
		expect(cancelled).toBe(1);

		const viaEscape = mount(
			WorkdirMenuOverlay({
				data: { cwd: "/work/project", quick: [], recent: [] },
				onCopyPath: () => {},
				onReveal: () => {},
				onSwitch: () => {},
				onSelectDirectory: () => {},
				onCancel: () => cancelled++,
			}),
		);
		expect(viaEscape.handlers.onKey!(escapeKey)).toBe(true);
		expect(cancelled).toBe(2);
	});
});
