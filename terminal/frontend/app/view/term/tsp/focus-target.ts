// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import type { TspHostSnapshot } from "./host";

/** An element an ancestor hides from interaction (`hidden`, `inert`, `aria-hidden`). */
const HIDDEN_ANCESTOR = "[hidden], [inert], [aria-hidden='true']";

/** A real editable control inside a TSP field. */
const FIELD_CONTROL = ':is(textarea, input):not([readonly], [disabled]), [contenteditable="true"], [tabindex="0"]';

/** A control that cannot take typed text even though it can hold focus. */
const READONLY_CONTROL = "input[readonly], textarea[readonly], input:disabled, textarea:disabled";

/** Whether `element` is painted, editable and not inside a hidden/non-interactive surface. */
export function isFocusTarget(element: Element | null | undefined): element is HTMLElement {
	if (!element) return false;
	const candidate = element as HTMLElement;
	if (typeof candidate.getClientRects !== "function" || candidate.getClientRects().length === 0) return false;
	// A readonly input keeps its box and can still be `document.activeElement`
	// (a field the wire disabled after it had focus). It cannot take text, so it
	// must not count as "the user is typing here" over a live editable field.
	if (typeof candidate.matches === "function" && candidate.matches(READONLY_CONTROL)) return false;
	return typeof candidate.closest !== "function" || candidate.closest(HIDDEN_ANCESTOR) === null;
}

/**
 * The panes a user can see. A pane that is `display:none` still matches
 * `:not([hidden])` but has no client rects; the first such pane must not win
 * over the visible pane that follows it.
 */
function visiblePanes(host: HTMLElement): HTMLElement[] {
	if (typeof host.querySelectorAll !== "function") return [];
	return Array.from(host.querySelectorAll<HTMLElement>(".tsp-pane-surface:not([hidden])")).filter(pane => {
		const candidate: Element = pane;
		if (isFocusTarget(candidate)) return true;
		const editable = candidate.querySelector<HTMLElement>(FIELD_CONTROL);
		return editable !== null && isFocusTarget(editable);
	});
}

/** The visible TSP field with `id` in `scope`, preferring its editable control. */
function fieldTarget(scope: ParentNode, id: string): HTMLElement | null {
	const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : null;
	if (escaped !== null) {
		const found = scope.querySelector<HTMLElement>(`[data-tsp-id="${escaped}"] ${FIELD_CONTROL}`);
		if (found) return found;
	}
	for (const field of scope.querySelectorAll<HTMLElement>("[data-tsp-id]")) {
		if (field.dataset.tspId !== id && field.getAttribute("data-tsp-id") !== id) continue;
		const control = field.querySelector<HTMLElement>(FIELD_CONTROL);
		if (control) return control;
	}
	return null;
}

export interface FocusTargetChoice {
	readonly host: HTMLElement;
	readonly snapshot: Pick<TspHostSnapshot, "activeSurfaceId" | "surfaces">;
	readonly activeElement?: Element | null;
	/**
	 * Also move focus when a visible control already holds it: a restore after
	 * the terminal took focus back asks the field to reclaim the caret.
	 */
	readonly restoreField?: boolean;
	/**
	 * Nothing in the page can take focus (a disposed/stale host or a pane
	 * without a described control). Called once per check so the caller can
	 * warn without logging on every keystroke.
	 */
	readonly onNoFocusTarget?: () => void;
}

/**
 * The element `focusInput` should focus, or null when the visible control
 * already holds focus.
 *
 * The active element may still sit inside a pane that is now hidden: an
 * unfocused tab keeps its DOM, and a surface removed from the visible list
 * leaves its field as `document.activeElement`. Treating that as "the user
 * is typing here" would keep every later keystroke out of the visible page,
 * so visibility is part of the check. The wire `focusedId` is likewise only
 * used when it resolves inside the visible pane; otherwise the pane's first
 * editable field (the page's own composer or input) takes it.
 */
export function chooseFocusTarget(choice: FocusTargetChoice): HTMLElement | null {
	const { host, snapshot, activeElement, restoreField = false, onNoFocusTarget } = choice;
	if (
		!restoreField &&
		activeElement &&
		activeElement !== host &&
		host.contains(activeElement) &&
		isFocusTarget(activeElement)
	)
		return null;
	const panes = visiblePanes(host);
	// A painted pane without a described control (a stale page that kept its
	// box) must not win over the visible pane that has the editable field.
	const pane =
		panes.find(candidate => {
			const editable = candidate.querySelector<HTMLElement>(FIELD_CONTROL);
			return editable !== null && isFocusTarget(editable);
		}) ?? panes[0];
	if (!pane) {
		if (isFocusTarget(host)) return host;
		onNoFocusTarget?.();
		return null;
	}
	const surface =
		snapshot.surfaces.find(item => item.id === snapshot.activeSurfaceId) ??
		snapshot.surfaces.find(item => !item.kept);
	const wired = surface?.focusedId ? fieldTarget(pane, surface.focusedId) : null;
	const editable = (wired && isFocusTarget(wired) ? wired : null) ?? pane.querySelector<HTMLElement>(FIELD_CONTROL);
	if (editable && isFocusTarget(editable)) return editable;
	const root = pane.querySelector<HTMLElement>(".tsp-surface");
	if (root && isFocusTarget(root)) return root;
	if (isFocusTarget(pane)) return pane;
	if (isFocusTarget(host)) return host;
	onNoFocusTarget?.();
	return null;
}
