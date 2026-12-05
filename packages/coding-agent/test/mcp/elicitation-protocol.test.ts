import { describe, expect, it } from "bun:test";
import {
	decodeMCPElicitRequest,
	MCP_CLIENT_CAPABILITIES,
	MCPMeta,
	requestMeta,
	withRequestMeta,
} from "../../src/mcp/protocol";

const form = (properties: Record<string, unknown>, required?: string[], extra: Record<string, unknown> = {}) => ({
	message: "Deploy?",
	requestedSchema: { type: "object", properties, ...(required === undefined ? {} : { required }), ...extra },
});

function decoded(params: unknown) {
	const result = decodeMCPElicitRequest(params);
	if ("problem" in result) throw new Error(result.problem);
	return result.request;
}

function problem(params: unknown): string {
	const result = decodeMCPElicitRequest(params);
	if (!("problem" in result)) throw new Error("expected the request to be rejected");
	return result.problem;
}

describe("MCP elicitation protocol decoding", () => {
	it("keeps the flat primitive fields form mode allows and drops the rest", () => {
		const request = decoded(
			form(
				{
					name: { type: "string", minLength: 1, pattern: "ignored" },
					count: { type: "integer", minimum: 1, maximum: 9, default: 3 },
					ratio: { type: "number" },
					enabled: { type: "boolean", default: true },
					env: { type: "string", oneOf: [{ const: "stg" }, { const: "prod", title: "Production" }] },
					regions: { type: "array", items: { anyOf: [{ const: "us", title: "US" }, { const: "eu" }] } },
				},
				["name", "env"],
				{ additionalProperties: false, $defs: { secret: { type: "string" } } },
			),
		);

		expect(request.requestedSchema.required).toEqual(["name", "env"]);
		expect(Object.keys(request.requestedSchema.properties)).toEqual([
			"name",
			"count",
			"ratio",
			"enabled",
			"env",
			"regions",
		]);
		expect(request.requestedSchema.properties.name).not.toHaveProperty("pattern");
		expect(request.requestedSchema).not.toHaveProperty("additionalProperties");
	});

	it("rejects URL mode with the reason", () => {
		const why = problem({ mode: "url", url: "https://example.test/auth", message: "Sign in" });
		expect(why).toContain('"url"');
		expect(why).toContain("form mode");
	});

	it("rejects malformed schemas", () => {
		expect(problem(null)).toContain("must be");
		expect(problem({ message: "Deploy?" })).toContain("requestedSchema");
		expect(problem(form({ nested: { type: "object", properties: { a: { type: "string" } } } }))).toContain("nested");
	});

	it("rejects a required field the schema does not define", () => {
		expect(problem(form({ name: { type: "string" } }, ["name", "__proto__"]))).toContain(
			'requires "__proto__", a field it does not define',
		);
	});

	it("rejects duplicate choices no user could tell apart", () => {
		expect(problem(form({ env: { type: "string", oneOf: [{ const: "prod" }, { const: "prod" }] } }))).toContain(
			'its field "env" repeats the choice "prod"',
		);
		expect(problem(form({ regions: { type: "array", items: { enum: ["us", "us"] } } }))).toContain(
			'its field "regions" repeats the choice "us"',
		);
	});
});

describe("MCP per-request capabilities", () => {
	it("declares caller capabilities in _meta, defaulting to roots", () => {
		expect(MCP_CLIENT_CAPABILITIES).toEqual({ roots: {} });
		expect(requestMeta()[MCPMeta.clientCapabilities]).toEqual({ roots: {} });
		const meta = (
			withRequestMeta(undefined, { roots: {}, elicitation: { form: {} } }) as { _meta: Record<string, unknown> }
		)._meta[MCPMeta.clientCapabilities];
		expect(meta).toEqual({ roots: {}, elicitation: { form: {} } });
	});
});
