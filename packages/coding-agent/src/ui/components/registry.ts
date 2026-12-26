/**
 * The agent side of the shared component contract (ADR-0207 D1): each wire
 * manifest entry with the single module under `ui/styles/components/` that
 * owns its role painter. `ui/styles/components/index.ts` imports those
 * modules for their registration side effect; the manifest test and
 * `scripts/check-tui-component-parity.ts` assert one painter per role and no
 * page-level look for these roles.
 */
import { TUI_COMPONENTS, type TuiComponentId, type TuiComponentSpec } from "@linxiraos/pi-wire";

/** The one role-painter module of each component, relative to `ui/styles/`. */
const PAINTER_MODULES: Readonly<Record<TuiComponentId, string>> = {
	button: "components/button",
	"icon-button": "components/icon-button",
	close: "components/close",
	"action-row": "components/action-row",
	card: "components/card",
};

/** A manifest entry plus where its only look lives. */
export interface ComponentRole extends TuiComponentSpec {
	/** Module (relative to `ui/styles/`, without `.ts`) registering the role painter. */
	readonly painter: string;
}

/** The registry, derived from the wire manifest so a role cannot go missing. */
export const COMPONENT_ROLES: readonly ComponentRole[] = TUI_COMPONENTS.map(spec => ({
	...spec,
	painter: PAINTER_MODULES[spec.id],
}));
