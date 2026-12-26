/**
 * Tool card fold defaults: a write starts expanded, read/search cards start in
 * their compact preview and bash starts folded. Ctrl+O (the transcript's
 * expand flag) expands every card; a click's native fold wins over a default.
 */
import { describe, expect, test } from "bun:test";
import { type ToolNodeInput, type ToolNodeProps, toolNodeProps } from "../../../src/ui/transcript/tool-block";

function node(overrides: Partial<ToolNodeInput> & { readonly name: string }): ToolNodeProps {
	return toolNodeProps({
		label: overrides.name,
		view: {},
		status: "done",
		expanded: false,
		hasBody: true,
		...overrides,
	} as ToolNodeInput);
}

describe("tool card fold defaults", () => {
	test("write starts expanded; bash, read and the search tools start folded", () => {
		expect(node({ name: "write" }).collapsed).toBe(false);
		for (const name of ["bash", "read", "grep", "glob", "find", "edit"]) expect(node({ name }).collapsed).toBe(true);
	});

	test("Ctrl+O expands every card, and turning it off returns to the defaults", () => {
		for (const name of ["bash", "read", "write"]) expect(node({ name, expanded: true }).collapsed).toBe(false);
		expect(node({ name: "write", expanded: false }).collapsed).toBe(false);
		expect(node({ name: "bash", expanded: false }).collapsed).toBe(true);
	});

	test("a click's native fold wins over the default", () => {
		expect(node({ name: "write", fold: true }).collapsed).toBe(true);
		expect(node({ name: "bash", fold: false }).collapsed).toBe(false);
	});

	test("a view's explicit folded/open wins over the tool default", () => {
		expect(node({ name: "write", view: { folded: true } }).collapsed).toBe(true);
		expect(node({ name: "bash", view: { open: true } }).collapsed).toBe(false);
	});

	test("a body-less card has no fold state", () => {
		expect(node({ name: "write", hasBody: false }).collapsed).toBeUndefined();
	});
});
