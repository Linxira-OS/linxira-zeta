import { describe, expect, it } from "bun:test";
import {
	assertVersionSelectable,
	COMPONENT_RELEASE_LINES,
	isOwnerReservedVersion,
	parseReleaseTag,
	RELEASE_LINES,
	tagBelongsToLine,
	tagForLine,
} from "./release-lines";
import { selectLatestZetaTag } from "./release";

describe("release-line tag ownership", () => {
	it("assigns each tag namespace to exactly one line", () => {
		expect(parseReleaseTag("v1.5.21")).toMatchObject({ line: "zetacode", version: "1.5.21", prerelease: null });
		expect(parseReleaseTag("zetaide-v1.5.21")).toMatchObject({ line: "zetaide", version: "1.5.21" });
		expect(parseReleaseTag("zeta-terminal-v1.5.21")).toMatchObject({
			line: "terminal",
			version: "1.5.21",
		});
		expect(tagBelongsToLine("zetaide-v1.5.21", "zetacode")).toBe(false);
		expect(tagBelongsToLine("zeta-terminal-v1.5.21", "zetaide")).toBe(false);
		expect(tagBelongsToLine("v1.5.21", "terminal")).toBe(false);
	});

	it("rejects tags outside the three namespaces", () => {
		for (const tag of ["1.5.21", "v1.5", "editor-v1.5.21", "suite-v1.5.21", "zetaide-v", "zetaide-1.5.21"]) {
			expect(parseReleaseTag(tag)).toBeNull();
		}
	});

	it("builds the line tag from an explicit version", () => {
		expect(tagForLine("zetacode", "1.5.21")).toBe("v1.5.21");
		expect(tagForLine("zetaide", "v1.5.21")).toBe("zetaide-v1.5.21");
		expect(tagForLine("terminal", "1.5.21")).toBe("zeta-terminal-v1.5.21");
	});
});

describe("owner-reserved 1.6.0", () => {
	it("is never auto-selected", () => {
		expect(isOwnerReservedVersion("1.6.0")).toBe(true);
		expect(isOwnerReservedVersion("v1.6.0")).toBe(true);
		expect(isOwnerReservedVersion("1.6.1")).toBe(false);
		expect(() => assertVersionSelectable("1.6.0")).toThrow(/reserved/);
		expect(() => assertVersionSelectable("1.6.0", { ownerConfirmed: true })).not.toThrow();
	});
});

describe("line registry scope", () => {
	it("keeps desktop out of every line", () => {
		for (const line of Object.values(RELEASE_LINES)) {
			for (const manifest of [...line.manifests, ...(line.lockManifests ?? [])]) {
				expect(manifest.startsWith("desktop/")).toBe(false);
			}
			for (const asset of line.assets) expect(asset.startsWith("zeta-desktop")).toBe(false);
		}
	});

	it("gives each component its own tag prefix, scope key and workflow", () => {
		for (const line of COMPONENT_RELEASE_LINES) {
			const entry = RELEASE_LINES[line];
			expect(entry.tagPrefix.startsWith("zeta")).toBe(true);
			expect(entry.scopeKey).not.toBe("releases");
			expect(entry.releaseWorkflow).not.toBe(".github/workflows/ci.yml");
		}
		expect(RELEASE_LINES["zetacode"].tagPrefix).toBe("v");
		expect(RELEASE_LINES["zetacode"].scopeKey).toBe("releases");
		expect(RELEASE_LINES.zetaide.manifests).toContain("editor/npm/editor/package.json");
		expect(RELEASE_LINES.zetaide.manifests).toContain("termide/npm/ide/package.json");
		expect(RELEASE_LINES.terminal.lockManifests).toContain("terminal/package-lock.json");
	});
});

describe("Zetacode tag selection ignores component tags", () => {
	it("still finds the latest v* tag when component tags are present", () => {
		const lines = [
			"zeta-terminal-v1.5.30\0chore: bump terminal version to 1.5.30",
			"zetaide-v1.5.29\0chore: bump zetaide version to 1.5.29",
			"v1.5.21\0chore: bump version to 1.5.21",
		].join("\n");
		expect(selectLatestZetaTag(lines)).toBe("v1.5.21");
	});

	it("does not treat a component tag as a Zetacode baseline", () => {
		expect(selectLatestZetaTag("zetaide-v1.5.21\0chore: bump zetaide version to 1.5.21")).toBeNull();
		expect(selectLatestZetaTag("zeta-terminal-v1.5.21\0chore: bump terminal version to 1.5.21")).toBeNull();
	});
});
