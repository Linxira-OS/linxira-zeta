import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { checkComponentVersions } from "./check-component-versions";

const roots: string[] = [];

function fixture(): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-component-versions-"));
	roots.push(root);
	return root;
}

afterEach(() => {
	for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function writeJson(root: string, rel: string, value: unknown): void {
	const file = path.join(root, rel);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify(value, null, "\t")}\n`);
}

function writeBinary(root: string, rel: string, version: string): Buffer {
	const file = path.join(root, rel);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const bytes = Buffer.from(`\x00prefix ${version} (termide 0.49.0) suffix\x00`, "latin1");
	fs.writeFileSync(file, bytes);
	return bytes;
}

function writeStamp(root: string, rel: string, version: string, bytes: Buffer): void {
	const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
	writeJson(root, rel, { version, sha256 });
}

function zetaideFixture(version = "1.5.21", payloadVersion = version, stampVersion = version): string {
	const root = fixture();
	const leaves = [
		["termide/npm/ide", "@linxiraos/ide", ["termide/npm/ide-windows-x64", "termide/npm/ide-linux-x64"]],
		["editor/npm/editor", "@linxiraos/editor", ["editor/npm/editor-windows-x64", "editor/npm/editor-linux-x64"]],
	] as const;
	for (const [dir, name, leafDirs] of leaves) {
		const leavesValue = leafDirs.map((leaf, index) => ({
			dir: leaf,
			name: `${name}-${index === 0 ? "windows" : "linux"}-x64`,
		}));
		writeJson(root, `${dir}/package.json`, {
			name,
			version,
			optionalDependencies: Object.fromEntries(leavesValue.map(leaf => [leaf.name, version])),
		});
		for (const leaf of leavesValue) {
			writeJson(root, `${leaf.dir}/package.json`, { name: leaf.name, version });
		}
	}
	const payloads: Array<[string, string | null]> = [
		["termide/npm/ide-linux-x64/bin/termide-linux-x64", "termide/npm/ide-linux-x64/bin/termide-linux-x64.stamp.json"],
		["termide/npm/ide-windows-x64/bin/termide.exe", "termide/npm/ide-windows-x64/bin/termide.exe.stamp.json"],
		["editor/npm/editor-linux-x64/bin/termide-editor-linux-x64", null],
		["editor/npm/editor-windows-x64/bin/termide-editor.exe", null],
	];
	for (const [binary, stamp] of payloads) {
		const bytes = writeBinary(root, binary, payloadVersion);
		if (stamp) writeStamp(root, stamp, stampVersion, bytes);
	}
	fs.mkdirSync(path.join(root, "termide"), { recursive: true });
	fs.writeFileSync(
		path.join(root, "termide/build.rs"),
		'println!("cargo:rerun-if-changed=npm/ide/package.json");\n// termide/npm/ide/package.json\n',
	);
	return root;
}

describe("zetaide component version gate", () => {
	it("accepts manifests, exact pins and payloads at 1.5.21", () => {
		const report = checkComponentVersions("zetaide", { root: zetaideFixture() });
		expect(report.ok).toBe(true);
		expect(report.version).toBe("1.5.21");
		expect(report.problems).toEqual([]);
	});

	it("fails when the payload still reports the previous product version", () => {
		const report = checkComponentVersions("zetaide", {
			root: zetaideFixture("1.5.21", "1.5.20", "1.5.21"),
		});
		expect(report.ok).toBe(false);
		expect(report.problems.map(problem => problem.code)).toContain("payload-version");
	});

	it("fails when a stamp was not rebuilt with the payload", () => {
		const report = checkComponentVersions("zetaide", {
			root: zetaideFixture("1.5.21", "1.5.21", "1.5.12"),
		});
		expect(report.problems.map(problem => problem.code)).toContain("payload-stamp-version");
	});

	it("fails when a payload binary is missing", () => {
		const root = zetaideFixture();
		fs.rmSync(path.join(root, "editor/npm/editor-windows-x64/bin/termide-editor.exe"));
		const report = checkComponentVersions("zetaide", { root });
		expect(report.problems.map(problem => problem.code)).toContain("payload-missing");
	});

	it("fails when the payload is not built from the zetaide manifest", () => {
		const root = zetaideFixture();
		fs.writeFileSync(path.join(root, "termide/build.rs"), "// old: packages/coding-agent/package.json\n");
		const report = checkComponentVersions("zetaide", { root });
		expect(report.problems.map(problem => problem.code)).toContain("version-source");
	});

	it("can inspect manifests without the payload gate", () => {
		const report = checkComponentVersions("zetaide", {
			root: zetaideFixture("1.5.21", "1.5.20", "1.5.12"),
			manifestsOnly: true,
		});
		expect(report.ok).toBe(true);
	});
});

describe("Terminal component version gate", () => {
	function terminalFixture(version = "1.5.21", lockVersion = version): string {
		const root = fixture();
		writeJson(root, "terminal/package.json", { name: "linxira-zeta-terminal", version });
		writeJson(root, "terminal/package-lock.json", {
			name: "linxira-zeta-terminal",
			version: lockVersion,
			packages: { "": { name: "linxira-zeta-terminal", version: lockVersion } },
		});
		return root;
	}

	it("requires package and lock root versions to agree", () => {
		expect(checkComponentVersions("terminal", { root: terminalFixture() }).ok).toBe(true);

		const report = checkComponentVersions("terminal", { root: terminalFixture("1.5.21", "1.5.20") });
		expect(report.ok).toBe(false);
		expect(report.problems.map(problem => problem.code)).toEqual(
			expect.arrayContaining(["lock-version", "lock-root-version"]),
		);
	});
});
