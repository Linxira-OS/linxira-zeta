// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * Guest stylesheet limits and per-surface scoping.
 *
 * A TSP program installs stylesheets with `s`; the wire contract says their
 * selectors are confined to the surface and that one surface may hold at most
 * 256 KiB of CSS across every sheet. The host enforces the limits when it
 * stores a sheet; this module also scopes a stored sheet before it reaches the
 * document. A scoped sheet lists no selector that can match outside its
 * surface, so two surfaces may use the same class names without leaking.
 *
 * The scoper is deliberately conservative: `@import`, `@font-face`,
 * `@keyframes`, document-level at-rules and any URL other than a `data:` URL
 * are dropped. That keeps a guest sheet from loading remote resources or
 * reaching the host's own chrome, while still allowing the palette CSS the
 * native TUI sends (an `@scope` wrapper around `:scope`).
 */

import { TSP_MAX_STYLESHEET_BYTES, TSP_MAX_STYLESHEET_TOTAL_BYTES } from "./protocol";

export { TSP_MAX_STYLESHEET_BYTES, TSP_MAX_STYLESHEET_TOTAL_BYTES } from "./protocol";

/** Attribute the surface root and its scoped `<style>` elements carry. */
export const TSP_STYLE_SCOPE_ATTR = "data-tsp-scope";
/** Sheet names the wire permits: 1–64 of `A-Z a-z 0-9 _ -`. */
export const TSP_STYLESHEET_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/** At-rules whose block holds ordinary style rules. */
const NESTING_AT_RULES: Readonly<Record<string, true>> = {
	media: true,
	supports: true,
	container: true,
	"starting-style": true,
};
/** Declaration properties that can execute or bind to host objects. */
const FORBIDDEN_PROPERTIES: Readonly<Record<string, true>> = {
	behavior: true,
	"-moz-binding": true,
	// Electron/Chromium window-drag regions: a surface must not move the
	// host window from guest CSS.
	"-webkit-app-region": true,
	"app-region": true,
};
const PROPERTY = /^(?:--[A-Za-z0-9_-]+|-?[A-Za-z][A-Za-z0-9-]*)$/;
/**
 * Properties a rule whose subject is the surface root may set. The root is the
 * only element paint containment cannot contain, so a guest theme can paint
 * and inherit tokens there but cannot reposition the pane or raise it above
 * the host chrome. Native palette CSS only needs custom properties and
 * `color-scheme`; the inherited typography properties keep user themes useful.
 */
const ROOT_SAFE_PROPERTY =
	/^(?:--[A-Za-z0-9_-]+|color-scheme|color|background|background-color|background-image|font|font-family|font-size|font-style|font-variant|font-weight|line-height|letter-spacing|word-spacing|text-align|text-transform|text-rendering|white-space|word-break|overflow-wrap|direction|writing-mode|tab-size|caret-color|accent-color|opacity)$/i;
const ROOT_SELECTOR = /^(?::root|html|body|:scope)(?![\w-])/i;
const NEXT_ROOT_SELECTOR = /^\s*(?:(?:>|~|\+)\s*)?(?::root|html|body|:scope)(?![\w-])/i;
const URL_FUNCTION = /url\s*\(/gi;
const IMAGE_SET_FUNCTION = /-?webkit-image-set\s*\(|image-set\s*\(/i;
/** Image functions that can take a URL as a string, and attribute substitution. */
const STRING_URL_FUNCTION = /(?:^|[^-\w])(?:image|element|attr)\s*\(|-moz-element\s*\(/i;
const SCRIPT_SCHEME = /(?:javascript|vbscript|progid)\s*:/i;

/** UTF-8 byte length without allocating an encoded copy. */
export function utf8ByteLength(text: string): number {
	let bytes = 0;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code < 0x80) bytes += 1;
		else if (code < 0x800) bytes += 2;
		else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
			const next = text.charCodeAt(index + 1);
			if (next >= 0xdc00 && next <= 0xdfff) {
				bytes += 4;
				index++;
			} else {
				bytes += 3;
			}
		} else bytes += 3;
	}
	return bytes;
}

/** True when `name` is a wire-legal stylesheet name. */
export function isStylesheetName(name: unknown): name is string {
	return typeof name === "string" && TSP_STYLESHEET_NAME.test(name);
}

export interface TspScopedStylesheet {
	readonly name: string;
	readonly css: string;
}

/**
 * Scope every sheet of one surface, dropping names/sizes the host should have
 * rejected already. The 256 KiB total is counted over the stored source, so a
 * caller cannot bypass it by handing the renderer an unbounded map.
 */
export function scopeStylesheets(
	styles: ReadonlyMap<string, string> | undefined,
	scope: string,
): readonly TspScopedStylesheet[] {
	if (!styles || styles.size === 0) return [];
	const out: TspScopedStylesheet[] = [];
	let total = 0;
	for (const [name, css] of styles) {
		if (!isStylesheetName(name) || typeof css !== "string" || css.length === 0) continue;
		const bytes = utf8ByteLength(css);
		if (bytes > TSP_MAX_STYLESHEET_BYTES || total + bytes > TSP_MAX_STYLESHEET_TOTAL_BYTES) continue;
		total += bytes;
		const scoped = scopeStylesheet(css, scope);
		if (scoped) out.push({ name, css: scoped });
	}
	return out;
}

/** Rewrite every selector of a sheet so it matches only inside `scope`. */
export function scopeStylesheet(css: string, scope: string): string {
	const prefix = `[${TSP_STYLE_SCOPE_ATTR}="${cssString(scope)}"]`;
	const clean = stripComments(css);
	if (!clean.trim()) return "";
	return parseRules(clean, prefix);
}

/** A quoted CSS string value; `useId` values may contain punctuation React chose. */
function cssString(value: string): string {
	return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n\f]/g, " ");
}

/** Remove comments while preserving string literals. */
function stripComments(css: string): string {
	let out = "";
	let index = 0;
	while (index < css.length) {
		const char = css[index];
		if (char === '"' || char === "'") {
			const end = skipString(css, index);
			out += css.slice(index, end);
			index = end;
		} else if (char === "/" && css[index + 1] === "*") {
			const end = css.indexOf("*/", index + 2);
			index = end < 0 ? css.length : end + 2;
			out += " ";
		} else {
			out += char;
			index++;
		}
	}
	return out;
}

/** Index after the closing quote of the string starting at `start`. */
function skipString(css: string, start: number): number {
	const quote = css[start];
	let index = start + 1;
	while (index < css.length) {
		const char = css[index];
		if (char === "\\") {
			index += 2;
			continue;
		}
		index++;
		if (char === quote) return index;
	}
	return css.length;
}

/** Split on `separator` at the top level, respecting strings and brackets. */
function splitTopLevel(text: string, separator: string): string[] {
	const parts: string[] = [];
	let start = 0;
	let parens = 0;
	let brackets = 0;
	for (let index = 0; index < text.length; index++) {
		const char = text[index];
		if (char === '"' || char === "'") {
			index = skipString(text, index) - 1;
			continue;
		}
		if (char === "(") parens++;
		else if (char === ")") parens = Math.max(0, parens - 1);
		else if (char === "[") brackets++;
		else if (char === "]") brackets = Math.max(0, brackets - 1);
		else if (char === separator && parens === 0 && brackets === 0) {
			parts.push(text.slice(start, index));
			start = index + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}

/** Parse a block of rules and return the scoped CSS. */
function parseRules(css: string, prefix: string): string {
	let out = "";
	let index = 0;
	while (index < css.length) {
		while (index < css.length && /\s/.test(css[index])) index++;
		if (index >= css.length) break;
		if (css[index] === "}") {
			index++;
			continue;
		}
		const headerStart = index;
		let open = -1;
		let statementEnd = -1;
		let parens = 0;
		let brackets = 0;
		for (; index < css.length; index++) {
			const char = css[index];
			if (char === '"' || char === "'") {
				index = skipString(css, index) - 1;
				continue;
			}
			if (char === "(") parens++;
			else if (char === ")") parens = Math.max(0, parens - 1);
			else if (char === "[") brackets++;
			else if (char === "]") brackets = Math.max(0, brackets - 1);
			else if (parens === 0 && brackets === 0) {
				if (char === "{") {
					open = index;
					break;
				}
				if (char === ";") {
					statementEnd = index;
					break;
				}
			}
		}
		if (open < 0) {
			// A statement at-rule (`@import …;`) or a malformed tail: drop it.
			if (statementEnd >= 0) index = statementEnd + 1;
			else break;
			continue;
		}
		const header = css.slice(headerStart, open).trim();
		let depth = 1;
		let close = open + 1;
		for (; close < css.length; close++) {
			const char = css[close];
			if (char === '"' || char === "'") {
				close = skipString(css, close) - 1;
				continue;
			}
			if (char === "{") depth++;
			else if (char === "}") {
				depth--;
				if (depth === 0) break;
			}
		}
		if (depth !== 0) break; // unbalanced block: drop the rest
		const body = css.slice(open + 1, close);
		index = close + 1;
		// A `}` before the block opens means the input was malformed; emitting
		// that header would let it close our rule and leave the following rule
		// unscoped. Never echo a brace or statement separator from a header.
		if (!header || /[{};]/.test(header)) continue;
		if (header.startsWith("@")) {
			const name = /^@([A-Za-z-]+)/.exec(header)?.[1]?.toLowerCase();
			if (name === "scope") {
				// A prelude would make `:scope` mean something else; the native
				// palette uses the implicit form, which scopes to our prefix.
				if (/^@scope\s*$/i.test(header)) out += parseRules(body, prefix);
			} else if (name === "layer") {
				// Cascade-layer names and order are document-global. Unwrap the
				// block so its scoped rules keep working without registering one.
				out += parseRules(body, prefix);
			} else if (name && NESTING_AT_RULES[name]) {
				const inner = parseRules(body, prefix);
				if (inner) out += `${header}{${inner}}`;
			}
			// Every other at-rule (`@import`, `@font-face`, `@keyframes`, `@page`,
			// `@property`, …) is dropped: it either loads a resource or registers
			// a document-global name the guest must not own.
			continue;
		}
		const selectors = scopeSelectorList(header, prefix);
		if (selectors.root.length > 0) {
			const declarations = sanitizeDeclarations(body, true);
			if (declarations) out += `${selectors.root.join(",")}{${declarations}}`;
		}
		if (selectors.descendant.length > 0) {
			const declarations = sanitizeDeclarations(body, false);
			if (declarations) out += `${selectors.descendant.join(",")}{${declarations}}`;
		}
	}
	return out;
}

interface ScopedSelectorList {
	/** Selectors whose subject is the surface root itself. */
	readonly root: string[];
	/** Selectors that must match a descendant of the surface root. */
	readonly descendant: string[];
}

/** Scope a comma-separated selector list; an unusable selector drops only itself. */
function scopeSelectorList(header: string, prefix: string): ScopedSelectorList {
	const selectors: ScopedSelectorList = { root: [], descendant: [] };
	for (const part of splitTopLevel(header, ",")) {
		const scoped = scopeSelector(part, prefix);
		if (scoped) selectors[scoped.root ? "root" : "descendant"].push(scoped.text);
	}
	return selectors;
}

interface ScopedSelector {
	readonly text: string;
	/** The selector's subject is the surface root (not a descendant of it). */
	readonly root: boolean;
}

/** Scope one selector, mapping document roots onto the surface root. */
function scopeSelector(selector: string, prefix: string): ScopedSelector | null {
	const value = selector.trim();
	if (!value || value.length > 4096) return null;
	// CSS whitespace (tab, newline, form feed, carriage return) is legal in a
	// selector; other control characters are not.
	if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(value)) return null;
	// A brace would close the rule we are about to emit.
	if (/[{};]/.test(value)) return null;
	// CSS escapes can spell `url(` or a root selector without matching our
	// text checks; guest selectors and values do not need them.
	if (value.includes("\\")) return null;
	// A leading sibling, column or shadow combinator would reach outside the
	// prefix once applied (`[scope] + .x` matches the surface's sibling).
	if (/^[+~|/]|^>>>/.test(value)) return null;
	const root = ROOT_SELECTOR.exec(value);
	if (root) {
		const rest = value.slice(root[0].length);
		if (NEXT_ROOT_SELECTOR.test(rest)) return null;
		// `html + .x` and friends have no safe descendant meaning.
		if (/^\s*[+~|/]/.test(rest)) return null;
		// A root subject's `:has()` may inspect the surface's siblings.
		if (/:has\s*\(/i.test(rest)) return null;
		// `:root.dark` has the root as its subject; `:root .x` does not.
		return { text: `${prefix}${rest}`, root: !hasTopLevelCombinator(rest) };
	}
	return { text: `${prefix} ${value}`, root: false };
}

/** True when a selector has a top-level descendant/sibling/column combinator. */
function hasTopLevelCombinator(value: string): boolean {
	let parens = 0;
	let brackets = 0;
	for (let index = 0; index < value.length; index++) {
		const char = value[index];
		if (char === '"' || char === "'") {
			index = skipString(value, index) - 1;
			continue;
		}
		if (char === "(") parens++;
		else if (char === ")") parens = Math.max(0, parens - 1);
		else if (char === "[") brackets++;
		else if (char === "]") brackets = Math.max(0, brackets - 1);
		else if (parens === 0 && brackets === 0 && (/\s/.test(char) || char === ">" || char === "+" || char === "~" || char === "|")) {
			return true;
		}
	}
	return false;
}

/** Keep safe declarations; drop script hooks and non-`data:` URL loads. */
function sanitizeDeclarations(body: string, rootSubject: boolean): string {
	const declarations: string[] = [];
	for (const part of splitTopLevel(body, ";")) {
		const colon = topLevelColon(part);
		if (colon < 0) continue;
		const property = part.slice(0, colon).trim();
		const value = part.slice(colon + 1).trim();
		if (!property || !value) continue;
		if (!PROPERTY.test(property)) continue;
		if (rootSubject && !ROOT_SAFE_PROPERTY.test(property)) continue;
		const lower = property.toLowerCase();
		if (FORBIDDEN_PROPERTIES[lower]) continue;
		if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) continue;
		if (/[{}]/.test(value)) continue;
		if (value.includes("\\")) continue;
		if (/expression\s*\(/i.test(value)) continue;
		if (IMAGE_SET_FUNCTION.test(value)) continue;
		if (STRING_URL_FUNCTION.test(value)) continue;
		if (SCRIPT_SCHEME.test(value)) continue;
		if (hasUnsafeUrl(value)) continue;
		declarations.push(`${property}:${value}`);
	}
	return declarations.join(";");
}

/** The first top-level colon in a declaration. */
function topLevelColon(text: string): number {
	let parens = 0;
	let brackets = 0;
	for (let index = 0; index < text.length; index++) {
		const char = text[index];
		if (char === '"' || char === "'") {
			index = skipString(text, index) - 1;
			continue;
		}
		if (char === "(") parens++;
		else if (char === ")") parens = Math.max(0, parens - 1);
		else if (char === "[") brackets++;
		else if (char === "]") brackets = Math.max(0, brackets - 1);
		else if (char === ":" && parens === 0 && brackets === 0) return index;
	}
	return -1;
}

/**
 * True when `value` contains a URL the sheet must not load. Every `url(…)`
 * must be a `data:` URL; an unterminated or otherwise odd `url(` is unsafe.
 */
function hasUnsafeUrl(value: string): boolean {
	URL_FUNCTION.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = URL_FUNCTION.exec(value)) !== null) {
		let index = URL_FUNCTION.lastIndex;
		while (index < value.length && /\s/.test(value[index])) index++;
		const quote = value[index] === '"' || value[index] === "'" ? value[index] : "";
		if (quote) index++;
		const start = index;
		while (index < value.length) {
			const char = value[index];
			if (quote ? char === quote : char === ")" || char === '"' || char === "'") break;
			index++;
		}
		const url = value.slice(start, index).trim();
		if (quote) index++;
		while (index < value.length && /\s/.test(value[index])) index++;
		if (value[index] !== ")") return true;
		if (!/^data:/i.test(url)) return true;
		URL_FUNCTION.lastIndex = index + 1;
	}
	return false;
}
