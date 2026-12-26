/** @jsxImportSource @linxiraos/pi-tui */
/** Views the extension UI controller mounts that need markup of their own. */
import type { JSXNode, UiNode } from "@linxiraos/pi-tui";
import { OVERLAY_CLOSE_ACTION } from "../../ui/components/actions";
import { EscCloseButton } from "../../ui/overlays/panels/common";
import "../../ui/styles/overlays/bare-sheet";
import { SESSION_PAGE } from "./selector-views";

/** The one top-right close every extension sheet carries. */
const screen = (key: string, view: UiNode): JSXNode => (
	<col key={key} gap="none">
		<row key="extension-close" align="center" role="zeta.ui.actions">
			<spacer grow={1} />
			<EscCloseButton act={OVERLAY_CLOSE_ACTION} />
		</row>
		<col key="extension-body" grow={1} gap="none">
			{view}
		</col>
	</col>
);

/**
 * An extension's `custom` view as an overlay: docked to the bottom, or centered on the whole
 * screen; the terminal adds no frame around what the view draws.
 * Tern gets a view that is an `overlay` of its own as the sheet it declares, a fullscreen
 * view as a page, and any other in a modal sheet at the bottom edge.
 */
export function extensionOverlay(view: UiNode, fullscreen: boolean, native: boolean, onClose?: () => void): JSXNode {
	const onKey = onClose === undefined ? undefined : (key: { readonly id: string }): boolean => {
		if (key.id !== "escape") return false;
		onClose();
		return true;
	};
	if (!native) {
		// The view draws its own look: no frame, the screen's width, at the bottom edge.
		return fullscreen ? (
			<overlay key="extension" size="full" role="zeta.sheet.bare" closeAction={OVERLAY_CLOSE_ACTION} onKey={onKey}>
				{screen("extension-screen", view)}
			</overlay>
		) : (
			<overlay
				key="extension"
				anchor="bottom"
				role="zeta.sheet.bare"
				term={{ width: "full" }}
				closeAction={OVERLAY_CLOSE_ACTION}
				onKey={onKey}
			>
				{screen("extension-screen", view)}
			</overlay>
		);
	}
	if (view.kind === "overlay") return view;
	if (fullscreen) {
		const page = onClose ? { ...SESSION_PAGE, onClose } : SESSION_PAGE;
		return (
			<overlay
				key="extension"
				size="full"
				role="zeta.app.screen"
				page={page}
				closeAction={OVERLAY_CLOSE_ACTION}
				onKey={onKey}
			>
				{screen("extension-screen", view)}
			</overlay>
		);
	}
	return (
		<overlay
			key="extension"
			anchor="bottom"
			size="lg"
			modal
			closeAction={OVERLAY_CLOSE_ACTION}
			onKey={onKey}
		>
			{screen("extension-screen", view)}
		</overlay>
	);
}
