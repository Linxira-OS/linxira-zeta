import { describe, expect, it } from "bun:test";
import { assertSpawnRole } from "../../src/tools/vibe";

describe("vibe role governance", () => {
	it("refuses a second worker for an existing role", () => {
		expect(() => assertSpawnRole("docs", { id: "docs-1", state: "idle" }, {})).toThrow(/already belongs to docs-1/);
	});

	it("refuses a new generation while the role is running", () => {
		expect(() => assertSpawnRole("docs", { id: "docs-1", state: "running" }, { newGeneration: true })).toThrow(
			/live turn/,
		);
	});

	it("allows a new generation after the role is idle", () => {
		expect(() => assertSpawnRole("docs", { id: "docs-1", state: "idle" }, { newGeneration: true })).not.toThrow();
	});

	it("refuses an undeclared role", () => {
		expect(() => assertSpawnRole("registry-audit", undefined, {})).toThrow(/not defined/);
	});

	it("allows declaring a durable module role", () => {
		expect(() => assertSpawnRole("registry", undefined, { newRole: true })).not.toThrow();
	});

	it("does not treat newRole as permission to duplicate an existing role", () => {
		expect(() => assertSpawnRole("docs", { id: "docs-1", state: "idle" }, { newRole: true })).toThrow(
			/already belongs/,
		);
	});
});
