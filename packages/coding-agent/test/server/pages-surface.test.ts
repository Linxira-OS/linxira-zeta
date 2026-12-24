/**
 * Route mapping for the scoped external pages: the board is a first-class
 * entry at `/pages/board/`, `/board` and the mounted bundle alias, and the
 * serve identity advertises it.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PAGE_NAMES, pageUrlFromIdentity } from "../../src/cli/pages-cli";
import { classifyRequest } from "../../src/server/zeta-server";
import { registerServeInstanceUrls, serveIdentity } from "../../src/server/web-gateway/identity";
import {
	PAGES_CSP,
	PAGES_SURFACE_MANIFEST,
	pagesSurfacePath,
	resolvePagesDir,
	resolvePagesSurfacePath,
} from "../../src/server/pages-web-app";

const previousPagesDir = process.env.ZETA_PAGES_DIR;
const tempDirs: string[] = [];

function pagesBundle(contents: string | undefined): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-pages-surface-"));
	tempDirs.push(dir);
	if (contents !== undefined) fs.writeFileSync(path.join(dir, "index.html"), contents, "utf8");
	process.env.ZETA_PAGES_DIR = dir;
	return dir;
}

function request(pathname: string): Request {
	return new Request(`http://127.0.0.1:43143${pathname}`);
}

afterEach(() => {
	registerServeInstanceUrls(null);
	if (previousPagesDir === undefined) delete process.env.ZETA_PAGES_DIR;
	else process.env.ZETA_PAGES_DIR = previousPagesDir;
});

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("resolvePagesSurfacePath", () => {
	test("maps every resume entry and alias to the resume client route", () => {
		expect(resolvePagesSurfacePath("/pages/resume/")).toBe("/resume");
		expect(resolvePagesSurfacePath("/pages/resume")).toBe("/resume");
		expect(resolvePagesSurfacePath("/resume")).toBe("/resume");
		expect(resolvePagesSurfacePath("/resume/")).toBe("/resume");
		expect(resolvePagesSurfacePath("/zeta-pages/resume")).toBe("/resume");
		expect(resolvePagesSurfacePath("/zeta-pages/resume/")).toBe("/resume");
	});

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
		expect(resolvePagesSurfacePath("/settings")).toBe("/settings");
	});

	test("maps every settings entry and alias to the settings client route", () => {
		expect(resolvePagesSurfacePath("/pages/settings/")).toBe("/settings");
		expect(resolvePagesSurfacePath("/pages/settings")).toBe("/settings");
		expect(resolvePagesSurfacePath("/settings")).toBe("/settings");
		expect(resolvePagesSurfacePath("/settings/")).toBe("/settings");
		expect(resolvePagesSurfacePath("/zeta-pages/settings")).toBe("/settings");
		expect(resolvePagesSurfacePath("/zeta-pages/settings/")).toBe("/settings");
	});

	test("maps every plugins entry and alias to the plugins client route", () => {
		expect(resolvePagesSurfacePath("/pages/plugins/")).toBe("/plugins");
		expect(resolvePagesSurfacePath("/pages/plugins")).toBe("/plugins");
		expect(resolvePagesSurfacePath("/plugins")).toBe("/plugins");
		expect(resolvePagesSurfacePath("/plugins/")).toBe("/plugins");
		expect(resolvePagesSurfacePath("/zeta-pages/plugins")).toBe("/plugins");
		expect(resolvePagesSurfacePath("/zeta-pages/plugins/")).toBe("/plugins");
	});
});

describe("classifyRequest page entries", () => {
	test("the pages CSP permits same-origin Stats frames and connections", () => {
		expect(PAGES_CSP).toContain("frame-src 'self'");
		expect(PAGES_CSP).toContain("connect-src 'self'");
	});

	test("the board and the other direct entries stay on the pages surface", () => {
		expect(classifyRequest(request("/pages/board/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/board"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/zeta-pages/board"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/pages/board/"), true, false)).toEqual({ type: "unavailable" });
		expect(classifyRequest(request("/home"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/team"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/pages/plugins/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/plugins"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/zeta-pages/plugins"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/settings"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/settings/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/pages/settings/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/zeta-pages/settings"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/settings"), true, false)).toEqual({ type: "unavailable" });
		expect(classifyRequest(request("/resume"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/pages/resume/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/zeta-pages/resume"), true, true)).toEqual({ type: "pages-static" });
	});

	test("the pages host owns /health and /api/v1/* ahead of the gateway", () => {
		expect(classifyRequest(request("/health"), true, true)).toEqual({ type: "pages" });
		expect(classifyRequest(request("/api/v1/bootstrap"), true, true)).toEqual({ type: "pages" });
		expect(classifyRequest(request("/api/v1/query"), true, true)).toEqual({ type: "pages" });
		expect(classifyRequest(request("/api/v1/query"), false, false)).toEqual({ type: "pages" });
		expect(classifyRequest(request("/api/agents"), false, true)).toEqual({ type: "unavailable" });
	});
});

describe("serve identity and the pages command", () => {
	test("advertises pages only when the bundle exists", () => {
		registerServeInstanceUrls({
			webUrl: "http://127.0.0.1:43143",
			statsUrl: "http://127.0.0.1:43147",
			gatewayUrl: "http://127.0.0.1:43143",
		});
		pagesBundle("<!doctype html><title>pages</title>");
		expect(resolvePagesDir()).not.toBeNull();
		expect(serveIdentity().pages?.home).toBe("http://127.0.0.1:43143/pages/home/");
		expect(serveIdentity().pages?.board).toBe("http://127.0.0.1:43143/pages/board/");
		expect(serveIdentity().pages?.models).toBe("http://127.0.0.1:43143/pages/models/");
		expect(serveIdentity().pages?.plugins).toBe("http://127.0.0.1:43143/pages/plugins/");
		expect(serveIdentity().pages?.settings).toBe("http://127.0.0.1:43143/pages/settings/");
		expect(serveIdentity().pages?.resume).toBe("http://127.0.0.1:43143/pages/resume/");

		pagesBundle(undefined);
		expect(resolvePagesDir()).toBeNull();
		const identity = serveIdentity();
		expect(identity.webUrl).toBe("http://127.0.0.1:43143");
		expect(identity.pages).toBeUndefined();
	});

	test("identity and PAGE_NAMES agree with the canonical page surface manifest", () => {
		registerServeInstanceUrls({
			webUrl: "http://127.0.0.1:43143",
			statsUrl: "http://127.0.0.1:43147",
			gatewayUrl: "http://127.0.0.1:43143",
		});
		pagesBundle("<!doctype html><title>pages</title>");
		const pages = serveIdentity().pages;
		expect(pages).toBeDefined();
		const ids = PAGES_SURFACE_MANIFEST.map(entry => entry.id);
		expect(ids).toEqual([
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
		expect(new Set(ids).size).toBe(ids.length);
		expect([...PAGE_NAMES].sort()).toEqual([...ids].sort());
		expect(Object.keys(pages ?? {}).sort()).toEqual([...ids].sort());
		for (const entry of PAGES_SURFACE_MANIFEST) {
			expect(entry.path).toBe(`/${entry.id}`);
			expect(pages?.[entry.id]).toBe(`http://127.0.0.1:43143${pagesSurfacePath(entry.id)}`);
			expect(resolvePagesSurfacePath(`/pages/${entry.id}`)).toBe(entry.path);
			expect(resolvePagesSurfacePath(`/pages/${entry.id}/`)).toBe(entry.path);
			expect(resolvePagesSurfacePath(`/zeta-pages/${entry.id}`)).toBe(entry.path);
			expect(resolvePagesSurfacePath(`/zeta-pages/${entry.id}/`)).toBe(entry.path);
			expect(resolvePagesSurfacePath(entry.path)).toBe(entry.path);
			expect(resolvePagesSurfacePath(`${entry.path}/`)).toBe(entry.path);
			expect(resolvePagesSurfacePath("/")).toBe("/home");
		}
	});

	test("PAGE_NAMES carries board, models, plugins, settings and remote, and the command resolves advertised and fallback URLs", () => {
		expect(PAGE_NAMES).toContain("home");
		expect(PAGE_NAMES).toContain("resume");
		expect(PAGE_NAMES).toContain("models");
		expect(PAGE_NAMES).toContain("board");
		expect(PAGE_NAMES).toContain("plugins");
		expect(PAGE_NAMES).toContain("settings");
		expect(PAGE_NAMES).toContain("remote");
		const identity = {
			app: "zeta",
			version: "0.0.0",
			pid: 1,
			startedAt: new Date().toISOString(),
			webUrl: "http://127.0.0.1:43143/",
			pages: {
				resume: "http://127.0.0.1:43143/pages/resume/",
				team: "",
				rooms: "",
				im: "",
				models: "http://127.0.0.1:43143/pages/models/",
				board: "http://127.0.0.1:43143/pages/board/",
				plugins: "http://127.0.0.1:43143/pages/plugins/",
				settings: "http://127.0.0.1:43143/pages/settings/",
				remote: "http://127.0.0.1:43143/pages/remote/",
			},
		};
		expect(pageUrlFromIdentity(identity, "models")).toBe("http://127.0.0.1:43143/pages/models/");
		expect(pageUrlFromIdentity(identity, "board")).toBe("http://127.0.0.1:43143/pages/board/");
		expect(pageUrlFromIdentity(identity, "plugins")).toBe("http://127.0.0.1:43143/pages/plugins/");
		expect(pageUrlFromIdentity(identity, "settings")).toBe("http://127.0.0.1:43143/pages/settings/");
		expect(pageUrlFromIdentity(identity, "remote")).toBe("http://127.0.0.1:43143/pages/remote/");
		const fallback = { ...identity, pages: undefined };
		expect(pageUrlFromIdentity(fallback, "models")).toBe("http://127.0.0.1:43143/pages/models/");
		expect(pageUrlFromIdentity(fallback, "board")).toBe("http://127.0.0.1:43143/pages/board/");
		expect(pageUrlFromIdentity(fallback, "plugins")).toBe("http://127.0.0.1:43143/pages/plugins/");
		expect(pageUrlFromIdentity(fallback, "settings")).toBe("http://127.0.0.1:43143/pages/settings/");
		expect(pageUrlFromIdentity(fallback, "remote")).toBe("http://127.0.0.1:43143/pages/remote/");
	});
});
