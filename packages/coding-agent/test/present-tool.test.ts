import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { removeWithRetries } from "@linxiraos/pi-utils";
import { Settings } from "@linxiraos/zeta/config/settings";
import {
	PresentTool,
	PRESENT_CSP,
	PRESENT_MAX_HTML_CHARS,
	presentCardTsp,
	presentFilename,
	validatePresentHtml,
} from "@linxiraos/zeta/tools/present";
import { resolveBuiltinToolPlan, type ToolSession } from "@linxiraos/zeta/tools";
import { BUILTIN_TOOL_HELP } from "@linxiraos/zeta/tools/builtin-names";

let tempRoot: string;

beforeEach(async () => {
	tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-present-"));
});

afterEach(async () => {
	await removeWithRetries(tempRoot);
});

function toolSession(settings: Settings): ToolSession {
	return {
		cwd: tempRoot,
		hasUI: false,
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		settings,
		getArtifactsDir: () => path.join(tempRoot, "artifacts"),
		getSessionId: () => "session-1",
	};
}

describe("present tool availability", () => {
	test("is absent by default and appears only when present.enabled is on", async () => {
		expect(BUILTIN_TOOL_HELP.present.defaultState).toBe("off");
		expect((await resolveBuiltinToolPlan(toolSession(Settings.isolated()))).isAllowed("present")).toBe(false);
		const enabled = Settings.isolated({ "present.enabled": true });
		expect((await resolveBuiltinToolPlan(toolSession(enabled))).isAllowed("present")).toBe(true);
	});

	test("direct execution refuses when the setting is off", async () => {
		const tool = new PresentTool(toolSession(Settings.isolated()));
		await expect(
			tool.execute("c1", { title: "Audit", html: "<!doctype html><html><body>ok</body></html>" }),
		).rejects.toThrow("present is disabled");
	});
});

describe("present HTML and filename validation", () => {
	test("rejects executable, embedded, and external resource content", () => {
		const bad = [
			"<!doctype html><html><head><script>alert(1)</script></head></html>",
			"<html><body><iframe src='https://x'></iframe></body></html>",
			"<html><body onclick='x()'>hi</body></html>",
			"<html><head><link rel='stylesheet' href='https://cdn.example/x.css'></head></html>",
			"<html><head><style>@import 'https://cdn.example/x.css';</style></head></html>",
			"<html><body style='background:url(https://cdn.example/x.png)'>x</body></html>",
			"<html><body><img src='data:text/html;base64,PHNjcmlwdD4='></body></html>",
			"<html><body><a href='https://example.com'>x</a></body></html>",
			"<html><body><a href='#ok'>ok</a></body></html>".replace("#ok", "javascript:alert(1)"),
			"<html><head><meta http-equiv='refresh' content='0;url=https://x'></head></html>",
			'<html><body><a href="#ok">ok</a><a href="https://example.com">second</a></body></html>',
			'<html><body><img src="data:image/png;base64,AAAA"><img src="https://example.com/x.png"></body></html>',
			'<html><head><style>.x{background:url("data:image/png;base64,AAAA")} .y{background:url("https://x/y.png")}</style></head></html>',
			// A namespace prefix must not hide a script tag from the gate.
			"<html><body><svg:script>alert(1)</svg:script></body></html>",
			// <foreignObject> is the documented way to smuggle live HTML into SVG.
			"<html><body><svg><foreignObject><body>x</body></foreignObject></svg></body></html>",
			"<html><frameset><frame src='https://x'></frameset></html>",
			"<html><body><object data='https://x'></object></body></html>",
			"<html><body><embed src='https://x'></body></html>",
			"<html><body><svg><use href='https://evil.example/x.svg#a'/></svg></body></html>",
			"<html><body><svg><image href='//evil.example/x.png'/></svg></body></html>",
			"<html><head><style>@font-face{src:url(https://evil.example/f.woff)}</style></head></html>",
			"<html><body><a href='mailto:report'>m</a></body></html>",
		];
		for (const html of bad) {
			expect(() => validatePresentHtml(html), html).toThrow();
		}
	});

	test("accepts self-contained inline CSS/SVG, anchors, data images, and injects the CSP", () => {
		const html = validatePresentHtml(
			'<!doctype html><html><head><style>body{color:red}</style></head><body><a href="#findings">Findings</a><svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg><img alt="x" src="data:image/png;base64,AAAA"></body></html>',
		);
		expect(html).toContain(PRESENT_CSP);
		expect(html).toContain("Findings");
		expect(validatePresentHtml("<div>plain</div>")).toContain(PRESENT_CSP);
		const spoofed = validatePresentHtml(
			'<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"></head><body>content-security-policy</body></html>',
		);
		expect(spoofed).toContain(PRESENT_CSP);
	});

	test("keeps filenames within a safe lowercase basename", () => {
		expect(presentFilename("Release Audit 2026", undefined)).toBe("release-audit-2026.html");
		expect(presentFilename("x", "my-report.html")).toBe("my-report.html");
		expect(() => presentFilename("x", "../escape.html")).toThrow();
		expect(() => presentFilename("x", "Report.HTML")).toThrow();
		expect(() => presentFilename("x", "a/b.html")).toThrow();
		expect(() => presentFilename("x", "a/../b.html")).toThrow();
		expect(() => presentFilename("x", "..%2f.html")).toThrow();
		expect(() => presentFilename("x", "\\\\server\\share\\x.html")).toThrow();
		expect(() => presentFilename("x", "x.html\\")).toThrow();
		expect(() => presentFilename("x", "")).toThrow();
	});

	test("rejects an oversized or empty document before anything is written", () => {
		expect(() => validatePresentHtml("")).toThrow();
		const oversize = `<div>${"x".repeat(PRESENT_MAX_HTML_CHARS)}</div>`;
		expect(() => validatePresentHtml(oversize)).toThrow(/character limit/);
		// Exactly at the limit still passes, so the cap is off-by-one free.
		const atLimit = "x".repeat(PRESENT_MAX_HTML_CHARS);
		expect(validatePresentHtml(atLimit)).toContain(PRESENT_CSP);
	});

	test("the disabled tool is absent from help and the resolved plan", async () => {
		const plan = await resolveBuiltinToolPlan(toolSession(Settings.isolated()));
		expect(plan.isAllowed("present")).toBe(false);
		expect(BUILTIN_TOOL_HELP.present.defaultState).toBe("off");
	});
});

describe("present modes", () => {
	test("defaults to the present.mode setting and lets the call override it", async () => {
		const tool = new PresentTool(
			toolSession(Settings.isolated({ "present.enabled": true, "present.mode": "review" })),
		);
		const fromSetting = await tool.execute("c1", {
			title: "Launch Review",
			html: "<!doctype html><html><body>ok</body></html>",
		});
		expect(fromSetting.details?.card.mode).toBe("review");

		const explicit = await tool.execute("c2", {
			title: "Launch Comparison",
			mode: "comparison",
			html: "<!doctype html><html><body>ok</body></html>",
		});
		expect(explicit.details?.card.mode).toBe("comparison");
		expect(explicit.content[0]?.type === "text" ? explicit.content[0].text : "").toContain("comparison");
	});

	test("defaults to audit when present.mode is unset", async () => {
		const tool = new PresentTool(toolSession(Settings.isolated({ "present.enabled": true })));
		const result = await tool.execute("c1", {
			title: "Full Audit",
			html: "<!doctype html><html><body>ok</body></html>",
		});
		expect(result.details?.card.mode).toBe("audit");
	});

	test("rejects a mode outside the six-name enum", async () => {
		const tool = new PresentTool(toolSession(Settings.isolated({ "present.enabled": true })));
		await expect(
			tool.execute("c1", {
				title: "x",
				html: "<!doctype html><html><body>ok</body></html>",
				mode: "dashboard" as never,
			}),
		).rejects.toThrow(/mode must be one of/);
	});

	test("keeps the disabled tool refusing even with a mode", async () => {
		const tool = new PresentTool(toolSession(Settings.isolated({ "present.mode": "status" })));
		await expect(
			tool.execute("c1", { title: "x", mode: "status", html: "<!doctype html><html><body>ok</body></html>" }),
		).rejects.toThrow("present is disabled");
	});

	test("the prompt and the html-report skill document every mode", async () => {
		const prompt = await fs.readFile(
			path.join(import.meta.dir, "..", "src", "prompts", "tools", "present.md"),
			"utf8",
		);
		const skill = await fs.readFile(
			path.join(import.meta.dir, "..", "..", "..", "skills", "official", "html-report", "SKILL.md"),
			"utf8",
		);
		for (const mode of ["audit", "status", "roadmap", "comparison", "review", "handoff"]) {
			expect(prompt).toContain(`\`${mode}\``);
			expect(skill).toContain(`\`${mode}\``);
		}
	});
});

describe("present artifact writing", () => {
	test("writes under local:// and returns a sandboxed card", async () => {
		const settings = Settings.isolated({ "present.enabled": true });
		const tool = new PresentTool(toolSession(settings));
		const result = await tool.execute("c1", {
			title: "Status Report",
			summary: "Everything green.",
			html: "<!doctype html><html><head><title>x</title></head><body><h1>Report</h1></body></html>",
		});
		const card = result.details?.card;
		expect(card).toBeDefined();
		expect(card!.url).toBe("local://status-report.html");
		expect(card!.sandboxed).toBe(true);
		expect(card!.size).toBeGreaterThan(0);
		expect(card!.path.startsWith(path.join(tempRoot, "artifacts", "local"))).toBe(true);
		const written = await fs.readFile(card!.path, "utf8");
		expect(written).toContain(PRESENT_CSP);
		expect(written).toContain("<h1>Report</h1>");
		expect(result.content[0]?.type === "text" ? result.content[0].text : "").toContain("local://status-report.html");
		expect(card!.reportPath).toBe("/api/sessions/session-1/artifacts/status-report.html?format=report");

		// A host that knows its gateway origin gets the sandboxed report pane;
		// without one the card stays a Markdown summary.
		const tsp = presentCardTsp(card!, "http://127.0.0.1:4399");
		expect(tsp.children).toMatchObject([
			{
				kind: "web",
				props: { url: "http://127.0.0.1:4399/api/sessions/session-1/artifacts/status-report.html?format=report" },
			},
			{ kind: "md" },
		]);
		expect((presentCardTsp(card!).children as unknown[]).length).toBe(1);
	});
});
