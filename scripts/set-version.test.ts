import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { RUNTIME_CATALOG_KEYS, RUNTIME_PACKAGE_DIRS } from "./release-lines";
import { applyVersion } from "./set-version";

const roots: string[] = [];

function writeJson(root: string, rel: string, value: unknown): void {
	const file = path.join(root, rel);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify(value, null, "\t")}\n`);
}

function readJson(root: string, rel: string): Record<string, unknown> {
	return JSON.parse(fs.readFileSync(path.join(root, rel), "utf8")) as Record<string, unknown>;
}

function fixture(): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-set-version-"));
	roots.push(root);

	for (const pkg of RUNTIME_PACKAGE_DIRS) {
		writeJson(root, `${pkg}/package.json`, { name: `runtime-${path.basename(pkg)}`, version: "1.5.20" });
	}
	fs.writeFileSync(path.join(root, "Cargo.toml"), '[workspace.package]\nversion = "1.5.20"\n');
	fs.writeFileSync(path.join(root, "Cargo.lock"), '[[package]]\nname = "omp-test"\nversion = "1.5.20"\n');
	writeJson(root, "package.json", {
		workspaces: {
			catalog: Object.fromEntries(RUNTIME_CATALOG_KEYS.map(entry => [entry.key, "1.5.20"])),
		},
	});
	fs.writeFileSync(path.join(root, "README.md"), "![badge](https://img.shields.io/badge/zeta-1.5.20-blue)\n");

	const distributions = [
		{ dir: "editor/npm/editor", leaves: ["editor/npm/editor-windows-x64", "editor/npm/editor-linux-x64"] },
		{ dir: "termide/npm/ide", leaves: ["termide/npm/ide-windows-x64", "termide/npm/ide-linux-x64"] },
	] as const;
	for (const dist of distributions) {
		writeJson(root, `${dist.dir}/package.json`, {
			name: `@linxiraos/${path.basename(dist.dir)}`,
			version: "1.5.20",
			optionalDependencies: Object.fromEntries(
				dist.leaves.map(leaf => [`@linxiraos/${path.basename(leaf)}`, "1.5.20"]),
			),
		});
		for (const leaf of dist.leaves) {
			writeJson(root, `${leaf}/package.json`, { name: `@linxiraos/${path.basename(leaf)}`, version: "1.5.20" });
		}
	}

	writeJson(root, "terminal/package.json", { name: "linxira-zeta-terminal", version: "1.5.20" });
	writeJson(root, "terminal/package-lock.json", {
		name: "linxira-zeta-terminal",
		version: "1.5.20",
		packages: { "": { name: "linxira-zeta-terminal", version: "1.5.20" } },
	});
	writeJson(root, "desktop/package.json", { name: "zeta-desktop", version: "1.5.20" });
	writeJson(root, "desktop/package-lock.json", { name: "zeta-desktop", version: "1.5.20", packages: {} });

	return root;
}

afterEach(() => {
	for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("line-scoped version bump", () => {
	it("moves only zetaide manifests and pins", () => {
		const root = fixture();
		applyVersion("zetaide", "1.5.21", { root });

		for (const rel of [
			"termide/npm/ide/package.json",
			"termide/npm/ide-windows-x64/package.json",
			"termide/npm/ide-linux-x64/package.json",
			"editor/npm/editor/package.json",
			"editor/npm/editor-windows-x64/package.json",
			"editor/npm/editor-linux-x64/package.json",
		]) {
			expect(readJson(root, rel).version).toBe("1.5.21");
		}
		expect(readJson(root, "termide/npm/ide/package.json").optionalDependencies).toMatchObject({
			"@linxiraos/ide-windows-x64": "1.5.21",
			"@linxiraos/ide-linux-x64": "1.5.21",
		});
		expect(readJson(root, "packages/coding-agent/package.json").version).toBe("1.5.20");
		expect(readJson(root, "terminal/package.json").version).toBe("1.5.20");
		expect(readJson(root, "desktop/package.json").version).toBe("1.5.20");
	});

	it("moves only the Terminal manifests", () => {
		const root = fixture();
		applyVersion("terminal", "1.5.21", { root });

		expect(readJson(root, "terminal/package.json").version).toBe("1.5.21");
		const lock = readJson(root, "terminal/package-lock.json");
		expect(lock.version).toBe("1.5.21");
		expect((lock.packages as Record<string, Record<string, unknown>>)[""].version).toBe("1.5.21");
		expect(readJson(root, "termide/npm/ide/package.json").version).toBe("1.5.20");
		expect(readJson(root, "packages/coding-agent/package.json").version).toBe("1.5.20");
		expect(readJson(root, "desktop/package.json").version).toBe("1.5.20");
	});

	it("moves the runtime lockstep group but not components or desktop", () => {
		const root = fixture();
		applyVersion("zetacode", "1.5.21", { root });

		expect(readJson(root, "packages/coding-agent/package.json").version).toBe("1.5.21");
		for (const entry of RUNTIME_CATALOG_KEYS) {
			const rootPkg = readJson(root, "package.json");
			expect((rootPkg.workspaces as { catalog: Record<string, string> }).catalog[entry.key]).toBe("1.5.21");
		}
		expect(fs.readFileSync(path.join(root, "Cargo.toml"), "utf8")).toContain('version = "1.5.21"');
		expect(fs.readFileSync(path.join(root, "Cargo.lock"), "utf8")).toContain('version = "1.5.21"');
		expect(fs.readFileSync(path.join(root, "README.md"), "utf8")).toContain("badge/zeta-1.5.21-");
		expect(readJson(root, "termide/npm/ide/package.json").version).toBe("1.5.20");
		expect(readJson(root, "terminal/package.json").version).toBe("1.5.20");
		expect(readJson(root, "desktop/package.json").version).toBe("1.5.20");
	});
});
