// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * The TSP mirror must repeat the wire component manifest exactly (ADR-0207
 * D10). The terminal bundle never imports the agent's copy at runtime, so the
 * manifest is read as a file here; the root parity gate compares the same
 * three copies with imports.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TSP_COMPONENTS, TSP_LAYOUT_ROLES, TSP_ON_SUFFIX, tspComponent } from "./components";

const ROOT = new URL("../../../../../../", import.meta.url);
const MANIFEST = fileURLToPath(new URL("packages/wire/src/tui-components.ts", ROOT));
const STYLESHEET = fileURLToPath(new URL("./renderer.css", import.meta.url));

const source = readFileSync(MANIFEST, "utf8");
const css = readFileSync(STYLESHEET, "utf8");

/** The manifest's `role: "…", kind: "…"` pairs, in file order. */
function manifestPairs(): { role: string; kind: string }[] {
	const pairs: { role: string; kind: string }[] = [];
	for (const match of source.matchAll(/role:\s*"([^"]+)",\s*\n\s*kind:\s*"([^"]+)"/g)) {
		pairs.push({ role: match[1]!, kind: match[2]! });
	}
	return pairs;
}

describe("TSP component mirror", () => {
	it("carries every manifest role and kind", () => {
		const pairs = manifestPairs();
		expect(pairs.length).toBe(5);
		expect(TSP_COMPONENTS.map(component => ({ role: component.role, kind: component.kind }))).toEqual(pairs);
	});

	it("names one class per role and styles every class in the host sheet", () => {
		const classes = TSP_COMPONENTS.map(component => component.className);
		expect(new Set(classes).size).toBe(classes.length);
		for (const name of classes) {
			expect(name.startsWith("tsp-")).toBe(true);
			expect(css).toMatch(new RegExp(`\\.${name}[\\s,{:]`));
		}
	});

	it("gives each kind its ARIA role and resolves the on-state suffix", () => {
		const aria = { button: "button", buttons: "group", card: "region" } as const;
		for (const component of TSP_COMPONENTS) expect(component.ariaRole).toBe(aria[component.kind]);
		expect(tspComponent("zeta.ui.icon")?.role).toBe("zeta.ui.icon");
		expect(tspComponent("zeta.ui.icon.set")?.role).toBe("zeta.ui.icon");
		expect(tspComponent("zeta.ui.unknown")).toBeUndefined();
	});

	it("keeps a single close class for the host's one close control", () => {
		expect(TSP_COMPONENTS.filter(component => component.className === "tsp-dialog-close")).toHaveLength(1);
		expect(TSP_COMPONENTS.find(component => component.role === "zeta.ui.close")?.kind).toBe("button");
	});

	it("uses the manifest's on-state suffix and keeps layout roles out", () => {
		expect(/export const TUI_ON_SUFFIX = "([^"]+)"/.exec(source)?.[1]).toBe(TSP_ON_SUFFIX);
		for (const role of TSP_LAYOUT_ROLES) expect(tspComponent(role)).toBeUndefined();
	});
});
