/** plan-image — renders a markdown plan to PNG via headless Chromium, falls back to text. */

import { getProjectDir, logger, withTimeout } from "@linxiraos/pi-utils";
import type { Browser } from "puppeteer-core";
import { gracefulKillTreeOnce } from "../tools/browser/attach";
import { launchHeadlessBrowser, type LaunchHeadlessResult, removeUserDataDir } from "../tools/browser/launch";
import { forgetBrowserProcess, waitForBrowserProcessExit } from "../tools/browser/process-registry";

const HTML_TEMPLATE = [
	'<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>',
	"body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1a1a;background:#fff;padding:24px 32px;max-width:720px}",
	"h1{font-size:20px;border-bottom:1px solid #e0e0e0;padding-bottom:6px}",
	"h2{font-size:17px}",
	"pre,code{font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,Courier,monospace;font-size:13px}",
	"pre{background:#f5f5f5;padding:10px 14px;border-radius:5px;overflow-x:auto}",
	"code{background:#f0f0f0;padding:1px 4px;border-radius:3px}",
	"ul,ol{padding-left:20px}",
	"li{margin-bottom:2px}",
	".plan-content{padding:8px 0}",
	'</style><body><div class="plan-content">',
	"{{CONTENT}}",
	"</div></body></html>",
].join("");

/** Screenshot/page-render budget; a stuck Chromium falls back to text. */
const PLAN_SCREENSHOT_TIMEOUT_MS = 15_000;
/** Browser close budget before force-killing the process tree. */
const PLAN_CLOSE_TIMEOUT_MS = 5_000;

function esc(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function mdToHtml(md: string): string {
	let html = md
		.replace(/```(\w*)\n([\s\S]*?)```/g, (_, _lang, code) => `<pre><code>${esc(code.trim())}</code></pre>`)
		.replace(/`([^`]+)`/g, (_, code) => `<code>${esc(code)}</code>`)
		.replace(/^### (.+)$/gm, "<h3>$1</h3>")
		.replace(/^## (.+)$/gm, "<h2>$1</h2>")
		.replace(/^# (.+)$/gm, "<h1>$1</h1>")
		.replace(/^[-*] (.+)$/gm, "<li>$1</li>")
		.replace(/^\d+\.\s(.+)$/gm, "<li>$1</li>")
		.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
		.replace(/\*(.+?)\*/g, "<em>$1</em>")
		.replace(/\n\n/g, "</p><p>");
	html = html.replace(/^([^<\n].*)$/gm, "<p>$1</p>");
	html = html.replace(/((?:<li>.*<\/li>\n?)+)/g, "<ul>$1</ul>");
	return html;
}

export interface PlanImageResult {
	pngData: Uint8Array | null;
	markdown: string;
}

/** Test seam: override the browser launch/close budget or kill path without real Chromium. */
export interface PlanImageOptions {
	launch?: typeof launchHeadlessBrowser;
	screenshotTimeoutMs?: number;
	closeTimeoutMs?: number;
	kill?: (pid: number) => Promise<void>;
	projectDir?: string;
}

async function closePlanImageBrowser(
	browser: Browser,
	launched: LaunchHeadlessResult,
	options: PlanImageOptions,
): Promise<void> {
	const pid = launched.pid ?? launched.processRecord?.pid ?? browser.process()?.pid;
	const closeTimeoutMs = options.closeTimeoutMs ?? PLAN_CLOSE_TIMEOUT_MS;
	const kill = options.kill ?? ((targetPid: number) => gracefulKillTreeOnce(targetPid));
	try {
		await withTimeout(browser.close(), closeTimeoutMs, "Timed out closing plan-image browser");
	} catch (error) {
		logger.debug("Plan-image browser did not close cleanly; force-killing", {
			pid,
			error: error instanceof Error ? error.message : String(error),
		});
		if (pid !== undefined) await kill(pid).catch(() => undefined);
	} finally {
		if (launched.userDataDir) await removeUserDataDir(launched.userDataDir);
	}
	if (pid !== undefined && (await waitForBrowserProcessExit(pid))) {
		await forgetBrowserProcess(pid, launched.processRecord?.projectDir ?? options.projectDir);
	}
}

export async function renderPlanToPng(markdown: string, options: PlanImageOptions = {}): Promise<PlanImageResult> {
	const html = HTML_TEMPLATE.replace("{{CONTENT}}", mdToHtml(markdown));
	const launch = options.launch ?? launchHeadlessBrowser;
	const screenshotTimeoutMs = options.screenshotTimeoutMs ?? PLAN_SCREENSHOT_TIMEOUT_MS;

	let launched: LaunchHeadlessResult;
	try {
		launched = await launch({
			headless: true,
			args: ["--no-sandbox", "--disable-setuid-sandbox"],
			processKind: "plan-image",
			projectDir: options.projectDir ?? getProjectDir(),
		});
	} catch {
		logger.warn("Puppeteer launch failed (no Chromium binary?) — plan image degraded to text.");
		return { pngData: null, markdown };
	}

	try {
		const browser = launched.browser;
		const page = await withTimeout(browser.newPage(), screenshotTimeoutMs, "Timed out opening plan-image page");
		await withTimeout(
			page.setContent(html, { waitUntil: "load" }),
			screenshotTimeoutMs,
			"Timed out rendering plan-image HTML",
		);
		const screenshot = await withTimeout(
			page.screenshot({ type: "png", fullPage: true }),
			screenshotTimeoutMs,
			"Timed out capturing plan-image screenshot",
		);
		return { pngData: new Uint8Array(screenshot), markdown };
	} catch (error) {
		logger.warn("Plan PNG screenshot failed; falling back to text.", {
			error: error instanceof Error ? error.message : String(error),
		});
		return { pngData: null, markdown };
	} finally {
		await closePlanImageBrowser(launched.browser, launched, options).catch(error => {
			logger.warn("Failed to close plan-image browser", {
				error: error instanceof Error ? error.message : String(error),
			});
		});
	}
}
