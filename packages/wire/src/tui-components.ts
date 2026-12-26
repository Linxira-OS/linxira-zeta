/**
 * The semantic component contract both surfaces share (ADR-0207 D1): the
 * five controls every screen draws, one role each, with the variants, states
 * and input each supports.
 *
 * The agent registry (`packages/coding-agent/src/ui/components/registry.ts`),
 * its single painter per role (`ui/styles/components/`) and the TSP mirror
 * (`terminal/frontend/app/view/term/tsp/components.ts`) repeat this table
 * because no workspace may import another's source. The mirrors' tests and
 * `scripts/check-tui-component-parity.ts` keep the copies equal; a renderer
 * may recognize a role, but a page may not invent a second look for one.
 */

/** The five components of the contract. */
export type TuiComponentId = "button" | "icon-button" | "close" | "action-row" | "card";

/** The TSP kind a component is built on. */
export type TuiComponentKind = "button" | "buttons" | "card";

/** What both surfaces need to know about one component. */
export interface TuiComponentSpec {
	/** Stable contract id (a manifest entry's key in the other copies). */
	readonly id: TuiComponentId;
	/** The semantic role a node of this component carries. */
	readonly role: string;
	/** The TSP kind the role is registered on. */
	readonly kind: TuiComponentKind;
	/** Looks the component ships; a page picks one, it never restyles the control. */
	readonly variants: readonly string[];
	/** States a painter must draw (an `on` toggle also has a `.set` role suffix). */
	readonly states: readonly string[];
	/** What a click runs: a fixed id, or how the page names the action. */
	readonly action: string;
	/** How the keyboard reaches the same action. */
	readonly keyboard: string;
	/** The part of the control the pointer acts on. */
	readonly pointer: string;
	/** What an icon-only control must name for assistive tech. */
	readonly aria: string;
}

/** Suffix of a toggle's `on` role (`zeta.ui.icon.set`). */
export const TUI_ON_SUFFIX = ".set";

/** The manifest. Order is the order of the contract table in ADR-0207. */
export const TUI_COMPONENTS = [
	{
		id: "button",
		role: "zeta.ui.button",
		kind: "button",
		variants: ["default", "primary", "quiet", "danger"],
		states: ["idle", "hover", "focus", "pressed", "disabled", "busy", "on"],
		action: "actions.click, else click",
		keyboard: "the page's key map runs the same action; `keys` shows the real binding",
		pointer: "left press inside the painter's hit",
		aria: "the visible label",
	},
	{
		id: "icon-button",
		role: "zeta.ui.icon",
		kind: "button",
		variants: ["quiet"],
		states: ["idle", "hover", "focus", "pressed", "disabled", "on"],
		action: "actions.click, else click",
		keyboard: "the page's key map runs the same action; `keys` shows the real binding",
		pointer: "left press on the glyph rect",
		aria: "`aria`, else `title`: an icon-only control always carries one",
	},
	{
		id: "close",
		role: "zeta.ui.close",
		kind: "button",
		variants: ["quiet"],
		states: ["idle", "hover", "pressed", "disabled"],
		action: "the page's cancel action (a sheet closes through `overlay.close`)",
		keyboard: "Escape always; `q` only where the page already allows it",
		pointer: "left press on the top-right cell",
		aria: "a close label",
	},
	{
		id: "action-row",
		role: "zeta.ui.actions",
		kind: "buttons",
		variants: ["joined", "split", "toolbar"],
		states: [],
		action: "per child: each button's own action",
		keyboard: "arrow keys only where the page already defines a cursor; no invented tab order",
		pointer: "per-child hits",
		aria: "`label`, when the group has one",
	},
	{
		id: "card",
		role: "zeta.ui.card",
		kind: "card",
		variants: ["framed", "bare"],
		states: ["idle", "header-hover", "collapsed", "expanded", "selected"],
		action: "card.toggle on the header (a fold), never on the body",
		keyboard: "the page's fold key and Ctrl+O; no focus ring on the body",
		pointer: "header only; the body never intercepts selection",
		aria: "the head text",
	},
] as const satisfies readonly TuiComponentSpec[];
