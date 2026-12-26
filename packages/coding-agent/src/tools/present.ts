/**
 * present — write one self-contained HTML report artifact and return a compact card.
 *
 * The tool is default-off (`present.enabled=false`). It never renders HTML
 * inside the chat stream: the artifact stays under the session's local:// root
 * and is meant to be opened in a sandboxed preview (CSP + no scripts/external
 * resources). The HTML gate below rejects executable or remote content before
 * anything is written.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { type } from "@linxiraos/zeta-schema";
import type { AgentTool, AgentToolResult } from "@linxiraos/pi-agent-core";
import { resolveLocalRoot } from "../internal-urls/local-protocol";
import presentDescription from "../prompts/tools/present.md" with { type: "text" };
import type { ToolSession } from ".";
import { PRESENT_MODES, type PresentMode, isPresentMode } from "./present-modes";
import { cfgPresentEnabled, cfgPresentMode } from "./settings";
import { ToolError } from "./tool-errors";

export const PRESENT_MAX_HTML_CHARS = 2 * 1024 * 1024;
export const PRESENT_CSP =
	"default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; connect-src 'none'; script-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const PRESENT_FILENAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}\.html$/;

const presentSchema = type({
	title: type("string > 0").describe("report title shown in the compact card"),
	"summary?": type("string").describe("one- or two-sentence summary shown in the compact card"),
	html: type("string > 0").describe("complete self-contained HTML report; no scripts or external resources"),
	"filename?": type("string").describe("optional lowercase-kebab filename ending in .html"),
	"mode?": type("'audit' | 'status' | 'roadmap' | 'comparison' | 'review' | 'handoff'").describe(
		"report shape; selects the mandatory sections. Defaults to the present.mode setting",
	),
});

export type PresentParams = typeof presentSchema.infer;

export interface PresentCard {
	readonly title: string;
	readonly summary?: string;
	readonly mode: PresentMode;
	readonly url: string;
	readonly path: string;
	readonly size: number;
	readonly sandboxed: true;
	readonly csp: string;
	/** Gateway document route for this artifact (`?format=report`), when the session has an id. */
	readonly reportPath?: string;
}

export interface PresentToolDetails {
	readonly op: "present";
	readonly card: PresentCard;
}

/**
 * Validate HTML for offline, script-free presentation. Returns the original
 * markup (with a strict CSP meta injected when absent) or throws with the
 * offending capability. This is deliberately a deny-list gate: the report is
 * self-contained, inline CSS/SVG only, and every remote/resource URL is refused.
 */
export function validatePresentHtml(html: string): string {
	if (html.trim().length === 0) throw new ToolError("present html must not be empty.");
	if (html.length > PRESENT_MAX_HTML_CHARS) {
		throw new ToolError(`present html exceeds the ${PRESENT_MAX_HTML_CHARS} character limit.`);
	}
	if (/\u0000/.test(html)) throw new ToolError("present html contains a NUL byte.");
	const forbidden: readonly [RegExp, string][] = [
		// Namespace prefixes (`<svg:script>`) are still a script element to the parser.
		[/<\s*(?:[a-z0-9_-]+:)?script\b/i, "scripts"],
		[/<\s*(?:iframe|frame|frameset|object|embed|applet)\b/i, "embedded frames or objects"],
		[/<\s*(?:[a-z0-9_-]+:)?foreignObject\b/i, "foreignObject HTML islands"],
		[/<\s*(?:link|base)\b/i, "external document resources"],
		[/<\s*meta\b[^>]*http-equiv\s*=\s*["']?refresh/i, "meta refresh"],
		[/\son[a-z0-9_-]+\s*=/i, "inline event handlers"],
		[/javascript\s*:/i, "javascript: URLs"],
		[/@import\b/i, "CSS @import"],
		[/\b(?:src|srcset|poster|data|action|formaction)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "resource attributes"],
		[/\b(?:href|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, "external links"],
		[/url\s*\(\s*["']?(?!data:image\/(?:png|jpeg|gif|webp|avif)|#)[^)]*\)/i, "remote CSS resources"],
		[
			/<\s*(?:img|video|audio|source|track)\b[^>]*\b(?:src|srcset)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
			"remote media",
		],
		[/<\s*form\b/i, "forms"],
	];
	for (const [pattern, label] of forbidden) {
		if (label === "external links") {
			for (const attr of html.matchAll(pattern)) {
				const target = String(attr[1] ?? attr[2] ?? attr[3] ?? "").trim();
				if (!target.startsWith("#"))
					throw new ToolError(`present html cannot contain external or non-anchor links (${target}).`);
			}
			continue;
		}
		if (label === "resource attributes" || label === "remote media") {
			for (const attr of html.matchAll(pattern)) {
				const match = attr[0];
				if (/^srcset\s*=/i.test(match)) {
					throw new ToolError(`present html cannot contain external resources (${match}).`);
				}
				const eq = match.lastIndexOf("=");
				const value =
					eq === -1
						? ""
						: match
								.slice(eq + 1)
								.trim()
								.replace(/^["']|["']$/g, "");
				if (/^data:image\/(?:png|jpeg|gif|webp|avif);/i.test(value)) continue;
				throw new ToolError(`present html cannot contain external resources (${match}).`);
			}
			continue;
		}
		if (pattern.test(html)) throw new ToolError(`present html cannot contain ${label}.`);
	}
	// Our strict policy is always present; a document-supplied CSP is an
	// additional constraint (browsers intersect policies), never a replacement.
	const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${PRESENT_CSP}">`;
	const headClose = /<\/head\s*>/i.exec(html);
	if (headClose) return `${html.slice(0, headClose.index)}${cspMeta}${html.slice(headClose.index)}`;
	return `${cspMeta}${html}`;
}

export function presentFilename(title: string, requested?: string): string {
	if (requested !== undefined) {
		const trimmed = requested.trim();
		if (!PRESENT_FILENAME_PATTERN.test(trimmed) || trimmed.includes("..")) {
			throw new ToolError("present filename must be a lowercase kebab-case *.html basename (no paths).");
		}
		return trimmed;
	}
	const slug =
		title
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 48) || "report";
	return `${slug}.html`;
}

export class PresentTool implements AgentTool<typeof presentSchema, PresentToolDetails> {
	readonly name = "present";
	readonly approval = "write" as const;
	readonly label = "Present";
	readonly summary = "Write a self-contained HTML report artifact and return a compact card";
	readonly description: string;
	readonly parameters = presentSchema;
	readonly strict = true;
	constructor(private readonly session: ToolSession) {
		this.description = presentDescription;
	}

	static createIf(session: ToolSession): PresentTool | null {
		if (!cfgPresentEnabled.get(session.settings)) return null;
		return new PresentTool(session);
	}

	async execute(_id: string, params: PresentParams): Promise<AgentToolResult<PresentToolDetails>> {
		if (!cfgPresentEnabled.get(this.session.settings)) {
			throw new ToolError(
				"present is disabled (present.enabled=false). Use the html-report skill with local://<name>.html.",
			);
		}
		const safeHtml = validatePresentHtml(params.html);
		const filename = presentFilename(params.title, params.filename);
		// The schema already restricts `mode`; the guard keeps a hand-built
		// `execute` call honest and narrows the type for the card.
		const mode = params.mode ?? cfgPresentMode.get(this.session.settings);
		if (!isPresentMode(mode)) throw new ToolError(`present mode must be one of: ${PRESENT_MODES.join(", ")}.`);
		const root = path.resolve(
			resolveLocalRoot({
				...this.session.localProtocolOptions,
				getArtifactsDir:
					this.session.localProtocolOptions?.getArtifactsDir ?? this.session.getArtifactsDir ?? (() => null),
				getSessionId:
					this.session.localProtocolOptions?.getSessionId ??
					this.session.getSessionId ??
					(() => this.session.getSessionId?.() ?? "session"),
			}),
		);
		const target = path.resolve(root, filename);
		const relative = path.relative(root, target);
		if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
			throw new ToolError("present artifact path escapes the session local:// root.");
		}
		await fs.mkdir(root, { recursive: true });
		const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
		await fs.writeFile(temp, safeHtml, "utf8");
		await fs.rename(temp, target);
		const size = Buffer.byteLength(safeHtml, "utf8");
		const url = `local://${filename}`;
		const sessionId = this.session.getSessionId?.();
		const reportPath = sessionId
			? `/api/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(filename)}?format=report`
			: undefined;
		const card: PresentCard = {
			title: params.title,
			...(params.summary ? { summary: params.summary } : {}),
			mode,
			url,
			path: target,
			size,
			sandboxed: true,
			csp: PRESENT_CSP,
			...(reportPath ? { reportPath } : {}),
		};
		const summaryLine = params.summary ? `\n${params.summary}` : "";
		const text = `**${params.title}**${summaryLine}\nArtifact: [${url}](${url}) · ${mode} · ${size} bytes · sandboxed self-contained HTML`;
		return {
			content: [{ type: "text", text }],
			details: { op: "present", card },
		};
	}
}

/**
 * Compact TSP card markup used by surfaces that render present results as
 * cards. A host that knows its gateway origin (`gatewayBaseUrl`) also gets the
 * report as a sandboxed `web` node, which the TSP renderer serves in an iframe;
 * without it the card stays a Markdown summary and link.
 */
export function presentCardTsp(card: PresentCard, gatewayBaseUrl?: string): Record<string, unknown> {
	const reportUrl =
		card.reportPath && gatewayBaseUrl ? new URL(card.reportPath, gatewayBaseUrl).toString() : undefined;
	return {
		kind: "card",
		props: {
			head: card.title,
			status: "success",
			variant: "bare",
		},
		children: [
			...(reportUrl
				? [{ kind: "web", props: { url: reportUrl, title: `${card.mode} report · ${card.title}`, h: 480 } }]
				: []),
			{
				kind: "md",
				props: {
					text: `${card.mode} report · ${card.summary ? `${card.summary}\n\n` : ""}[${card.url}](${card.url}) · ${card.size} bytes`,
				},
			},
		],
	};
}
