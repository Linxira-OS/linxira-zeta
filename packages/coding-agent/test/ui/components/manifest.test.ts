/**
 * The agent side of the component contract (ADR-0207 D1): the registry
 * covers every wire manifest entry, exactly one role painter is registered
 * per role, no page registers a second look for these roles, and the
 * canonical card action matches the core painter's.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import { TUI_COMPONENTS, TUI_ON_SUFFIX } from "@linxiraos/pi-wire";
import { rolePainterRegistrations } from "@linxiraos/pi-tui/term/paint";
import { CARD_TOGGLE_ACTION } from "../../../src/ui/components/actions";
import { COMPONENT_ROLES } from "../../../src/ui/components/registry";
import "../../../src/ui/styles/components";

const SRC = resolve(import.meta.dir, "../../../src");
const COMPONENTS_DIR = resolve(SRC, "ui/styles/components");

/** Every file under `directory` ending in `.ts`/`.tsx`. */
function sources(directory: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(directory)) {
		const path = join(directory, entry);
		if (statSync(path).isDirectory()) {
			out.push(...sources(path));
			continue;
		}
		if (path.endsWith(".ts") || path.endsWith(".tsx")) out.push(path);
	}
	return out;
}

describe("component registry", () => {
	test("covers every manifest entry with one painter module each", () => {
		expect(COMPONENT_ROLES.map(entry => entry.id)).toEqual(TUI_COMPONENTS.map(entry => entry.id));
		expect(COMPONENT_ROLES.map(entry => entry.role)).toEqual(TUI_COMPONENTS.map(entry => entry.role));
		expect(new Set(COMPONENT_ROLES.map(entry => entry.painter)).size).toBe(COMPONENT_ROLES.length);
		for (const entry of COMPONENT_ROLES) {
			const file = join(SRC, "ui/styles", `${entry.painter}.ts`);
			expect(readFileSync(file, "utf8")).toContain(`defineRolePainter("${entry.kind}", "${entry.role}"`);
		}
	});

	test("registers exactly one role painter per manifest role", () => {
		const registrations = rolePainterRegistrations();
		for (const spec of TUI_COMPONENTS) {
			const exact = registrations.get(`${spec.kind}|${spec.role}`) ?? 0;
			const prefixed = registrations.get(`${spec.kind}|${spec.role}.*`) ?? 0;
			expect(exact + prefixed).toBe(1);
			if (spec.id === "icon-button") expect(prefixed).toBe(1);
			else expect(prefixed).toBe(0);
		}
		const other = [...registrations.keys()].filter(key => {
			const [kind, role] = key.split("|");
			if (!role?.startsWith("zeta.ui.") || role === "zeta.ui.") return false;
			const base = role.endsWith(".*") ? role.slice(0, -2) : role;
			return !TUI_COMPONENTS.some(spec => spec.kind === kind && spec.role === base);
		});
		expect(other).toEqual([]);
	});

	test("no page defines a look for a shared role", () => {
		const offenders: string[] = [];
		for (const file of sources(SRC)) {
			if (resolve(file).startsWith(COMPONENTS_DIR)) continue;
			const source = readFileSync(file, "utf8");
			for (const spec of TUI_COMPONENTS) {
				if (source.includes(`defineRolePainter("${spec.kind}", "${spec.role}"`))
					offenders.push(relative(SRC, file));
			}
		}
		expect(offenders).toEqual([]);
	});

	test("the on-state suffix and the card action stay canonical", () => {
		expect(TUI_ON_SUFFIX).toBe(".set");
		expect(CARD_TOGGLE_ACTION).toBe("card.toggle");
		expect(new Set(COMPONENT_ROLES.map(entry => entry.role)).size).toBe(COMPONENT_ROLES.length);
	});
});
