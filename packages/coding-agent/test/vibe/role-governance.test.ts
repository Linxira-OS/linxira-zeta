import { describe, expect, it } from "bun:test";
import type { TeamCatalogMarker } from "../../src/team/catalog";
import { assertSpawnRole } from "../../src/tools/vibe";

const catalog: TeamCatalogMarker = {
	schemaVersion: 2,
	kind: "team",
	teamId: "team-1",
	name: "Team",
	projects: [
		{
			id: "repo",
			name: "repo",
			kind: "git",
			root: "repos/repo",
			modules: [{ id: "docs", paths: ["docs/**"] }],
		},
	],
	roles: [
		{
			id: "docs",
			purpose: "documentation",
			lifecycle: "resident",
			scopes: [{ projectId: "repo", modules: ["docs"] }],
			write: true,
		},
		{
			id: "legacy",
			purpose: "unscoped migrated worker",
			lifecycle: "resident",
			scopes: [],
			write: false,
		},
	],
	policy: {
		defaultLifecycle: "ephemeral",
		maxResidents: 4,
		allowCrossProjectRead: true,
		requireModuleScope: true,
	},
};

describe("vibe role governance", () => {
	it("refuses a second worker for an existing role", () => {
		expect(() => assertSpawnRole("docs", { id: "docs-1", state: "idle" }, { catalog })).toThrow(
			/already belongs to docs-1/,
		);
	});

	it("refuses a new generation while the role is running", () => {
		expect(() =>
			assertSpawnRole("docs", { id: "docs-1", state: "running" }, { newGeneration: true, catalog }),
		).toThrow(/live turn/);
	});

	it("allows a new generation after the role is idle", () => {
		expect(() =>
			assertSpawnRole("docs", { id: "docs-1", state: "idle" }, { newGeneration: true, catalog }),
		).not.toThrow();
	});

	it("rejects a role missing from the catalog and lists the available roles", () => {
		expect(() => assertSpawnRole("registry-audit", undefined, { catalog })).toThrow(
			/not in the team catalog.*Available roles: docs, legacy/,
		);
	});

	it("rejects a catalog role without a project/module scope", () => {
		expect(() => assertSpawnRole("legacy", undefined, { catalog })).toThrow(/no project\/module scope/);
	});

	it("allows a declared catalog role with a real scope", () => {
		expect(() => assertSpawnRole("docs", undefined, { catalog })).not.toThrow();
	});

	it("requires team.upgrade before spawning in a v1 team", () => {
		expect(() => assertSpawnRole("docs", undefined, { legacyTeamId: "team-1" })).toThrow(/schema v1.*team\.upgrade/);
	});

	it("keeps plain Vibe (no team catalog) able to start a durable role without newRole", () => {
		expect(() => assertSpawnRole("registry", undefined, {})).not.toThrow();
	});
});
