#!/usr/bin/env bun
/**
 * Gate: one TUI component contract on all three sides (ADR-0207 D1/D10).
 *
 *  - the wire manifest (`packages/wire/src/tui-components.ts`) is the table;
 *  - the agent registry (`ui/components/registry.ts`) derives from it and
 *    names exactly one painter module per role under `ui/styles/components/`,
 *    each registering that role once and no other role;
 *  - the TSP mirror (`terminal/frontend/app/view/term/tsp/components.ts`)
 *    repeats the roles, kinds and states, and its classes exist in the host
 *    stylesheet;
 *  - no page registers a second look for these roles, and the retired
 *    `zeta.btn`/`zeta.app.ibtn`/`zeta.app.qbtn` roles have no call site left.
 *
 * Usage: bun scripts/check-tui-component-parity.ts
 */
import { readFileSync, readdirSync, statSync, type Stats } from "node:fs";
import { join, relative, resolve } from "node:path";
import { CARD_TOGGLE_ACTION as AGENT_CARD_TOGGLE } from "../packages/coding-agent/src/ui/components/actions";
import { COMPONENT_ROLES } from "../packages/coding-agent/src/ui/components/registry";
import { TUI_COMPONENTS, TUI_ON_SUFFIX } from "../packages/wire/src/tui-components";
import { TSP_COMPONENTS, TSP_ON_SUFFIX } from "../terminal/frontend/app/view/term/tsp/components";

/** What a gate run reports. */
export interface ParityOutcome {
	readonly summary: string;
	readonly errors: readonly string[];
	readonly exitCode: number;
}

/** Roles removed by ADR-0207 D1: a single occurrence is a failure. */
const RETIRED_ROLES = ["zeta.btn", "zeta.app.ibtn", "zeta.app.qbtn"] as const;

/** Source trees a retired role may not survive in. */
const RETIRED_SCOPES = ["packages/coding-agent/src", "terminal/frontend/app"] as const;

/** Extensions the retired-role scan reads. */
const SOURCE_EXTENSIONS = [".ts", ".tsx", ".css"] as const;

/** Every file under `directory` with one of `extensions`. */
function walkSources(directory: string, extensions: readonly string[]): string[] {
	const out: string[] = [];
	const visit = (path: string): void => {
		let stat: Stats;
		try {
			stat = statSync(path);
		} catch {
			return;
		}
		if (stat.isDirectory()) {
			for (const entry of readdirSync(path)) visit(join(path, entry));
			return;
		}
		if (extensions.some(extension => path.endsWith(extension))) out.push(path);
	};
	visit(directory);
	return out;
}

/** A literal as a regular expression body. */
function literal(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Compare the manifest, the agent registry and the TSP mirror under `root`. */
export function checkComponentParity(root: string): ParityOutcome {
	const errors: string[] = [];

	const manifestRoles = TUI_COMPONENTS.map(component => component.role);
	const registryRoles = COMPONENT_ROLES.map(component => component.role);
	const tspRoles = TSP_COMPONENTS.map(component => component.role);

	if (new Set(manifestRoles).size !== manifestRoles.length) errors.push("wire manifest repeats a role");
	for (const role of manifestRoles)
		if (!role.startsWith("zeta.ui.")) errors.push(`wire manifest role outside zeta.ui.*: ${role}`);
	if (manifestRoles.join(",") !== registryRoles.join(",")) {
		errors.push(`agent registry roles differ from the manifest: ${registryRoles.join(", ")}`);
	}

	const componentRows = new Map(TUI_COMPONENTS.map(component => [component.role, component]));
	for (const row of TSP_COMPONENTS) {
		const spec = componentRows.get(row.role);
		if (!spec) {
			errors.push(`TSP mirror has a role the manifest does not: ${row.role}`);
			continue;
		}
		if (spec.kind !== row.kind) errors.push(`${row.role}: TSP kind ${row.kind}, manifest ${spec.kind}`);
		if (spec.states.join(",") !== row.states.join(","))
			errors.push(`${row.role}: TSP states differ from the manifest`);
	}
	for (const role of manifestRoles) {
		if (!tspRoles.includes(role)) errors.push(`TSP mirror is missing the role: ${role}`);
	}

	const stylesheet = join(root, "terminal/frontend/app/view/term/tsp/renderer.css");
	let css = "";
	try {
		css = readFileSync(stylesheet, "utf8");
	} catch {
		errors.push("missing terminal/frontend/app/view/term/tsp/renderer.css");
	}
	for (const row of TSP_COMPONENTS) {
		if (!new RegExp(`\\.${literal(row.className)}[\\s,{:]`).test(css))
			errors.push(`TSP stylesheet does not style .${row.className}`);
	}

	const componentsDir = resolve(root, "packages/coding-agent/src/ui/styles/components");
	for (const entry of COMPONENT_ROLES) {
		const file = join(root, "packages/coding-agent/src/ui/styles", `${entry.painter}.ts`);
		let source: string;
		try {
			source = readFileSync(file, "utf8");
		} catch {
			errors.push(`missing role painter module: ${entry.painter}.ts`);
			continue;
		}
		const registrations = source.match(/defineRolePainter\(/g)?.length ?? 0;
		if (registrations !== 1) errors.push(`${entry.painter}.ts registers ${registrations} role painters, expected 1`);
		if (!source.includes(`defineRolePainter("${entry.kind}", "${entry.role}"`))
			errors.push(`${entry.painter}.ts does not register ${entry.kind}|${entry.role}`);
	}
	if (TUI_ON_SUFFIX !== TSP_ON_SUFFIX)
		errors.push("the on-state role suffix differs between the manifest and the TSP mirror");
	// The core painter cannot be imported here: its module chain builds the native addon.
	const coreCard = readFileSync(join(root, "packages/tui/src/term/painters/card.ts"), "utf8");
	const coreToggle = /export const CARD_TOGGLE_ACTION = "([^"]+)"/.exec(coreCard)?.[1];
	if (coreToggle === undefined) errors.push("the core card painter no longer exports CARD_TOGGLE_ACTION");
	else if (AGENT_CARD_TOGGLE !== coreToggle)
		errors.push(`card toggle action differs: actions.ts ${AGENT_CARD_TOGGLE}, painter ${coreToggle}`);

	for (const scope of RETIRED_SCOPES) {
		const files = walkSources(join(root, scope), SOURCE_EXTENSIONS);
		if (files.length === 0) errors.push(`${scope}: no sources scanned (scope is broken)`);
		for (const file of files) {
			const source = readFileSync(file, "utf8");
			for (const role of RETIRED_ROLES) {
				if (source.includes(role)) errors.push(`${relative(root, file)}: retired role ${role}`);
			}
		}
	}

	for (const file of walkSources(join(root, "packages/coding-agent/src"), [".ts", ".tsx"])) {
		if (resolve(file).startsWith(componentsDir)) continue;
		const source = readFileSync(file, "utf8");
		for (const spec of TUI_COMPONENTS) {
			const pattern = new RegExp(`defineRolePainter\\(\\s*"${spec.kind}"\\s*,\\s*"${literal(spec.role)}"`);
			if (pattern.test(source)) errors.push(`${relative(root, file)}: page-level painter for ${spec.role}`);
		}
	}

	return {
		summary: `manifest roles: ${manifestRoles.length}, registry painters: ${COMPONENT_ROLES.length}, TSP roles: ${tspRoles.length}, failures: ${errors.length}`,
		errors,
		exitCode: errors.length === 0 ? 0 : 1,
	};
}

if (import.meta.main) {
	const outcome = checkComponentParity(resolve(import.meta.dir, ".."));
	for (const error of outcome.errors) console.error(`- ${error}`);
	console.log(outcome.summary);
	process.exit(outcome.exitCode);
}
