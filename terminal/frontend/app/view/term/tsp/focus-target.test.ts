// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { TspSurfaceSnapshot } from "./host";
import { chooseFocusTarget } from "./focus-target";

/** The little of Element/DOM the focus chooser reads, without a browser environment. */
class FakeElement {
	readonly attrs = new Map<string, string>();
	readonly queries = new Map<string, FakeElement | null>();
	readonly children: FakeElement[] = [];
	hidden = false;
	inert = false;
	ariaHidden = false;
	rects = 1;
	focused = false;

	constructor(readonly parent: FakeElement | null = null) {
		parent?.children.push(this);
	}

	getClientRects(): DOMRect[] {
		return Array.from({ length: this.rects }, () => ({}) as DOMRect);
	}

	closest(selector: string): FakeElement | null {
		for (let element: FakeElement | null = this; element; element = element.parent) {
			if (element.hidden && selector.includes("[hidden]")) return element;
			if (element.inert && selector.includes("[inert]")) return element;
			if (element.ariaHidden && selector.includes("[aria-hidden")) return element;
		}
		return null;
	}

	contains(other: FakeElement): boolean {
		for (let element: FakeElement | null = other; element; element = element.parent) {
			if (element === this) return true;
		}
		return false;
	}

	querySelector(selector: string): FakeElement | null {
		return this.queries.get(selector) ?? null;
	}

	querySelectorAll(selector: string): FakeElement[] {
		if (selector !== "[data-tsp-id]") return [];
		return this.children.filter(element => element.attrs.has("data-tsp-id"));
	}

	get dataset(): { tspId: string | undefined } {
		return { tspId: this.attrs.get("data-tsp-id") };
	}

	getAttribute(name: string): string | null {
		return this.attrs.get(name) ?? null;
	}

	focus(): void {
		this.focused = true;
	}
}

/** A pane whose first editable field and surface root are known without parsing selectors. */
class FakePane extends FakeElement {
	field: FakeField | undefined;

	override querySelector(selector: string): FakeElement | null {
		if (selector === ".tsp-surface") return this.queries.get(selector) ?? null;
		if (selector.includes("textarea")) return this.field?.editable ?? null;
		return super.querySelector(selector);
	}
}

/** A TSP field wrapper whose control is a known fake element. */
class FakeField extends FakeElement {
	readonly editable: FakeElement;

	constructor(parent: FakeElement, id: string) {
		super(parent);
		if (parent instanceof FakePane) parent.field = this;
		this.attrs.set("data-tsp-id", id);
		this.editable = new FakeElement(this);
	}

	override querySelector(selector: string): FakeElement | null {
		if (selector.includes("textarea")) return this.editable;
		return super.querySelector(selector);
	}
}

function element<T extends FakeElement>(fake: T): HTMLElement {
	return fake as unknown as HTMLElement;
}

function snapshot(focusedId: string | null) {
	const surface: TspSurfaceSnapshot = {
		id: "s:1",
		rootId: "s:1",
		mode: "inline",
		seq: 0,
		focusedId,
		nodes: new Map(),
		revision: 0,
		suspended: false,
		kept: false,
	};
	return { activeSurfaceId: "s:1", surfaces: [surface] };
}

describe("chooseFocusTarget", () => {
	it("leaves focus alone when a visible control already owns it", () => {
		const host = new FakeElement();
		const pane = new FakePane(host);
		host.queries.set(".tsp-pane-surface:not([hidden])", pane);
		const field = new FakeField(pane, "composer");
		const target = chooseFocusTarget({
			host: element(host),
			snapshot: snapshot("composer"),
			activeElement: element(field.editable),
		});
		expect(target).toBeNull();
	});

	it("routes focus to the visible editable field when the active element sits in a hidden pane", () => {
		const host = new FakeElement();
		const visible = new FakePane(host);
		host.queries.set(".tsp-pane-surface:not([hidden])", visible);
		const visibleField = new FakeField(visible, "composer");
		const hidden = new FakePane(host);
		hidden.hidden = true;
		hidden.rects = 0;
		const hiddenField = new FakeField(hidden, "old-page");
		// The wire still names the hidden page's field; it must not win over the
		// visible pane's editable field.
		const target = chooseFocusTarget({
			host: element(host),
			snapshot: snapshot("old-page"),
			activeElement: element(hiddenField.editable),
		});
		expect(target).toBe(element(visibleField.editable));
	});

	it("restores the wire field in the visible pane even when a visible control has focus", () => {
		const host = new FakeElement();
		const pane = new FakePane(host);
		host.queries.set(".tsp-pane-surface:not([hidden])", pane);
		const field = new FakeField(pane, "composer");
		const target = chooseFocusTarget({
			host: element(host),
			snapshot: snapshot("composer"),
			activeElement: element(field.editable),
			restoreField: true,
		});
		expect(target).toBe(element(field.editable));
	});
});
