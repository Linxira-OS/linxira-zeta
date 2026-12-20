/**
 * Rich Markdown degradation for non-TSP surfaces (TUI markdown, terminal,
 * IM/ACP and export). The TSP renderer paints the native components; every
 * other surface receives the same source normalized into ordinary Markdown
 * that the existing lexer/renderers understand.
 *
 * The transform is tolerant of unclosed containers (streaming) and never
 * evaluates embedded HTML/SVG.
 */

const CALLOUT_TITLES: Readonly<Record<string, string>> = {
	note: "Note",
	tip: "Tip",
	important: "Important",
	warning: "Warning",
	caution: "Caution",
	inference: "Inference",
	danger: "Danger",
	success: "Success",
	info: "Info",
};

const CALLOUT_KIND_NAMES = new Set(Object.keys(CALLOUT_TITLES));

interface FenceOpen {
	readonly marker: "`" | "~";
	readonly length: number;
	readonly lang?: string;
}

const FENCE_OPEN = /^\s*(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^\s*(`{3,}|~{3,})\s*$/;

function parseFenceOpen(line: string): FenceOpen | null {
	const match = FENCE_OPEN.exec(line);
	if (!match) return null;
	const run = match[1]!;
	const rest = match[2] ?? "";
	const marker = run[0] as "`" | "~";
	// CommonMark: a backtick fence's info string cannot contain a backtick.
	if (marker === "`" && rest.includes("`")) return null;
	const info = rest.trim();
	const first = info ? info.split(/\s+/)[0] : undefined;
	const lang = first && !first.includes("=") ? first.replace(/^\{\.?|\}$/g, "") || undefined : undefined;
	return { marker, length: run.length, ...(lang ? { lang } : {}) };
}

function isFenceClose(line: string, open: FenceOpen): boolean {
	const match = FENCE_CLOSE.exec(line);
	if (!match) return false;
	const run = match[1]!;
	return run[0] === open.marker && run.length >= open.length;
}

function calloutTitle(kind: string): string {
	const key = kind.trim().toLowerCase() || "note";
	return CALLOUT_TITLES[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

function stripQuotes(value: string | undefined): string {
	return (value ?? "").replace(/^["']|["']$/g, "").trim();
}

function quoteBlock(label: string, body: readonly string[]): string[] {
	const inner = body.length > 0 ? richLines(body) : [];
	const out = [`> **${label}**`];
	if (inner.length > 0) {
		out.push(">");
		for (const line of inner) out.push(line.length > 0 ? `> ${line}` : ">");
	}
	return out;
}

function container(line: string): { name: string; arg?: string; closing: boolean } | null {
	const open = /^\s*:::\s*([a-zA-Z][\w-]*)(?:\s+(.*?))?\s*$/.exec(line);
	if (open) return { name: open[1]!.toLowerCase(), arg: open[2]?.trim() || undefined, closing: false };
	if (/^\s*:::\s*$/.test(line)) return { name: "", closing: true };
	return null;
}

function collect(lines: readonly string[], start: number): { body: string[]; next: number } {
	const body: string[] = [];
	let depth = 1;
	let index = start + 1;
	let fence: FenceOpen | null = null;
	while (index < lines.length) {
		const line = lines[index]!;
		if (fence) {
			body.push(line);
			if (isFenceClose(line, fence)) fence = null;
			index++;
			continue;
		}
		const opening = parseFenceOpen(line);
		if (opening) {
			fence = opening;
			body.push(line);
			index++;
			continue;
		}
		const marker = container(line);
		if (marker?.closing) {
			depth--;
			if (depth === 0) return { body, next: index + 1 };
			body.push(line);
		} else if (marker && !marker.closing) {
			depth++;
			body.push(line);
		} else {
			body.push(line);
		}
		index++;
	}
	return { body, next: lines.length };
}

function splitChildren(lines: readonly string[], name: string): { arg?: string; body: string[] }[] {
	const children: { arg?: string; body: string[] }[] = [];
	let index = 0;
	let fence: FenceOpen | null = null;
	while (index < lines.length) {
		const line = lines[index]!;
		if (fence) {
			if (isFenceClose(line, fence)) fence = null;
			index++;
			continue;
		}
		const opening = parseFenceOpen(line);
		if (opening) {
			fence = opening;
			index++;
			continue;
		}
		const marker = container(line);
		if (marker && !marker.closing && marker.name === name) {
			const collected = collect(lines, index);
			children.push({ arg: marker.arg, body: collected.body });
			index = collected.next;
			continue;
		}
		index++;
	}
	return children;
}

function parseCalloutSpec(
	name: string,
	arg: string | undefined,
): { kind: string; title: string; customTitle: boolean } {
	const rawArg = (arg ?? "").trim();
	const kindName = name.trim().toLowerCase();
	const titleMatch = /\btitle\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/i.exec(rawArg);
	const explicitTitle = titleMatch ? stripQuotes(titleMatch[1] ?? titleMatch[2] ?? titleMatch[3]) : "";
	const remainder = titleMatch ? rawArg.replace(titleMatch[0], " ").trim() : rawArg;
	const tokens: string[] = remainder.match(/"[^"]*"|'[^']*'|[^\s]+/g) ?? [];
	let kind = kindName;
	let titleTokens: string[] = tokens;
	if (!CALLOUT_KIND_NAMES.has(kind)) {
		const firstRaw = tokens[0]?.replace(/[{}]/g, "").replace(/^type=/i, "");
		const firstKind = firstRaw ? stripQuotes(firstRaw).toLowerCase() : "";
		if (firstKind && CALLOUT_KIND_NAMES.has(firstKind)) {
			kind = firstKind;
			titleTokens = tokens.slice(1);
		}
	}
	const parsedTitle = titleTokens
		.map(token => stripQuotes(token))
		.filter(Boolean)
		.join(" ");
	const custom = explicitTitle || parsedTitle;
	return { kind, title: custom || calloutTitle(kind), customTitle: Boolean(custom) };
}

function degradeContainer(name: string, arg: string | undefined, body: readonly string[]): string[] {
	if (name === "tabs") {
		const tabs = splitChildren(body, "tab");
		if (tabs.length === 0) return richLines(body);
		return tabs.flatMap((tab, index) => [
			`### ${stripQuotes(tab.arg) || `Tab ${index + 1}`}`,
			"",
			...richLines(tab.body),
			"",
		]);
	}
	if (name === "columns" || name === "cards") {
		const childName = name === "columns" ? "column" : "card";
		const children = splitChildren(body, childName);
		if (children.length === 0) return richLines(body);
		return children.flatMap(child => [
			...(name === "cards" && stripQuotes(child.arg) ? [`**${stripQuotes(child.arg)}**`, ""] : []),
			...richLines(child.body),
			"",
		]);
	}
	if (name === "details") {
		return [`**${stripQuotes(arg) || "Details"}**`, "", ...richLines(body), ""];
	}
	if (name === "stats") {
		return body
			.map(line => line.trim())
			.filter(Boolean)
			.map(line => {
				const clean = line.replace(/^\s*[-*+]\s+/, "");
				const arrow = /^(.+?):\s*(.+?)\s*(?:->|→|=>)\s*(.+)$/.exec(clean);
				if (arrow) return `- **${arrow[1]!.trim()}**: ${arrow[2]!.trim()} → ${arrow[3]!.trim()}`;
				return line.startsWith("-") || line.startsWith("*") ? line : `- ${clean}`;
			});
	}
	if (name === "timeline" || name === "steps") {
		const steps = body.map(line => line.trim()).filter(Boolean);
		return steps.map((line, index) => {
			const clean = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "");
			const status = /^\[([a-zA-Z-]+)\]\s*(.*)$/.exec(clean);
			const bodyText = status?.[2] ?? clean;
			return `${index + 1}. ${status ? `[${status[1]}] ` : ""}${bodyText}`;
		});
	}
	if (name === "inference") {
		return quoteBlock(parseCalloutSpec("inference", arg).title, body);
	}
	const directive = Boolean(arg) || CALLOUT_KIND_NAMES.has(name);
	if (directive) {
		return quoteBlock(parseCalloutSpec(name, arg).title, body);
	}
	return richLines(body);
}

function degradeInlineImages(line: string): string {
	return line.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_match, alt, src, title) => {
		const label = String(alt || title || "image");
		return `[image: ${label}](${src})`;
	});
}

function expandInlineDetails(lines: readonly string[]): string[] {
	const out: string[] = [];
	let fence: FenceOpen | null = null;
	let index = 0;
	while (index < lines.length) {
		const line = lines[index++]!;
		if (fence) {
			out.push(line);
			if (isFenceClose(line, fence)) fence = null;
			continue;
		}
		const opening = parseFenceOpen(line);
		if (opening) {
			fence = opening;
			out.push(line);
			continue;
		}
		if (!/<details\b/i.test(line)) {
			out.push(line);
			continue;
		}
		let rest = line;
		while (rest.length > 0) {
			const openMatch = /<details\b[^>]*>/i.exec(rest);
			if (!openMatch) {
				if (rest.trim()) out.push(rest);
				break;
			}
			if (openMatch.index > 0) {
				const before = rest.slice(0, openMatch.index);
				if (before.trim()) out.push(before);
				rest = rest.slice(openMatch.index);
			}
			const openTagLength = openMatch[0].length;
			const afterOpen = rest.slice(openTagLength);
			const closeSame = /<\/details\s*>/i.exec(afterOpen);
			if (closeSame) {
				const end = openTagLength + closeSame.index + closeSame[0].length;
				out.push(rest.slice(0, end));
				rest = rest.slice(end);
				continue;
			}
			const collected = [rest];
			let suffix = "";
			let closed = false;
			let innerFence: FenceOpen | null = null;
			while (index < lines.length) {
				const next = lines[index++]!;
				if (innerFence) {
					collected.push(next);
					if (isFenceClose(next, innerFence)) innerFence = null;
					continue;
				}
				const innerOpen = parseFenceOpen(next);
				if (innerOpen) {
					innerFence = innerOpen;
					collected.push(next);
					continue;
				}
				const close = /<\/details\s*>/i.exec(next);
				if (close) {
					const end = close.index + close[0].length;
					collected.push(next.slice(0, end));
					suffix = next.slice(end);
					closed = true;
					break;
				}
				collected.push(next);
			}
			out.push(...collected);
			rest = suffix;
			if (!closed) break;
		}
	}
	return out;
}

function richLines(inputLines: readonly string[]): string[] {
	const lines = expandInlineDetails(inputLines);
	const out: string[] = [];
	let index = 0;
	while (index < lines.length) {
		const line = lines[index]!;

		const fence = parseFenceOpen(line);
		if (fence) {
			const indent = /^\s*/.exec(line)?.[0] ?? "";
			const marker = fence.marker.repeat(fence.length);
			const body: string[] = [];
			let closeLine: string | undefined;
			index++;
			while (index < lines.length) {
				const next = lines[index]!;
				if (isFenceClose(next, fence)) {
					closeLine = next;
					index++;
					break;
				}
				body.push(next);
				index++;
			}
			if (fence.lang?.toLowerCase() === "svg") {
				const omitted = "[inline SVG omitted; open in TSP for the rendered figure]";
				if (closeLine !== undefined) out.push("```text", omitted, "```");
				else out.push("```", omitted);
			} else {
				const openLine = `${indent}${marker}${fence.lang ? ` ${fence.lang}` : ""}`;
				out.push(openLine, ...body);
				if (closeLine !== undefined) out.push(closeLine);
			}
			continue;
		}

		const marker = container(line);
		if (marker && !marker.closing) {
			const collected = collect(lines, index);
			out.push(...degradeContainer(marker.name, marker.arg, collected.body));
			index = collected.next;
			continue;
		}
		if (marker?.closing) {
			index++;
			continue;
		}

		if (/^\s*<details\b/i.test(line)) {
			let content = line;
			if (/<\/details\s*>/i.test(line)) {
				index++;
			} else {
				const details: string[] = [line];
				index++;
				let innerFence: FenceOpen | null = null;
				while (index < lines.length) {
					const next = lines[index]!;
					if (innerFence) {
						details.push(next);
						index++;
						if (isFenceClose(next, innerFence)) innerFence = null;
						continue;
					}
					const innerOpen = parseFenceOpen(next);
					if (innerOpen) {
						innerFence = innerOpen;
						details.push(next);
						index++;
						continue;
					}
					details.push(next);
					index++;
					if (/<\/details\s*>/i.test(next)) break;
				}
				content = details.join("\n");
			}
			const inner = content
				.replace(/^[\s\S]*?<details\b[^>]*>/i, "")
				.replace(/<\/details\s*>\s*$/i, "")
				.trim();
			const summaryMatch = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(inner);
			const summary = summaryMatch?.[1]?.replace(/<[^>]+>/g, "").trim() || "Details";
			const body = summaryMatch ? inner.replace(summaryMatch[0], "").trim() : inner;
			out.push(`**${summary}**`, "", ...(body ? richLines(body.split("\n")) : []), "");
			continue;
		}

		if (/^\s{0,3}>\s?\[![A-Za-z0-9_-]+\]/.test(line)) {
			const alert = /^(\s{0,3}>\s?)\[!([A-Za-z0-9_-]+)\]\s*(.*)$/.exec(line);
			if (alert) {
				out.push(`${alert[1]}**${stripQuotes(alert[3]) || calloutTitle(alert[2]!)}**`);
				index++;
				continue;
			}
		}

		out.push(degradeInlineImages(line.replace(/\[\[inference\]\]/gi, "**[INFERENCE]**")));
		index++;
	}
	return out;
}

/** Convert the rich Markdown dialect into ordinary Markdown for plain surfaces. */
export function richMarkdownToPlainMarkdown(source: string): string {
	if (!/:::|<details|(?:^|\n)[ \t]*(?:`{3,}|~{3,})[ \t]*svg\b|\[!|\[\[inference\]\]/i.test(source)) {
		return source;
	}
	return richLines(source.replace(/\r\n?/g, "\n").split("\n")).join("\n");
}
