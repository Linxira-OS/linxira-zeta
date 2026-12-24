/**
 * The shared bundle maps its mount path to one of the page entries.
 * These are the URLs `zetacode serve` or the ADR-0101 alias can hand out.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
	PAGE_DEFINITIONS,
	STATS_NAV_LINK,
	pageDefinition,
	pageOwner,
	pagePathFor,
	pageRouteFromPath,
} from "../pageRoutes";

describe("external page routes", () => {
	test("root and /home open Team Home; /team opens the Team graph", () => {
		expect(pageRouteFromPath("/")).toBe("home");
		expect(pageRouteFromPath("/home")).toBe("home");
		expect(pageRouteFromPath("/home/")).toBe("home");
		expect(pageRouteFromPath("/team")).toBe("team");
		expect(pageRouteFromPath("/team/")).toBe("team");
	});

	test("resume keeps its own direct path under every mount", () => {
		expect(pageRouteFromPath("/resume")).toBe("resume");
		expect(pageRouteFromPath("/resume/")).toBe("resume");
		expect(pageRouteFromPath("/pages/resume")).toBe("resume");
		expect(pageRouteFromPath("/pages/resume/")).toBe("resume");
		expect(pageRouteFromPath("/zeta-pages/resume")).toBe("resume");
		expect(pageRouteFromPath("/zeta-pages/resume/")).toBe("resume");
		expect(pagePathFor("resume", "/")).toBe("/resume");
		expect(pagePathFor("resume", "/pages/team")).toBe("/pages/resume");
		expect(pagePathFor("resume", "/zeta-pages/team")).toBe("/zeta-pages/resume");
		expect(pageDefinition("resume").owner).toBe("sessions");
		expect(pageDefinition("resume").group).toBe("team");
	});

	test("board keeps its own path", () => {
		expect(pageRouteFromPath("/board")).toBe("board");
		expect(pageRouteFromPath("/board/")).toBe("board");
	});

	test("rooms, IM, models, plugins, settings and remote hosts keep their own paths", () => {
		expect(pageRouteFromPath("/rooms")).toBe("rooms");
		expect(pageRouteFromPath("/rooms/")).toBe("rooms");
		expect(pageRouteFromPath("/im")).toBe("im");
		expect(pageRouteFromPath("/im/")).toBe("im");
		expect(pageRouteFromPath("/models")).toBe("models");
		expect(pageRouteFromPath("/models/")).toBe("models");
		expect(pageRouteFromPath("/plugins")).toBe("plugins");
		expect(pageRouteFromPath("/plugins/")).toBe("plugins");
		expect(pageRouteFromPath("/settings")).toBe("settings");
		expect(pageRouteFromPath("/settings/")).toBe("settings");
		expect(pageRouteFromPath("/remote")).toBe("remote");
		expect(pageRouteFromPath("/remote/")).toBe("remote");
	});

	test("the mounted and alias prefixes resolve to the same pages", () => {
		expect(pageRouteFromPath("/zeta-pages/home")).toBe("home");
		expect(pageRouteFromPath("/zeta-pages/team")).toBe("team");
		expect(pageRouteFromPath("/zeta-pages/rooms")).toBe("rooms");
		expect(pageRouteFromPath("/zeta-pages/im")).toBe("im");
		expect(pageRouteFromPath("/zeta-pages/im/")).toBe("im");
		expect(pageRouteFromPath("/pages/home")).toBe("home");
		expect(pageRouteFromPath("/pages/team")).toBe("team");
		expect(pageRouteFromPath("/pages/rooms")).toBe("rooms");
		expect(pageRouteFromPath("/pages/im")).toBe("im");
		expect(pageRouteFromPath("/pages/models")).toBe("models");
		expect(pageRouteFromPath("/zeta-pages/models/")).toBe("models");
		expect(pageRouteFromPath("/zeta-pages/board")).toBe("board");
		expect(pageRouteFromPath("/pages/board/")).toBe("board");
		expect(pageRouteFromPath("/pages/plugins")).toBe("plugins");
		expect(pageRouteFromPath("/pages/plugins/")).toBe("plugins");
		expect(pageRouteFromPath("/zeta-pages/plugins")).toBe("plugins");
		expect(pageRouteFromPath("/zeta-pages/plugins/")).toBe("plugins");
		expect(pageRouteFromPath("/pages/settings")).toBe("settings");
		expect(pageRouteFromPath("/pages/settings/")).toBe("settings");
		expect(pageRouteFromPath("/zeta-pages/settings")).toBe("settings");
		expect(pageRouteFromPath("/zeta-pages/settings/")).toBe("settings");
		expect(pageRouteFromPath("/pages/remote")).toBe("remote");
		expect(pageRouteFromPath("/pages/remote/")).toBe("remote");
		expect(pageRouteFromPath("/zeta-pages/remote")).toBe("remote");
		expect(pageRouteFromPath("/zeta-pages/remote/")).toBe("remote");
	});

	test("an unknown deep link falls back to Team Home, not a blank route", () => {
		expect(pageRouteFromPath("/not-a-page")).toBe("home");
		expect(pageRouteFromPath("/zeta-pages/not-a-page")).toBe("home");
	});
});

describe("page navigation paths", () => {
	test("a direct page mount pushes URLs the host serves", () => {
		expect(pagePathFor("home", "/")).toBe("/home");
		expect(pagePathFor("team", "/")).toBe("/team");
		expect(pagePathFor("rooms", "/team")).toBe("/rooms");
		expect(pagePathFor("im", "/team")).toBe("/im");
		expect(pagePathFor("models", "/team")).toBe("/models");
		expect(pagePathFor("plugins", "/team")).toBe("/plugins");
		expect(pagePathFor("settings", "/team")).toBe("/settings");
		expect(pagePathFor("remote", "/team")).toBe("/remote");
		expect(pagePathFor("remote", "/pages/team")).toBe("/pages/remote");
		expect(pagePathFor("remote", "/zeta-pages/team")).toBe("/zeta-pages/remote");
	});

	test("navigation keeps the /pages or /zeta-pages mount", () => {
		expect(pagePathFor("team", "/pages/rooms")).toBe("/pages/team");
		expect(pagePathFor("home", "/pages/rooms")).toBe("/pages/home");
		expect(pagePathFor("im", "/pages/rooms")).toBe("/pages/im");
		expect(pagePathFor("home", "/zeta-pages/im")).toBe("/zeta-pages/home");
		expect(pagePathFor("rooms", "/zeta-pages/im")).toBe("/zeta-pages/rooms");
		expect(pagePathFor("models", "/pages/rooms")).toBe("/pages/models");
		expect(pagePathFor("models", "/zeta-pages/team")).toBe("/zeta-pages/models");
		expect(pagePathFor("board", "/pages/team")).toBe("/pages/board");
		expect(pagePathFor("board", "/zeta-pages/team")).toBe("/zeta-pages/board");
		expect(pagePathFor("board", "/team")).toBe("/board");
		expect(pagePathFor("plugins", "/pages/team")).toBe("/pages/plugins");
		expect(pagePathFor("plugins", "/zeta-pages/team")).toBe("/zeta-pages/plugins");
		expect(pagePathFor("plugins", "/team")).toBe("/plugins");
		expect(pagePathFor("settings", "/pages/team")).toBe("/pages/settings");
		expect(pagePathFor("settings", "/zeta-pages/team")).toBe("/zeta-pages/settings");
		expect(pagePathFor("settings", "/settings/")).toBe("/settings");
	});
});

describe("page ownership and navigation model", () => {
	test("every page has one owner, one direct path and a bilingual label", () => {
		expect(PAGE_DEFINITIONS.map(definition => definition.route)).toEqual([
			"home",
			"resume",
			"team",
			"rooms",
			"im",
			"models",
			"board",
			"plugins",
			"settings",
			"remote",
		]);
		expect(new Set(PAGE_DEFINITIONS.map(definition => definition.route)).size).toBe(PAGE_DEFINITIONS.length);
		for (const definition of PAGE_DEFINITIONS) {
			expect(definition.owner.length).toBeGreaterThan(0);
			expect(definition.path).toBe(`/${definition.route}`);
			expect(definition.host).toBe("serve");
			expect(definition.label.zh.length).toBeGreaterThan(0);
			expect(definition.label.en.length).toBeGreaterThan(0);
			expect(pageDefinition(definition.route)).toBe(definition);
			expect(pageOwner(definition.route)).toBe(definition.owner);
			expect(definition.group === "team" || definition.group === "workspace").toBe(true);
		}
	});

	test("navigation label keys resolve in both English and Chinese dictionaries", () => {
		const dictionary = readFileSync(fileURLToPath(new URL("../../i18n/index.ts", import.meta.url)), "utf8");
		const zhStart = dictionary.indexOf("export const zhCN: Messages = {");
		const localeStart = dictionary.indexOf("export type Locale");
		const en = dictionary.slice(dictionary.indexOf("export const en = {"), zhStart);
		const zh = dictionary.slice(zhStart, localeStart);
		for (const definition of PAGE_DEFINITIONS) {
			const key = definition.label.key;
			if (!key) continue;
			expect(en).toContain(`"${key}":`);
			expect(zh).toContain(`"${key}":`);
		}
		expect(STATS_NAV_LINK.href).toBe("/stats/");
		expect(STATS_NAV_LINK.label.zh).toBe("统计");
		expect(STATS_NAV_LINK.label.en).toBe("Stats");
		expect(en).toContain(`"${STATS_NAV_LINK.label.key}":`);
		expect(zh).toContain(`"${STATS_NAV_LINK.label.key}":`);
	});

	test("every page declares its Serve host requirement, owner and bilingual label", () => {
		expect(PAGE_DEFINITIONS.every(definition => definition.host === "serve" && definition.requiresHost)).toBe(true);
		expect(Object.fromEntries(PAGE_DEFINITIONS.map(definition => [definition.route, definition.owner]))).toEqual({
			home: "team",
			resume: "sessions",
			team: "team",
			rooms: "rooms",
			im: "im",
			board: "board",
			models: "models",
			plugins: "plugins",
			settings: "settings",
			remote: "remote",
		});
		for (const definition of PAGE_DEFINITIONS) {
			expect(definition.label.zh.trim().length).toBeGreaterThan(0);
			expect(definition.label.en.trim().length).toBeGreaterThan(0);
		}
	});

	test("routes, aliases and direct paths agree with the server surface manifest", () => {
		const serverSource = readFileSync(
			fileURLToPath(new URL("../../../../packages/coding-agent/src/server/pages-web-app.ts", import.meta.url)),
			"utf8",
		);
		const manifestBlock = serverSource.match(/export const PAGES_SURFACE_MANIFEST = \[([\s\S]*?)\] as const;/u)?.[1];
		expect(manifestBlock).toBeDefined();
		const serverEntries = [...(manifestBlock ?? "").matchAll(/\{\s*id:\s*"([^"]+)",\s*path:\s*"([^"]+)"\s*\}/gu)].map(
			match => ({ id: match[1]!, path: match[2]! }),
		);
		expect(serverEntries.length).toBeGreaterThan(0);
		expect(serverEntries.length).toBe(PAGE_DEFINITIONS.length);
		expect(PAGE_DEFINITIONS.map(definition => ({ id: definition.route, path: definition.path }))).toEqual(
			serverEntries,
		);
		const clientByRoute = new Map(PAGE_DEFINITIONS.map(definition => [definition.route, definition]));
		expect(new Set(serverEntries.map(entry => entry.id)).size).toBe(serverEntries.length);
		for (const entry of serverEntries) {
			const definition = clientByRoute.get(entry.id as (typeof PAGE_DEFINITIONS)[number]["route"]);
			expect(definition, `missing client page definition for server manifest entry ${entry.id}`).toBeDefined();
			expect(definition?.path).toBe(entry.path);
			expect(definition?.requiresHost).toBe(true);
			expect(definition?.host).toBe("serve");
			// Every server alias/direct entry resolves to the same client route.
			for (const alias of [
				entry.path,
				`${entry.path}/`,
				`/pages/${entry.id}`,
				`/pages/${entry.id}/`,
				`/zeta-pages/${entry.id}`,
				`/zeta-pages/${entry.id}/`,
			]) {
				expect(pageRouteFromPath(alias), `${alias} should resolve to ${entry.id}`).toBe(entry.id);
			}
			expect(pagePathFor(entry.id as (typeof PAGE_DEFINITIONS)[number]["route"], entry.path)).toBe(entry.path);
			expect(pagePathFor(entry.id as (typeof PAGE_DEFINITIONS)[number]["route"], `/pages/${entry.id}/`)).toBe(
				`/pages${entry.path}`,
			);
			expect(pagePathFor(entry.id as (typeof PAGE_DEFINITIONS)[number]["route"], `/zeta-pages/${entry.id}`)).toBe(
				`/zeta-pages${entry.path}`,
			);
		}
		expect(pageRouteFromPath("/")).toBe("home");
		expect(pageRouteFromPath("/pages")).toBe("home");
		expect(pageRouteFromPath("/zeta-pages")).toBe("home");
	});

	test("App navigation points the Stats link at the same-origin /stats/ surface", () => {
		const appSource = readFileSync(fileURLToPath(new URL("../App.tsx", import.meta.url)), "utf8");
		expect(appSource).toContain("STATS_NAV_LINK.href");
		expect(appSource).toMatch(/aria-label=\{t\(STATS_NAV_LINK\.label\.key\)\}/u);
		expect(appSource).toContain("SessionTabStrip");
	});
});
