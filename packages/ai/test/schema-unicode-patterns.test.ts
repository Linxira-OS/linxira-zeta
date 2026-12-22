import { describe, expect, it } from "bun:test";
import type { Tool, ToolCall } from "@linxiraos/pi-ai/types";
import {
	isJsonSchemaValueValid,
	isValidJsonSchema,
	schemaDefinesProperty,
	validateJsonSchemaValue,
} from "@linxiraos/pi-ai/utils/schema";
import { validateToolArguments } from "@linxiraos/pi-ai/utils/validation";

describe("Unicode-aware JSON Schema patterns", () => {
	it("matches Unicode property escapes in string patterns", () => {
		const schema = { type: "string", pattern: "^\\p{L}+$" };
		expect(isJsonSchemaValueValid(schema, "héllo")).toBe(true);
		expect(isJsonSchemaValueValid(schema, "日本語")).toBe(true);
		expect(isJsonSchemaValueValid(schema, "héllo1")).toBe(false);
	});

	it("matches Unicode property escapes in patternProperties keys", () => {
		const schema = {
			type: "object",
			patternProperties: { "^\\p{L}+$": { type: "integer" } },
			additionalProperties: false,
		};
		expect(isJsonSchemaValueValid(schema, { 名前: 1, café: 2 })).toBe(true);
		expect(isJsonSchemaValueValid(schema, { 名前: "one" })).toBe(false);
		expect(isJsonSchemaValueValid(schema, { 名前1: 1 })).toBe(false);
		expect(schemaDefinesProperty(schema, "名前")).toBe(true);
	});

	it("validates tool calls whose schema uses Unicode property escapes", () => {
		const tool: Tool = {
			name: "unicode_demo",
			description: "",
			parameters: {
				type: "object",
				properties: { name: { type: "string", pattern: "^\\p{L}+$" } },
				required: ["name"],
				additionalProperties: false,
			},
		};
		const call: ToolCall = {
			type: "toolCall",
			id: "call-unicode-pattern",
			name: "unicode_demo",
			arguments: { name: "名前" },
		};
		expect(validateToolArguments(tool, call)).toEqual({ name: "名前" });
	});

	it("reports the offending pattern and regex error", () => {
		const result = validateJsonSchemaValue({ type: "string", pattern: "(" }, "value");
		expect(result.success).toBe(false);
		expect(result.issues[0]).toMatchObject({ keyword: "pattern", path: [] });
		expect(result.issues[0]?.message).toContain('"("');
		expect(result.issues[0]?.message).toMatch(/invalid regular expression/i);

		const patterned = validateJsonSchemaValue({ type: "object", patternProperties: { "(": {} } }, { value: 1 });
		expect(patterned.success).toBe(false);
		expect(patterned.issues[0]).toMatchObject({ keyword: "patternProperties", path: [] });
		expect(patterned.issues[0]?.message).toContain("patternProperties");
		expect(patterned.issues[0]?.message).toContain('"("');
	});

	it("keeps legacy patterns that only compile without Unicode mode", () => {
		const schema = { type: "string", pattern: "^\\Z$" };
		expect(isJsonSchemaValueValid(schema, "Z")).toBe(true);
		expect(isValidJsonSchema(schema)).toBe(true);
	});

	it("accepts Unicode patterns in the meta-validator and rejects malformed ones", () => {
		expect(isValidJsonSchema({ type: "string", pattern: "^\\p{L}+$" })).toBe(true);
		expect(isValidJsonSchema({ type: "string", pattern: "(" })).toBe(false);
	});
});
