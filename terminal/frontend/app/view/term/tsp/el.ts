// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * The allowed subset of HTML an `el` node may draw.
 *
 * `el` exists so a program can style a plain element with its own stylesheet;
 * it is not an HTML escape hatch. Tags come from the TSP vocabulary, the only
 * attributes that survive are inert `data-*`/`aria-*` styling and
 * accessibility hints, `role`, `colspan` and `rowspan`, and every class stays
 * a guest class (the host's `tsp-*` and upstream `sf*` names are dropped).
 * Nothing here produces raw HTML: the renderer creates React elements, so
 * text and attribute values are escaped by React.
 */

/** Tags a TSP `el` may use, matching the SDK vocabulary. */
export const TSP_EL_TAGS = [
	"div",
	"span",
	"p",
	"section",
	"header",
	"footer",
	"nav",
	"aside",
	"main",
	"article",
	"figure",
	"blockquote",
	"ul",
	"ol",
	"li",
	"dl",
	"dt",
	"dd",
	"h1",
	"h2",
	"h3",
	"h4",
	"pre",
	"code",
	"kbd",
	"strong",
	"b",
	"em",
	"i",
	"del",
	"mark",
	"hr",
	"table",
	"thead",
	"tbody",
	"tr",
	"th",
	"td",
	"label",
	"button",
	"form",
	"input",
] as const;

export type TspElTag = (typeof TSP_EL_TAGS)[number];
/** Tags React must render without children. */
export const TSP_EL_VOID_TAGS: Readonly<Record<string, true>> = { hr: true, input: true };

/** Host classes and attributes whose look or behavior belongs to the terminal. */
const RESERVED_CLASS = /^(?:tsp|sf)(?:-|$)/i;
const RESERVED_DATA: Readonly<Record<string, true>> = {
	"data-role": true,
	"data-tone": true,
	"data-mark": true,
	"data-hovercard": true,
	"data-hovercard-for": true,
	"data-item-id": true,
	"data-motion-key": true,
	"data-transition": true,
	"data-transition-ms": true,
	"data-composing": true,
	"data-typeahead": true,
	"data-mode": true,
	"data-side": true,
	"data-node-id": true,
	"data-folded": true,
	"data-busy": true,
	"data-checked": true,
};
const RESERVED_DATA_PREFIXES: readonly string[] = ["data-tsp-", "data-actions-", "data-anchor-"];
const DATA_ATTR = /^data-[a-z0-9][a-z0-9_.:-]*$/;
const ARIA_ATTR = /^aria-[a-z0-9][a-z0-9_-]*$/;
const ROLE_VALUE = /^[A-Za-z][A-Za-z0-9_-]*(?: [A-Za-z][A-Za-z0-9_-]*)*$/;
const GUEST_CLASS = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const CONTROL_NAME = /^[A-Za-z0-9_.:-]{1,64}$/;
const MAX_ATTRS = 64;
const MAX_ATTR_VALUE = 1024;
const MAX_CLASSES = 32;

/** The tag to draw: an allowed tag, or `div` for anything else. */
export function sanitizeElTag(value: unknown): TspElTag {
	const tag = typeof value === "string" ? value.trim().toLowerCase() : "";
	return ((TSP_EL_TAGS as readonly string[]).includes(tag) ? tag : "div") as TspElTag;
}

/** Guest classes for the element, without the host's own names. */
export function sanitizeElClass(value: unknown): string {
	if (typeof value !== "string") return "";
	const classes: string[] = [];
	const seen = new Set<string>();
	for (const token of value.split(/\s+/)) {
		if (!token || token.length > 64 || classes.length >= MAX_CLASSES) continue;
		if (!GUEST_CLASS.test(token) || RESERVED_CLASS.test(token) || seen.has(token)) continue;
		seen.add(token);
		classes.push(token);
	}
	return classes.join(" ");
}

/**
 * The inert attributes an `el` may set. `data-*` and `aria-*` are styling and
 * accessibility hints; `role`, `colspan` and `rowspan` are the only named
 * attributes in the wire vocabulary. Anything else (`href`, `src`, `style`,
 * event handlers, `data-actions-*`, the host's `data-tsp-*`) is dropped.
 */
export function sanitizeElAttrs(value: unknown, tag: TspElTag = "div"): Readonly<Record<string, string | number>> {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
	const attrs: Record<string, string | number> = {};
	let count = 0;
	let valueBytes = 0;
	for (const [rawKey, rawValue] of Object.entries(value)) {
		if (count >= MAX_ATTRS) break;
		const key = rawKey.toLowerCase();
		if (key.length > 64) continue;
		if (key === "role") {
			if (typeof rawValue !== "string") continue;
			const role = cleanAttrString(rawValue);
			if (!role || role.length > 128 || !ROLE_VALUE.test(role)) continue;
			attrs.role = role;
			count++;
			continue;
		}
		if (key === "colspan" || key === "rowspan") {
			if (tag !== "td" && tag !== "th") continue;
			const span = positiveSpan(rawValue);
			if (span === undefined) continue;
			attrs[key === "colspan" ? "colSpan" : "rowSpan"] = span;
			count++;
			continue;
		}
		if (!DATA_ATTR.test(key) && !ARIA_ATTR.test(key)) continue;
		if (RESERVED_DATA[key] === true || RESERVED_DATA_PREFIXES.some(prefix => key.startsWith(prefix))) continue;
		const text = attrValue(rawValue);
		if (text === undefined || text.length > MAX_ATTR_VALUE) continue;
		if (valueBytes + text.length > MAX_ATTR_VALUE * 4) break;
		valueBytes += text.length;
		attrs[key] = text;
		count++;
	}
	return attrs;
}

/** A checkbox/radio control's inert state, from the `el` control props. */
export interface TspElControl {
	readonly type: "checkbox" | "radio";
	readonly checked: boolean;
	readonly disabled: boolean;
	readonly name?: string;
	readonly value?: string;
}

/** The control an `el input` draws; a non-radio type falls back to checkbox. */
export function elControl(props: Readonly<Record<string, unknown>>): TspElControl {
	const name = typeof props.name === "string" ? props.name.trim() : "";
	const value = typeof props.value === "string" ? cleanAttrString(props.value) : "";
	return {
		type: props.type === "radio" ? "radio" : "checkbox",
		checked: props.checked === true,
		disabled: props.disabled === true,
		...(name && CONTROL_NAME.test(name) ? { name } : {}),
		...(value ? { value: value.slice(0, MAX_ATTR_VALUE) } : {}),
	};
}

/** Strip control characters and surrounding whitespace from an attribute value. */
function cleanAttrString(value: string): string {
	return value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

/** A data/aria attribute value as a string, or undefined when unusable. */
function attrValue(value: unknown): string | undefined {
	if (typeof value === "string") return cleanAttrString(value);
	if (typeof value === "boolean") return value ? "true" : "false";
	if (typeof value === "number" && Number.isFinite(value)) return String(value);
	return undefined;
}

/** A table span: an integer 1–1000. */
function positiveSpan(value: unknown): number | undefined {
	const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
	if (!Number.isInteger(number) || number < 1 || number > 1000) return undefined;
	return number;
}
