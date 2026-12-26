// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * The TSP side of the shared component contract (ADR-0207 D1/D10).
 *
 * The terminal bundle cannot import the agent's manifest
 * (`packages/wire/src/tui-components.ts`) at runtime, so this module repeats
 * it as role → the DOM class and ARIA role the host gives that control.
 * `components.test.ts` reads the wire manifest as a file and fails when a
 * role, kind or state is missing here; the root
 * `scripts/check-tui-component-parity.ts` compares the same three copies.
 */

/** A control's kind, as the wire vocabulary names it. */
export type TspComponentKind = "button" | "buttons" | "card";

/** One mirrored component: its role and how the host draws it. */
export interface TspComponentMirror {
	/** The semantic role a guest node carries. */
	readonly role: string;
	readonly kind: TspComponentKind;
	/** The class every node of this role gets (in addition to its kind's class). */
	readonly className: string;
	/** The ARIA role of the control's element. */
	readonly ariaRole: "button" | "group" | "region";
	/** States the host's stylesheet draws. */
	readonly states: readonly string[];
}

/** `.set` is the `on` state's role suffix (`zeta.ui.icon.set`). */
export const TSP_ON_SUFFIX = ".set";

/**
 * Roles the renderer draws as layout exceptions, not as components of this
 * contract: compact activity rows and the ask card keep their own markup.
 */
export const TSP_LAYOUT_ROLES = ["zeta.compact", "zeta.activity", "zeta.ask.card"] as const;

/** The mirrored contract, in the wire manifest's order. */
export const TSP_COMPONENTS: readonly TspComponentMirror[] = [
	{
		role: "zeta.ui.button",
		kind: "button",
		className: "tsp-button",
		ariaRole: "button",
		states: ["idle", "hover", "focus", "pressed", "disabled", "busy", "on"],
	},
	{
		role: "zeta.ui.icon",
		kind: "button",
		className: "tsp-iconbtn",
		ariaRole: "button",
		states: ["idle", "hover", "focus", "pressed", "disabled", "on"],
	},
	{
		role: "zeta.ui.close",
		kind: "button",
		className: "tsp-dialog-close",
		ariaRole: "button",
		states: ["idle", "hover", "pressed", "disabled"],
	},
	{
		role: "zeta.ui.actions",
		kind: "buttons",
		className: "tsp-actionrow",
		ariaRole: "group",
		states: [],
	},
	{
		role: "zeta.ui.card",
		kind: "card",
		className: "tsp-card",
		ariaRole: "region",
		states: ["idle", "header-hover", "collapsed", "expanded", "selected"],
	},
];

/** The mirror entry a role names (a toggle's `.set` role reads as its base). */
export function tspComponent(role: unknown): TspComponentMirror | undefined {
	if (typeof role !== "string") return undefined;
	const base = role.endsWith(TSP_ON_SUFFIX) ? role.slice(0, -TSP_ON_SUFFIX.length) : role;
	return TSP_COMPONENTS.find(component => component.role === base);
}
