/**
 * Route mapping for the scoped external pages: the board is a first-class
 * entry at `/pages/board/`, `/board` and the mounted bundle alias, and the
 * serve identity advertises it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { PAGE_NAMES, pageUrlFromIdentity } from "../../src/cli/pages-cli";
import { classifyRequest } from "../../src/server/zeta-server";
import { registerServeInstanceUrls, serveIdentity } from "../../src/server/web-gateway/identity";
import { resolvePagesSurfacePath } from "../../src/server/pages-web-app";

function request(pathname: string): Request {
	return new Request(`http://127.0.0.1:43143${pathname}`);
}

afterEach(() => registerServeInstanceUrls(null));

describe("resolvePagesSurfacePath", () => {
	test("maps every board entry and alias to the board client route", () => {
		expect(resolvePagesSurfacePath("/pages/board/")).toBe("/board");
		expect(resolvePagesSurfacePath("/pages/board")).toBe("/board");
		expect(resolvePagesSurfacePath("/board")).toBe("/board");
		expect(resolvePagesSurfacePath("/board/")).toBe("/board");
		expect(resolvePagesSurfacePath("/zeta-pages/board")).toBe("/board");
	});

	test("keeps the existing entries and asset mounts", () => {
		expect(resolvePagesSurfacePath("/pages/home/")).toBe("/home");
		expect(resolvePagesSurfacePath("/home")).toBe("/home");
		expect(resolvePagesSurfacePath("/pages/team/")).toBe("/team");
		expect(resolvePagesSurfacePath("/pages/rooms/")).toBe("/rooms");
		expect(resolvePagesSurfacePath("/pages/im/")).toBe("/im");
		expect(resolvePagesSurfacePath("/pages/models/")).toBe("/models");
		expect(resolvePagesSurfacePath("/pages/assets/app.js")).toBe("/assets/app.js");
		expect(resolvePagesSurfacePath("/zeta-pages/assets/app.js")).toBe("/assets/app.js");
		expect(resolvePagesSurfacePath("/")).toBe("/home");
		expect(resolvePagesSurfacePath("/settings")).toBeNull();
	});
});

describe("classifyRequest page entries", () => {
	test("the board and the other direct entries stay on the pages surface", () => {
		expect(classifyRequest(request("/pages/board/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/board"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/zeta-pages/board"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/pages/board/"), true, false)).toEqual({ type: "unavailable" });
		expect(classifyRequest(request("/home"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/team"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/settings"), true, true)).toEqual({ type: "unavailable" });
	});
});

describe("serve identity and the pages command", () => {
	test("advertises the home and board page URLs", () => {
		registerServeInstanceUrls({
			webUrl: "http://127.0.0.1:43143",
			statsUrl: "http://127.0.0.1:43147",
			gatewayUrl: "http://127.0.0.1:43143",
		});
		expect(serveIdentity().pages?.home).toBe("http://127.0.0.1:43143/pages/home/");
		expect(serveIdentity().pages?.board).toBe("http://127.0.0.1:43143/pages/board/");
	});

	test("PAGE_NAMES carries board and the command resolves advertised and fallback URLs", () => {
		expect(PAGE_NAMES).toContain("home");
		expect(PAGE_NAMES).toContain("board");
		const identity = {
			app: "zeta",
			version: "0.0.0",
			pid: 1,
			startedAt: new Date().toISOString(),
			webUrl: "http://127.0.0.1:43143/",
			pages: { team: "", rooms: "", im: "", board: "http://127.0.0.1:43143/pages/board/" },
		};
		expect(pageUrlFromIdentity(identity, "board")).toBe("http://127.0.0.1:43143/pages/board/");
		const fallback = { ...identity, pages: undefined };
		expect(pageUrlFromIdentity(fallback, "board")).toBe("http://127.0.0.1:43143/pages/board/");
	});
});
