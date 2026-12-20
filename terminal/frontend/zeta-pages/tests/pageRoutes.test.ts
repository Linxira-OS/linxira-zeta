/**
 * The shared bundle maps its mount path to one of the page entries.
 * These are the URLs `zetacode serve` or the ADR-0101 alias can hand out.
 */
import { describe, expect, test } from "vitest";
import { pagePathFor, pageRouteFromPath } from "../pageRoutes";

describe("external page routes", () => {
	test("root and /home open Team Home; /team opens the Team graph", () => {
		expect(pageRouteFromPath("/")).toBe("home");
		expect(pageRouteFromPath("/home")).toBe("home");
		expect(pageRouteFromPath("/home/")).toBe("home");
		expect(pageRouteFromPath("/team")).toBe("team");
		expect(pageRouteFromPath("/team/")).toBe("team");
	});

	test("board keeps its own path", () => {
		expect(pageRouteFromPath("/board")).toBe("board");
		expect(pageRouteFromPath("/board/")).toBe("board");
	});

	test("rooms, IM, models and plugins keep their own paths", () => {
		expect(pageRouteFromPath("/rooms")).toBe("rooms");
		expect(pageRouteFromPath("/rooms/")).toBe("rooms");
		expect(pageRouteFromPath("/im")).toBe("im");
		expect(pageRouteFromPath("/im/")).toBe("im");
		expect(pageRouteFromPath("/models")).toBe("models");
		expect(pageRouteFromPath("/models/")).toBe("models");
		expect(pageRouteFromPath("/plugins")).toBe("plugins");
		expect(pageRouteFromPath("/plugins/")).toBe("plugins");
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
	});

	test("an unknown deep link falls back to Team Home, not a blank route", () => {
		expect(pageRouteFromPath("/settings")).toBe("home");
		expect(pageRouteFromPath("/zeta-pages/settings")).toBe("home");
	});
});

describe("page navigation paths", () => {
	test("a direct page mount pushes URLs the host serves", () => {
		expect(pagePathFor("home", "/")).toBe("/home");
		expect(pagePathFor("team", "/")).toBe("/team");
		expect(pagePathFor("rooms", "/team")).toBe("/rooms");
		expect(pagePathFor("im", "/team")).toBe("/zeta-pages/im");
		expect(pagePathFor("models", "/team")).toBe("/models");
		expect(pagePathFor("plugins", "/team")).toBe("/plugins");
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
	});
});
