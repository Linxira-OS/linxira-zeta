import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	collectZipEntries,
	distCopyFilter,
	GHOSTTY_VT_ARTIFACTS,
	ghosttyVtArtifact,
	type GhosttyVtArtifact,
	GUIDE_FILES,
	packageArtifactBaseName,
	packageTerminalMyGo,
	parseCliVersionOutput,
	parsePackageVariant,
	platformBinaryNames,
	probeCLIVersion,
	resolveGhosttyVt,
	RUNTIME_PREREQUISITES_FILE,
	readWaveVersion,
	runtimePrerequisitesText,
	sha256File,
	type PlatformBinaryNames,
	validateCLI,
	validateDistPayload,
	validateIDE,
	validatePackageVersions,
	validatePayload,
	verifySha256File,
	writePackagedDocs,
} from "./package-terminal-mygo";
import { writeZip } from "./packaging/zip";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const FIXTURE_GHOSTTY_VT = "zeta deterministic libghostty-vt fixture v1\n";
const FIXTURE_GHOSTTY_VT_SHA256 = "c7c96cd6edf854d3346e9802931ef34bae8b04af7002be63ba973dff660fe78a";

function tempDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-terminal-package-"));
	return dir;
}

function writeFile(file: string, contents: string | Uint8Array): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, contents);
}

function waveBinary(version: string): Buffer {
	return Buffer.from(`\x00go1.27.5\x00build\t-ldflags="-s -w -X main.WaveVersion=${version}"\n\x00`, "latin1");
}

function standaloneBinary(platform = "win-x64"): Buffer {
	// Native executable magic for the target platform with no Bun shim
	// markers; probes are injected in unit tests, except where a test
	// deliberately runs a script shim.
	const magic = platform.startsWith("win") ? Buffer.from("MZ", "latin1") : Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
	return Buffer.concat([magic, Buffer.alloc(96, 0)]);
}

function readCentralEntryModes(zipPath: string): Map<string, { host: number; mode: number }> {
	const bytes = fs.readFileSync(zipPath);
	let eocd = -1;
	for (let offset = bytes.length - 22; offset >= 0; offset--) {
		if (bytes.readUInt32LE(offset) === 0x06054b50) {
			eocd = offset;
			break;
		}
	}
	if (eocd < 0) throw new Error(`missing end of central directory in ${zipPath}`);
	const count = bytes.readUInt16LE(eocd + 10);
	let offset = bytes.readUInt32LE(eocd + 16);
	const entries = new Map<string, { host: number; mode: number }>();
	for (let index = 0; index < count; index++) {
		if (bytes.readUInt32LE(offset) !== 0x02014b50) {
			throw new Error(`bad central directory signature at offset ${offset}`);
		}
		const versionMadeBy = bytes.readUInt16LE(offset + 4);
		const externalAttributes = bytes.readUInt32LE(offset + 38);
		const nameLength = bytes.readUInt16LE(offset + 28);
		const extraLength = bytes.readUInt16LE(offset + 30);
		const commentLength = bytes.readUInt16LE(offset + 32);
		const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
		entries.set(name, { host: versionMadeBy >>> 8, mode: (externalAttributes >>> 16) & 0xffff });
		offset += 46 + nameLength + extraLength + commentLength;
	}
	return entries;
}

interface FixtureOptions {
	platform?: string;
	version?: string;
	terminalManifestVersion?: string;
	cliVersion?: string;
	title?: string;
	wavesrvVersion?: string;
	wshVersion?: string;
	omitWavesrv?: boolean;
	omitWsh?: boolean;
	omitIde?: boolean;
	ideBytes?: Buffer;
}

interface PayloadFixture {
	root: string;
	dist: string;
	cli: string;
	ide: string;
	host: string;
	ghosttyVtFile: string;
	ghosttyVtArtifact: GhosttyVtArtifact;
	platform: string;
	version: string;
	cliVersion: string;
	names: PlatformBinaryNames;
}

function payloadFixture(options: FixtureOptions = {}): PayloadFixture {
	const platform = options.platform ?? "win-x64";
	const version = options.version ?? "1.5.27";
	const cliVersion = options.cliVersion ?? "1.5.35";
	const names = platformBinaryNames(platform, version);
	const root = tempDir();
	writeFile(
		path.join(root, "terminal/package.json"),
		JSON.stringify({ name: "linxira-zeta-terminal", version: options.terminalManifestVersion ?? version }),
	);
	writeFile(
		path.join(root, "packages/coding-agent/package.json"),
		JSON.stringify({ name: "@linxiraos/zeta", version: cliVersion }),
	);
	writeFile(path.join(root, "terminal/mygo-trial/guide/user-guide.md"), "# Zeta Terminal User Guide\n");
	writeFile(path.join(root, "terminal/mygo-trial/guide/user-guide.zh-CN.md"), "# Zeta Terminal 用户指南\n");
	for (const name of ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.txt"]) {
		writeFile(path.join(root, name), `${name}\n`);
	}

	const dist = path.join(root, "dist");
	writeFile(
		path.join(dist, "frontend/index.html"),
		`<!doctype html><html><head><title>${options.title ?? "Zeta Terminal"}</title></head><body></body></html>`,
	);
	if (!options.omitWavesrv) {
		writeFile(path.join(dist, "bin", names.wavesrvName), waveBinary(options.wavesrvVersion ?? version));
	}
	if (!options.omitWsh) {
		writeFile(path.join(dist, "bin", names.wshName), waveBinary(options.wshVersion ?? version));
	}
	const host = path.join(root, "build", names.hostBinary);
	writeFile(host, standaloneBinary(platform));
	const cli = path.join(root, "build", names.cliName);
	writeFile(cli, standaloneBinary(platform));
	const ide = path.join(root, "build", names.ideName);
	if (!options.omitIde) writeFile(ide, options.ideBytes ?? standaloneBinary(platform));
	const ghosttyVtFile = path.join(root, "build", "ghostty-vt-fixture.bin");
	writeFile(ghosttyVtFile, FIXTURE_GHOSTTY_VT);
	const ghosttyVtFixture: GhosttyVtArtifact = {
		name: names.isWin ? "ghostty-vt.dll" : "libghostty-vt.so",
		sha256: FIXTURE_GHOSTTY_VT_SHA256,
		url: "https://invalid.example/ghostty-vt-fixture",
	};
	return {
		root,
		dist,
		cli,
		ide,
		host,
		ghosttyVtFile,
		ghosttyVtArtifact: ghosttyVtFixture,
		platform,
		version,
		cliVersion,
		names,
	};
}

describe("Terminal package payload validation", () => {
	test("accepts complete Windows and Linux payloads and verifies CLI version", async () => {
		for (const platform of ["win-x64", "linux-x64"]) {
			const fixture = payloadFixture({ platform });
			const validated = await validatePayload({
				root: fixture.root,
				platform: fixture.platform,
				version: fixture.version,
				dist: fixture.dist,
				cli: fixture.cli,
				ide: fixture.ide,
				probeCLI: async () => fixture.cliVersion,
			});
			expect(validated.variant).toBe("full");
			expect(validated.wavesrvVersion).toBe("1.5.27");
			expect(validated.wshVersion).toBe("1.5.27");
			expect(validated.expectedCliVersion).toBe("1.5.35");
			expect(validated.cliVersion).toBe("1.5.35");
			expect(validated.idePath).toBe(path.resolve(fixture.ide));
			expect(path.basename(validated.wavesrvPath)).toBe(fixture.names.wavesrvName);
			expect(path.basename(validated.wshPath)).toBe(fixture.names.wshName);
		}
	});

	test("accepts a pure payload without CLI, IDE, or Zetacode manifest", async () => {
		for (const platform of ["win-x64", "linux-x64"]) {
			const fixture = payloadFixture({ platform });
			fs.rmSync(path.join(fixture.root, "packages/coding-agent/package.json"));
			const validated = await validatePayload({
				root: fixture.root,
				platform: fixture.platform,
				version: fixture.version,
				variant: "pure",
				dist: fixture.dist,
			});
			expect(validated.variant).toBe("pure");
			expect(validated.expectedCliVersion).toBeUndefined();
			expect(validated.cliVersion).toBeUndefined();
			expect(validated.idePath).toBeUndefined();
			expect(validated.wavesrvVersion).toBe("1.5.27");
		}
	});

	test("requires --cli and --ide for full packages and rejects missing or mismatched zetaide", async () => {
		const fixture = payloadFixture();
		await expect(
			validatePayload({
				root: fixture.root,
				platform: fixture.platform,
				version: fixture.version,
				dist: fixture.dist,
				ide: fixture.ide,
				probeCLI: async () => fixture.cliVersion,
			}),
		).rejects.toThrow(/full package requires --cli <zetacode binary>/u);
		await expect(
			validatePayload({
				root: fixture.root,
				platform: fixture.platform,
				version: fixture.version,
				dist: fixture.dist,
				cli: fixture.cli,
				probeCLI: async () => fixture.cliVersion,
			}),
		).rejects.toThrow(/full package requires --ide <zetaide binary>/u);
		await expect(
			validatePayload({
				root: fixture.root,
				platform: fixture.platform,
				version: fixture.version,
				dist: fixture.dist,
				cli: fixture.cli,
				ide: path.join(fixture.root, "missing-ide.exe"),
				probeCLI: async () => fixture.cliVersion,
			}),
		).rejects.toThrow(/zetaide binary not found/u);

		const wrongPlatform = payloadFixture({ ideBytes: standaloneBinary("linux-x64") });
		await expect(
			validatePayload({
				root: wrongPlatform.root,
				platform: wrongPlatform.platform,
				version: wrongPlatform.version,
				dist: wrongPlatform.dist,
				cli: wrongPlatform.cli,
				ide: wrongPlatform.ide,
				probeCLI: async () => wrongPlatform.cliVersion,
			}),
		).rejects.toThrow(/zetaide binary.*not a Windows PE executable.*win-x64/u);

		const wrongCli = path.join(tempDir(), "zetacode");
		writeFile(wrongCli, standaloneBinary("linux-x64"));
		await expect(
			validateCLI({
				cli: wrongCli,
				expectedVersion: fixture.cliVersion,
				platform: "win-x64",
				probe: async () => fixture.cliVersion,
			}),
		).rejects.toThrow(/not a Windows PE executable/u);
	});

	test("validates zetaide as a standalone target-platform executable without executing it", async () => {
		const linux = payloadFixture({ platform: "linux-x64" });
		expect(await validateIDE({ ide: linux.ide, platform: "linux-x64" })).toBe(path.resolve(linux.ide));

		const wrapper = path.join(tempDir(), "zetaide.cmd");
		writeFile(wrapper, "@echo off\r\n");
		await expect(validateIDE({ ide: wrapper, platform: "win-x64" })).rejects.toThrow(/wrapper\/shim/u);

		const shim = path.join(tempDir(), "zetaide.exe");
		writeFile(
			shim,
			Buffer.concat([
				Buffer.from("MZ", "latin1"),
				Buffer.from("\0bun_shim_impl\0could not find bin metadata file\0", "latin1"),
			]),
		);
		await expect(validateIDE({ ide: shim, platform: "win-x64" })).rejects.toThrow(/Bun bin shim/u);

		const script = path.join(tempDir(), "zetaide");
		writeFile(script, "#!/bin/sh\necho zetaide\n");
		await expect(validateIDE({ ide: script, platform: "linux-x64" })).rejects.toThrow(
			/not a standalone executable binary/u,
		);

		const missing = path.join(tempDir(), "no-zetaide");
		await expect(validateIDE({ ide: missing, platform: "linux-x64" })).rejects.toThrow(/zetaide binary not found/u);
	});

	test("rejects a non-Zeta Terminal frontend build", async () => {
		const fixture = payloadFixture({ title: "Wave Terminal" });
		await expect(
			validateDistPayload({ platform: fixture.platform, version: fixture.version, dist: fixture.dist }),
		).rejects.toThrow(/not a Zeta Terminal build/u);
	});

	test("requires the platform wavesrv binary at the package version", async () => {
		const stale = payloadFixture({ wavesrvVersion: "1.5.26" });
		await expect(
			validateDistPayload({ platform: stale.platform, version: stale.version, dist: stale.dist }),
		).rejects.toThrow(/WaveVersion 1\.5\.26 != package version 1\.5\.27/u);

		const missing = payloadFixture({ omitWavesrv: true });
		await expect(
			validateDistPayload({ platform: missing.platform, version: missing.version, dist: missing.dist }),
		).rejects.toThrow(/required windows wavesrv binary not found/u);
	});

	test("requires the target wsh binary when wsh files exist and rejects stale wsh versions", async () => {
		const stale = payloadFixture({ wshVersion: "1.5.26" });
		await expect(
			validateDistPayload({ platform: stale.platform, version: stale.version, dist: stale.dist }),
		).rejects.toThrow(/WaveVersion 1\.5\.26 != package version 1\.5\.27/u);

		const staleOnly = payloadFixture({ omitWsh: true });
		writeFile(path.join(staleOnly.dist, "bin", "wsh-1.5.26-windows.x64.exe"), waveBinary("1.5.26"));
		await expect(
			validateDistPayload({ platform: staleOnly.platform, version: staleOnly.version, dist: staleOnly.dist }),
		).rejects.toThrow(/required windows wsh binary for 1\.5\.27 not found/u);

		const minimal = payloadFixture({ omitWsh: true });
		const validated = await validateDistPayload({
			platform: minimal.platform,
			version: minimal.version,
			dist: minimal.dist,
		});
		expect(validated.wshPath).toBe("");
		expect(validated.wavesrvVersion).toBe("1.5.27");
	});

	test("rejects missing CLI, CLI version drift, and manifest drift", async () => {
		const fixture = payloadFixture();
		await expect(
			validateCLI({
				cli: path.join(fixture.root, "missing.exe"),
				expectedVersion: "1.5.35",
				probe: async () => "1.5.35",
			}),
		).rejects.toThrow(/zetacode CLI not found/u);
		await expect(
			validateCLI({
				cli: fixture.cli,
				expectedVersion: "1.5.35",
				probe: async () => "1.5.34",
			}),
		).rejects.toThrow(/CLI reports 1\.5\.34, expected 1\.5\.35/u);

		const drifted = payloadFixture({ terminalManifestVersion: "1.5.26" });
		await expect(
			validatePayload({
				root: drifted.root,
				platform: drifted.platform,
				version: drifted.version,
				dist: drifted.dist,
				cli: drifted.cli,
				probeCLI: async () => drifted.cliVersion,
			}),
		).rejects.toThrow(/does not match terminal\/package\.json 1\.5\.26/u);
		expect(await validatePackageVersions(fixture.root, fixture.version)).toBe("1.5.35");
	});

	test("parses CLI --version output and reads linked WaveVersion markers", () => {
		expect(parseCliVersionOutput("zetacode/1.5.35\n")).toBe("1.5.35");
		expect(parseCliVersionOutput("zeta v1.5.35")).toBe("1.5.35");
		expect(parseCliVersionOutput("not a version")).toBeUndefined();
		expect(readWaveVersion(waveBinary("1.5.27"))).toBe("1.5.27");
		expect(readWaveVersion(Buffer.from("plain bytes", "latin1"))).toBeUndefined();
	});

	test("rejects node_modules/.bin shims, Bun shims, and wrapper scripts before probing", async () => {
		const fixture = payloadFixture();
		let probed = false;
		const probe = async () => {
			probed = true;
			return fixture.cliVersion;
		};
		const shimBytes = Buffer.concat([
			Buffer.from("MZ", "latin1"),
			Buffer.from("\0bun_shim_impl\0could not find bin metadata file\0", "latin1"),
		]);

		const binDir = path.join(fixture.root, "node_modules", ".bin");
		const binShim = path.join(binDir, "zetacode.exe");
		writeFile(binShim, shimBytes);
		writeFile(path.join(binDir, "zetacode.bunx"), "@linxiraos\\zeta\\src\\cli.ts");
		await expect(validateCLI({ cli: binShim, expectedVersion: fixture.cliVersion, probe })).rejects.toThrow(
			/node_modules\/\.bin.*shim/u,
		);

		const copiedShim = path.join(tempDir(), "zetacode.exe");
		writeFile(copiedShim, shimBytes);
		await expect(validateCLI({ cli: copiedShim, expectedVersion: fixture.cliVersion, probe })).rejects.toThrow(
			/Bun bin shim/u,
		);

		const sidecarOnly = path.join(tempDir(), "zetacode.exe");
		writeFile(sidecarOnly, standaloneBinary());
		writeFile(path.join(path.dirname(sidecarOnly), "zetacode.bunx"), "@linxiraos\\zeta\\src\\cli.ts");
		await expect(validateCLI({ cli: sidecarOnly, expectedVersion: fixture.cliVersion, probe })).rejects.toThrow(
			/Bun bin shim.*sidecar/u,
		);

		const cmdWrapper = path.join(tempDir(), "zetacode.cmd");
		writeFile(cmdWrapper, "@echo off\r\necho zetacode/1.5.35\r\n");
		await expect(validateCLI({ cli: cmdWrapper, expectedVersion: fixture.cliVersion, probe })).rejects.toThrow(
			/wrapper\/shim/u,
		);

		const shellWrapper = path.join(tempDir(), "zetacode");
		writeFile(shellWrapper, "#!/bin/sh\necho zetacode/1.5.35\n");
		await expect(validateCLI({ cli: shellWrapper, expectedVersion: fixture.cliVersion, probe })).rejects.toThrow(
			/not a standalone executable binary/u,
		);
		expect(probed).toBe(false);
	});

	test("accepts a standalone fake CLI and probes an isolated temporary copy", async () => {
		const fixture = payloadFixture();
		let probedPath = "";
		let fileExistedDuringProbe = false;
		let executableDuringProbe = false;
		const reported = await validateCLI({
			cli: fixture.cli,
			expectedVersion: fixture.cliVersion,
			probe: async cliPath => {
				probedPath = cliPath;
				fileExistedDuringProbe = fs.existsSync(cliPath);
				if (process.platform !== "win32") executableDuringProbe = (fs.statSync(cliPath).mode & 0o111) !== 0;
				return fixture.cliVersion;
			},
		});
		expect(reported).toBe(fixture.cliVersion);
		expect(fileExistedDuringProbe).toBe(true);
		expect(path.resolve(probedPath)).not.toBe(path.resolve(fixture.cli));
		expect(path.dirname(path.resolve(probedPath))).not.toBe(path.dirname(path.resolve(fixture.cli)));
		expect(path.resolve(probedPath).startsWith(path.resolve(fixture.root))).toBe(false);
		if (process.platform !== "win32") expect(executableDuringProbe).toBe(true);
		expect(fs.existsSync(probedPath)).toBe(false);
		expect(fs.existsSync(fixture.cli)).toBe(true);
	});

	test("rejects a CLI that only works at its repository path (isolated run failure)", async () => {
		const fixture = payloadFixture();
		await expect(
			validateCLI({
				cli: fixture.cli,
				expectedVersion: fixture.cliVersion,
				probe: async cliPath => {
					expect(path.resolve(cliPath).startsWith(path.resolve(fixture.root))).toBe(false);
					throw new Error("could not find bin metadata file");
				},
			}),
		).rejects.toThrow(/CLI isolated run failed.*could not find bin metadata file/su);
	});

	test("reproduces in-repo shim success and isolated copy failure with a sidecar script", async () => {
		const version = "1.5.35";
		const dir = tempDir();
		const sidecar = path.join(dir, "sidecar.txt");
		const name = process.platform === "win32" ? "zetacode.cmd" : "zetacode";
		const contents =
			process.platform === "win32"
				? `@echo off\r\nif exist "%~dp0${path.basename(sidecar)}" (echo zetacode/${version}) else (echo could not find bin metadata file 1>&2 & exit /b 1)\r\n`
				: `#!/bin/sh\ndir=$(dirname "$0")\nif [ -f "$dir/${path.basename(sidecar)}" ]; then echo zetacode/${version}; else echo "could not find bin metadata file" >&2; exit 1; fi\n`;
		const script = path.join(dir, name);
		writeFile(script, contents);
		writeFile(sidecar, "metadata\n");
		if (process.platform !== "win32") fs.chmodSync(script, 0o755);
		expect(await probeCLIVersion(script)).toBe(version);

		const isolated = path.join(tempDir(), name);
		writeFile(isolated, contents);
		if (process.platform !== "win32") fs.chmodSync(isolated, 0o755);
		await expect(probeCLIVersion(isolated)).rejects.toThrow(/could not find bin metadata file/u);
	});
});

describe("Terminal package docs and dist filter", () => {
	test("copies both guides and writes variant-specific runtime prerequisites", async () => {
		const fixture = payloadFixture();
		const stage = path.join(tempDir(), "stage");
		const files = await writePackagedDocs(stage, fixture.root, fixture.version, "full");
		expect(files).toEqual([...GUIDE_FILES, RUNTIME_PREREQUISITES_FILE]);
		for (const name of GUIDE_FILES) {
			expect(fs.existsSync(path.join(stage, "docs", name))).toBe(true);
		}
		const prerequisites = fs.readFileSync(path.join(stage, "docs", RUNTIME_PREREQUISITES_FILE), "utf8");
		expect(prerequisites).toContain("WebView2 Runtime");
		expect(prerequisites).toContain("GTK 4 and WebKitGTK 6.0");
		expect(prerequisites).toContain("PowerShell 7+");
		expect(prerequisites).toContain("ZETA_TERMINAL_CDP_PORT");
		expect(prerequisites).toContain("ghostty-vt.dll");
		expect(prerequisites).toContain("libghostty-vt.so");
		expect(prerequisites).toContain("no download is attempted at runtime");
		expect(prerequisites).toContain("full family bundle");
		expect(prerequisites).toContain("matching `zetacode` CLI and `zetaide` binary");
		expect(prerequisites).toContain("Arch Linux");
		expect(prerequisites).toContain("target platform's `wavesrv`");
		expect(prerequisites).not.toContain("does not bundle `zetacode`");
		expect(runtimePrerequisitesText("1.5.27")).toContain("Zeta Terminal 1.5.27");

		const pureStage = path.join(tempDir(), "pure-stage");
		await writePackagedDocs(pureStage, fixture.root, fixture.version, "pure");
		const purePrerequisites = fs.readFileSync(path.join(pureStage, "docs", RUNTIME_PREREQUISITES_FILE), "utf8");
		expect(purePrerequisites).toContain("pure Terminal-only package");
		expect(purePrerequisites).toContain("does not bundle `zetacode` or `zetaide`");
		expect(purePrerequisites).toContain("Arch Linux");
		expect(purePrerequisites).not.toContain("full family bundle ships");
	});

	test("filters maps, backups, Electron main/preload, and other-platform dist/bin binaries", () => {
		const win = distCopyFilter("1.5.27", "win-x64");
		expect(win(path.join("dist", "bin", "wavesrv.x64.exe"))).toBe(true);
		expect(win(path.join("dist", "bin", "wsh-1.5.27-windows.x64.exe"))).toBe(true);
		expect(win(path.join("dist", "bin", "wavesrv.x64"))).toBe(false);
		expect(win(path.join("dist", "bin", "wsh-1.5.27-linux.x64"))).toBe(false);
		expect(win(path.join("dist", "bin", "wsh-1.5.26-windows.x64.exe"))).toBe(false);
		expect(win(path.join("dist", "frontend", "index.html"))).toBe(true);
		expect(win(path.join("dist", "schema", "settings.json"))).toBe(true);
		expect(win(path.join("dist", "zeta-pages", "index.html"))).toBe(true);
		expect(win(path.join("dist", "main", "index.js"))).toBe(false);
		expect(win(path.join("dist", "preload", "index.cjs"))).toBe(false);
		expect(win(path.join("dist", "frontend", "index.js.map"))).toBe(false);
		expect(win(path.join("dist", "frontend", "index.js.bak"))).toBe(false);
		expect(win(path.join("dist", "builder-debug.yml"))).toBe(false);

		const linux = distCopyFilter("1.5.27", "linux-x64");
		expect(linux(path.join("dist", "bin", "wavesrv.x64"))).toBe(true);
		expect(linux(path.join("dist", "bin", "wsh-1.5.27-linux.x64"))).toBe(true);
		expect(linux(path.join("dist", "bin", "wavesrv.x64.exe"))).toBe(false);
		expect(linux(path.join("dist", "bin", "wsh-1.5.27-windows.x64.exe"))).toBe(false);
		expect(linux(path.join("dist", "bin", "helper.exe"))).toBe(false);
		expect(linux(path.join("dist", "main", "chunks", "x.js"))).toBe(false);
		expect(linux(path.join("dist", "preload", "preload-webview.cjs"))).toBe(false);

		// Without a platform, the historical version-only filter remains.
		const legacy = distCopyFilter("1.5.27");
		expect(legacy(path.join("dist", "bin", "wsh-1.5.27-linux.x64"))).toBe(true);
		expect(legacy(path.join("dist", "bin", "wavesrv.x64"))).toBe(true);
		expect(legacy(path.join("dist", "bin", "wsh-1.5.26-windows.x64.exe"))).toBe(false);
	});

	test("documents variant names and parses --variant", () => {
		expect(parsePackageVariant(undefined)).toBe("full");
		expect(parsePackageVariant("full")).toBe("full");
		expect(parsePackageVariant("pure")).toBe("pure");
		expect(() => parsePackageVariant("slim")).toThrow(/invalid --variant/u);
		expect(packageArtifactBaseName("linux-x64", "1.6.0")).toBe("linxira-zeta-terminal-linux-x64-1.6.0");
		expect(packageArtifactBaseName("linux-x64", "v1.6.0", "full")).toBe("linxira-zeta-terminal-linux-x64-1.6.0");
		expect(packageArtifactBaseName("linux-x64", "1.6.0", "pure")).toBe("linxira-zeta-terminal-linux-x64-1.6.0-pure");
		expect(packageArtifactBaseName("win-x64", "1.6.0", "pure")).toBe("linxira-zeta-terminal-win-x64-1.6.0-pure");
	});

	test("installer installs and uninstalls the full family bundle", () => {
		const installer = fs.readFileSync(path.join(REPO_ROOT, "terminal/build/installer-mygo.nsi"), "utf8");
		expect(installer).toContain('File /r "docs"');
		expect(installer).toContain('RMDir /r "$INSTDIR\\docs"');
		expect(installer).toContain("MUI_WELCOMEPAGE_TEXT");
		expect(installer).toContain("WebView2 Runtime");
		expect(installer).toContain("PowerShell 7+");
		expect(installer).toContain('File "ghostty-vt.dll"');
		expect(installer).toContain('Delete "$INSTDIR\\ghostty-vt.dll"');
		expect(installer).toContain('File "zetacode.exe"');
		expect(installer).toContain('File "zetaide.exe"');
		expect(installer).toContain('Delete "$INSTDIR\\zetacode.exe"');
		expect(installer).toContain('Delete "$INSTDIR\\zetaide.exe"');
		expect(installer).toContain("full family bundle");
	});
});

describe("Terminal package staging", () => {
	const packageBase = (fixture: PayloadFixture, out: string) => ({
		root: fixture.root,
		platform: fixture.platform,
		version: fixture.version,
		variant: "full" as const,
		host: fixture.host,
		dist: fixture.dist,
		cli: fixture.cli,
		ide: fixture.ide,
		ghosttyVt: fixture.ghosttyVtFile,
		ghosttyVtArtifact: fixture.ghosttyVtArtifact,
		out,
		skipInstaller: true,
		probeCLI: async () => fixture.cliVersion,
	});

	test("staged CLI verification failure leaves no package artifact", async () => {
		const fixture = payloadFixture();
		const out = path.join(tempDir(), "out");
		await expect(
			packageTerminalMyGo({
				...packageBase(fixture, out),
				probeStagedCLI: async () => {
					throw new Error("could not find bin metadata file");
				},
			}),
		).rejects.toThrow(
			/staged CLI verification failed.*could not find bin metadata file.*refusing to write package/su,
		);
		const artifacts = fs.existsSync(out)
			? fs.readdirSync(out).filter(name => /\.(?:zip|exe|tar\.zst)$/u.test(name))
			: [];
		expect(artifacts).toEqual([]);

		const mismatchOut = path.join(tempDir(), "out");
		await expect(
			packageTerminalMyGo({
				...packageBase(fixture, mismatchOut),
				probeStagedCLI: async () => "1.5.34",
			}),
		).rejects.toThrow(/staged CLI verification failed.*1\.5\.34, expected 1\.5\.35.*refusing to write package/su);
		const mismatchArtifacts = fs.existsSync(mismatchOut)
			? fs.readdirSync(mismatchOut).filter(name => /\.(?:zip|exe|tar\.zst)$/u.test(name))
			: [];
		expect(mismatchArtifacts).toEqual([]);
	});

	test("--skip-installer produces only the zip; default Windows packaging requires makensis", async () => {
		const fixture = payloadFixture();
		// Cross-platform binaries and Electron-only directories in dist must not
		// reach a Windows full package.
		writeFile(path.join(fixture.dist, "bin", "wavesrv.x64"), waveBinary(fixture.version));
		writeFile(path.join(fixture.dist, "bin", "wsh-1.5.27-linux.x64"), waveBinary(fixture.version));
		writeFile(path.join(fixture.dist, "main", "index.js"), "electron main");
		writeFile(path.join(fixture.dist, "preload", "index.cjs"), "electron preload");
		writeFile(path.join(fixture.dist, "frontend", "index.js.map"), "map");
		const out = path.join(tempDir(), "out");
		let stagedProbePath = "";
		const result = await packageTerminalMyGo({
			...packageBase(fixture, out),
			probeStagedCLI: async cliPath => {
				stagedProbePath = cliPath;
				return fixture.cliVersion;
			},
		});
		expect(result.variant).toBe("full");
		expect(path.basename(result.zipPath)).toBe("linxira-zeta-terminal-win-x64-1.5.27.zip");
		expect(stagedProbePath).toBe(path.join(result.stage, fixture.names.cliName));
		expect(result.installerPath).toBeUndefined();
		expect(result.archivePath).toBeUndefined();
		expect(fs.existsSync(result.zipPath)).toBe(true);
		expect(fs.readFileSync(result.zipPath).subarray(0, 2).toString("latin1")).toBe("PK");
		const topLevel = fs.readdirSync(out);
		expect(topLevel).toContain(path.basename(result.zipPath));
		expect(topLevel.some(name => name.endsWith(".exe") || name.endsWith(".tar.zst"))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "installer-mygo.nsi"))).toBe(false);
		const stagedCli = path.join(result.stage, fixture.names.cliName);
		const stagedIde = path.join(result.stage, fixture.names.ideName);
		expect(fs.existsSync(stagedCli)).toBe(true);
		expect(fs.existsSync(stagedIde)).toBe(true);
		if (process.platform !== "win32") expect(fs.statSync(stagedCli).mode & 0o111).not.toBe(0);
		expect(result.ghosttyVtPath).toBe(path.join(result.stage, fixture.ghosttyVtArtifact.name));
		expect(path.dirname(result.ghosttyVtPath)).toBe(path.dirname(path.join(result.stage, fixture.names.hostBinary)));
		expect(fs.existsSync(result.ghosttyVtPath)).toBe(true);
		expect(fs.readFileSync(result.ghosttyVtPath, "utf8")).toBe(FIXTURE_GHOSTTY_VT);

		expect(fs.readdirSync(path.join(result.stage, "dist", "bin")).sort()).toEqual(
			[fixture.names.wavesrvName, fixture.names.wshName].sort(),
		);
		expect(fs.existsSync(path.join(result.stage, "dist", "main"))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "dist", "preload"))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "dist", "frontend", "index.js.map"))).toBe(false);

		const central = readCentralEntryModes(result.zipPath);
		expect(central.get(fixture.ghosttyVtArtifact.name)).toEqual({ host: 3, mode: 0o100644 });
		expect(central.has(fixture.names.cliName)).toBe(true);
		expect(central.has(fixture.names.ideName)).toBe(true);
		expect(central.has(`dist/bin/${fixture.names.wavesrvName}`)).toBe(true);
		expect(central.has(`dist/bin/${fixture.names.wshName}`)).toBe(true);
		expect(central.has("dist/bin/wavesrv.x64")).toBe(false);
		expect(central.has("dist/bin/wsh-1.5.27-linux.x64")).toBe(false);
		expect(central.has("dist/main/index.js")).toBe(false);
		expect(central.has("dist/preload/index.cjs")).toBe(false);
		expect(central.has("dist/frontend/index.js.map")).toBe(false);

		const missingOut = path.join(tempDir(), "out");
		await expect(
			packageTerminalMyGo({
				...packageBase(fixture, missingOut),
				skipInstaller: false,
				makensis: "zeta-definitely-missing-makensis",
			}),
		).rejects.toThrow(/makensis not found in PATH.*--skip-installer/su);
		expect(
			fs.existsSync(missingOut) ? fs.readdirSync(missingOut).some(name => name.startsWith("linxira-")) : false,
		).toBe(false);
	});

	test("full packages reject missing --cli/--ide and missing zetaide files without artifacts", async () => {
		const fixture = payloadFixture();
		const artifactNames = (out: string): string[] =>
			fs.existsSync(out) ? fs.readdirSync(out).filter(name => /\.(?:zip|exe|tar\.zst)$/u.test(name)) : [];

		const noCliOut = path.join(tempDir(), "out");
		await expect(
			packageTerminalMyGo({
				...packageBase(fixture, noCliOut),
				cli: undefined,
			}),
		).rejects.toThrow(/full package requires --cli <zetacode binary>/u);
		expect(artifactNames(noCliOut)).toEqual([]);

		const noIdeOut = path.join(tempDir(), "out");
		await expect(
			packageTerminalMyGo({
				...packageBase(fixture, noIdeOut),
				ide: undefined,
			}),
		).rejects.toThrow(/full package requires --ide <zetaide binary>/u);
		expect(artifactNames(noIdeOut)).toEqual([]);

		const missingIdeOut = path.join(tempDir(), "out");
		fs.rmSync(fixture.ide);
		await expect(
			packageTerminalMyGo({
				...packageBase(fixture, missingIdeOut),
			}),
		).rejects.toThrow(/zetaide binary not found/u);
		expect(artifactNames(missingIdeOut)).toEqual([]);
	});

	test("pure Windows packaging is zip-only and excludes CLI, IDE, NSIS, and foreign payloads", async () => {
		const fixture = payloadFixture();
		fs.rmSync(fixture.cli);
		fs.rmSync(fixture.ide);
		fs.rmSync(path.join(fixture.root, "packages/coding-agent/package.json"));
		writeFile(path.join(fixture.dist, "bin", "wavesrv.x64"), waveBinary(fixture.version));
		writeFile(path.join(fixture.dist, "bin", "wsh-1.5.27-linux.x64"), waveBinary(fixture.version));
		writeFile(path.join(fixture.dist, "main", "index.js"), "electron main");
		writeFile(path.join(fixture.dist, "preload", "index.cjs"), "electron preload");
		const out = path.join(tempDir(), "out");
		const result = await packageTerminalMyGo({
			root: fixture.root,
			platform: "win-x64",
			version: fixture.version,
			variant: "pure",
			host: fixture.host,
			dist: fixture.dist,
			ghosttyVt: fixture.ghosttyVtFile,
			ghosttyVtArtifact: fixture.ghosttyVtArtifact,
			out,
			makensis: "zeta-definitely-missing-makensis",
			probeCLI: async () => {
				throw new Error("pure package must not probe the CLI");
			},
		});
		expect(result.variant).toBe("pure");
		expect(path.basename(result.zipPath)).toBe("linxira-zeta-terminal-win-x64-1.5.27-pure.zip");
		expect(result.installerPath).toBeUndefined();
		expect(result.archivePath).toBeUndefined();
		expect(result.expectedCliVersion).toBeUndefined();
		expect(result.cliVersion).toBeUndefined();
		expect(fs.existsSync(result.zipPath)).toBe(true);
		expect(fs.existsSync(path.join(result.stage, fixture.names.cliName))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, fixture.names.ideName))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "installer-mygo.nsi"))).toBe(false);
		expect(fs.readdirSync(path.join(result.stage, "dist", "bin")).sort()).toEqual(
			[fixture.names.wavesrvName, fixture.names.wshName].sort(),
		);
		expect(fs.existsSync(path.join(result.stage, "dist", "main"))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "dist", "preload"))).toBe(false);
		const central = readCentralEntryModes(result.zipPath);
		expect(central.has(fixture.names.cliName)).toBe(false);
		expect(central.has(fixture.names.ideName)).toBe(false);
		expect(central.has(`dist/bin/${fixture.names.wavesrvName}`)).toBe(true);
		expect(central.has("dist/bin/wavesrv.x64")).toBe(false);
		expect(central.has("dist/bin/wsh-1.5.27-linux.x64")).toBe(false);
		expect(central.has("dist/main/index.js")).toBe(false);
		expect(fs.readdirSync(out).filter(name => /\.exe$|\.tar\.zst$/u.test(name))).toEqual([]);
	});

	test("Linux full and pure packages produce zip and tar.zst with filtered dist/bin", async () => {
		for (const variant of ["full", "pure"] as const) {
			const fixture = payloadFixture({ platform: "linux-x64" });
			if (variant === "pure") {
				fs.rmSync(fixture.cli);
				fs.rmSync(fixture.ide);
				fs.rmSync(path.join(fixture.root, "packages/coding-agent/package.json"));
			}
			writeFile(path.join(fixture.dist, "bin", "wavesrv.x64.exe"), waveBinary(fixture.version));
			writeFile(path.join(fixture.dist, "bin", "wsh-1.5.27-windows.x64.exe"), waveBinary(fixture.version));
			writeFile(path.join(fixture.dist, "preload", "index.cjs"), "electron preload");
			const out = path.join(tempDir(), variant);
			const result = await packageTerminalMyGo({
				root: fixture.root,
				platform: "linux-x64",
				version: fixture.version,
				variant,
				host: fixture.host,
				dist: fixture.dist,
				...(variant === "full" ? { cli: fixture.cli, ide: fixture.ide } : {}),
				ghosttyVt: fixture.ghosttyVtFile,
				ghosttyVtArtifact: fixture.ghosttyVtArtifact,
				out,
				probeCLI: async () => fixture.cliVersion,
				probeStagedCLI: async () => fixture.cliVersion,
			});
			const base = `linxira-zeta-terminal-linux-x64-1.5.27${variant === "pure" ? "-pure" : ""}`;
			expect(result.variant).toBe(variant);
			expect(path.basename(result.zipPath)).toBe(`${base}.zip`);
			expect(result.archivePath).toBeDefined();
			expect(path.basename(result.archivePath ?? "")).toBe(`${base}.tar.zst`);
			expect(result.installerPath).toBeUndefined();
			expect(fs.existsSync(result.zipPath)).toBe(true);
			expect(fs.statSync(result.archivePath ?? result.zipPath).size).toBeGreaterThan(0);
			expect(fs.existsSync(path.join(result.stage, fixture.names.cliName))).toBe(variant === "full");
			expect(fs.existsSync(path.join(result.stage, fixture.names.ideName))).toBe(variant === "full");
			expect(fs.readdirSync(path.join(result.stage, "dist", "bin")).sort()).toEqual(
				[fixture.names.wavesrvName, fixture.names.wshName].sort(),
			);
			expect(fs.existsSync(path.join(result.stage, "dist", "preload"))).toBe(false);
			const central = readCentralEntryModes(result.zipPath);
			expect(central.has(fixture.names.cliName)).toBe(variant === "full");
			expect(central.has(fixture.names.ideName)).toBe(variant === "full");
			expect(central.has(`dist/bin/${fixture.names.wavesrvName}`)).toBe(true);
			expect(central.has("dist/bin/wavesrv.x64.exe")).toBe(false);
			expect(central.has("dist/bin/wsh-1.5.27-windows.x64.exe")).toBe(false);
			expect(central.has("dist/preload/index.cjs")).toBe(false);
			if (variant === "full") {
				expect(central.get(fixture.names.cliName)?.mode).toBe(0o100755);
				expect(central.get(fixture.names.ideName)?.mode).toBe(0o100755);
			}
			if (process.platform !== "win32") {
				if (variant === "full") {
					expect(fs.statSync(path.join(result.stage, fixture.names.ideName)).mode & 0o111).not.toBe(0);
				}
			}
		}
	});
});

describe("Terminal package zip modes", () => {
	test("zip writer writes entry modes and defaults to 0644", async () => {
		const dir = tempDir();
		const executable = path.join(dir, "tool");
		const regular = path.join(dir, "readme.txt");
		writeFile(executable, "#!/bin/sh\necho ok\n");
		writeFile(regular, "hello\n");
		const zip = path.join(dir, "modes.zip");
		await writeZip(
			[
				{ name: "bin/tool", file: executable, mode: 0o755 },
				{ name: "docs/readme.txt", file: regular },
			],
			zip,
		);
		const entries = readCentralEntryModes(zip);
		expect(entries.get("bin/tool")).toEqual({ host: 3, mode: 0o100755 });
		expect(entries.get("docs/readme.txt")).toEqual({ host: 3, mode: 0o100644 });
	});

	test("Linux stage marks host, CLI, zetaide, and dist/bin binaries executable; Windows keeps defaults", async () => {
		const linux = payloadFixture({ platform: "linux-x64" });
		const stage = path.join(linux.root, "stage");
		writeFile(path.join(stage, linux.names.hostBinary), standaloneBinary("linux-x64"));
		writeFile(path.join(stage, linux.names.cliName), standaloneBinary("linux-x64"));
		writeFile(path.join(stage, linux.names.ideName), standaloneBinary("linux-x64"));
		writeFile(path.join(stage, linux.ghosttyVtArtifact.name), FIXTURE_GHOSTTY_VT);
		writeFile(path.join(stage, "dist/bin", linux.names.wavesrvName), waveBinary(linux.version));
		writeFile(path.join(stage, "dist/bin", linux.names.wshName), waveBinary(linux.version));
		writeFile(path.join(stage, "docs/user-guide.md"), "# guide\n");
		const entries = await collectZipEntries(stage, linux.names);
		const zip = path.join(tempDir(), "linux.zip");
		await writeZip(entries, zip);
		const central = readCentralEntryModes(zip);
		expect(central.get(linux.names.hostBinary)).toEqual({ host: 3, mode: 0o100755 });
		expect(central.get(linux.names.cliName)).toEqual({ host: 3, mode: 0o100755 });
		expect(central.get(linux.names.ideName)).toEqual({ host: 3, mode: 0o100755 });
		expect(central.get(linux.ghosttyVtArtifact.name)).toEqual({ host: 3, mode: 0o100755 });
		expect(central.get(`dist/bin/${linux.names.wavesrvName}`)?.mode).toBe(0o100755);
		expect(central.get(`dist/bin/${linux.names.wshName}`)?.mode).toBe(0o100755);
		expect(central.get("docs/user-guide.md")?.mode).toBe(0o100644);
		expect(central.get(linux.names.hostBinary)?.host).toBe(3);

		const windows = payloadFixture({ platform: "win-x64" });
		const winStage = path.join(windows.root, "stage");
		writeFile(path.join(winStage, windows.names.hostBinary), standaloneBinary());
		writeFile(path.join(winStage, windows.names.cliName), standaloneBinary());
		writeFile(path.join(winStage, windows.names.ideName), standaloneBinary());
		writeFile(path.join(winStage, windows.ghosttyVtArtifact.name), FIXTURE_GHOSTTY_VT);
		writeFile(path.join(winStage, "dist/bin", windows.names.wavesrvName), waveBinary(windows.version));
		const winEntries = await collectZipEntries(winStage, windows.names);
		expect(winEntries.every(entry => entry.mode === undefined)).toBe(true);
	});
});

describe("Terminal package libghostty-vt", () => {
	test("pins the MyGo native libraries used by the beta.15 host for x64 and arm64", () => {
		expect(GHOSTTY_VT_ARTIFACTS).toEqual({
			"win-x64": {
				name: "ghostty-vt.dll",
				sha256: "53e8e2dd979702e8f2c48107af19be5a76efc2e88eb7cf1097218e899665da41",
				url: "https://github.com/egoist/mygo/releases/download/libghostty-vt-befcdfd2c3a1/libghostty-vt-windows-amd64.dll",
			},
			"win-arm64": {
				name: "ghostty-vt.dll",
				sha256: "de56a362f12cce8be38e883ffc8aec90a890e0574eb73aac6e833a60fda26064",
				url: "https://github.com/egoist/mygo/releases/download/libghostty-vt-befcdfd2c3a1/libghostty-vt-windows-arm64.dll",
			},
			"linux-x64": {
				name: "libghostty-vt.so",
				sha256: "9dcd8af0de67778a561f436cb673a9fb1738be8fa00849dad49606baed1e57d7",
				url: "https://github.com/egoist/mygo/releases/download/libghostty-vt-befcdfd2c3a1/libghostty-vt-linux-amd64.so",
			},
			"linux-arm64": {
				name: "libghostty-vt.so",
				sha256: "fb163f8f123206956751f1c4f0303b40899513b7dc171a8ab8d85ba7cd541bc0",
				url: "https://github.com/egoist/mygo/releases/download/libghostty-vt-befcdfd2c3a1/libghostty-vt-linux-arm64.so",
			},
		});
		expect(ghosttyVtArtifact("win-x64").name).toBe("ghostty-vt.dll");
		expect(ghosttyVtArtifact("win-arm64").name).toBe("ghostty-vt.dll");
		expect(ghosttyVtArtifact("linux-x64").name).toBe("libghostty-vt.so");
		expect(ghosttyVtArtifact("linux-arm64").name).toBe("libghostty-vt.so");
	});

	test("verifies SHA-256 and rejects mismatched or missing explicit files", async () => {
		const fixture = payloadFixture();
		expect(await sha256File(fixture.ghosttyVtFile)).toBe(FIXTURE_GHOSTTY_VT_SHA256);
		await expect(
			verifySha256File(fixture.ghosttyVtFile, FIXTURE_GHOSTTY_VT_SHA256, "libghostty-vt"),
		).resolves.toBeUndefined();
		await expect(verifySha256File(fixture.ghosttyVtFile, "0".repeat(64), "libghostty-vt")).rejects.toThrow(
			/libghostty-vt SHA-256 mismatch.*refusing to ship/su,
		);

		const tampered = path.join(tempDir(), "tampered.so");
		writeFile(tampered, Buffer.concat([Buffer.from(FIXTURE_GHOSTTY_VT), Buffer.from("tampered")]));
		await expect(
			resolveGhosttyVt({
				root: fixture.root,
				platform: fixture.platform,
				file: tampered,
				artifact: fixture.ghosttyVtArtifact,
			}),
		).rejects.toThrow(/libghostty-vt.*SHA-256 mismatch/su);
		await expect(
			resolveGhosttyVt({
				root: fixture.root,
				platform: fixture.platform,
				file: path.join(fixture.root, "missing-vt.so"),
				artifact: fixture.ghosttyVtArtifact,
			}),
		).rejects.toThrow(/libghostty-vt native library not found/u);
	});

	test("accepts an explicit verified file and downloads verified artifacts into cache", async () => {
		const fixture = payloadFixture();
		const explicit = await resolveGhosttyVt({
			root: fixture.root,
			platform: fixture.platform,
			file: fixture.ghosttyVtFile,
			artifact: fixture.ghosttyVtArtifact,
		});
		expect(explicit).toEqual({
			path: path.resolve(fixture.ghosttyVtFile),
			name: fixture.ghosttyVtArtifact.name,
			sha256: FIXTURE_GHOSTTY_VT_SHA256,
		});

		const root = tempDir();
		const cacheDir = path.join(tempDir(), "cache");
		const artifact = fixture.ghosttyVtArtifact;
		const bytes = Buffer.from(FIXTURE_GHOSTTY_VT);
		let downloads = 0;
		const downloaded = await resolveGhosttyVt({
			root,
			platform: "win-x64",
			cacheDir,
			artifact,
			fetchImpl: async () => {
				downloads++;
				return new Response(bytes);
			},
		});
		const expectedCache = path.join(cacheDir, FIXTURE_GHOSTTY_VT_SHA256, artifact.name);
		expect(downloaded.path).toBe(expectedCache);
		expect(downloads).toBe(1);
		expect(fs.readFileSync(expectedCache, "utf8")).toBe(FIXTURE_GHOSTTY_VT);

		const cached = await resolveGhosttyVt({
			root,
			platform: "win-x64",
			cacheDir,
			artifact,
			fetchImpl: async () => {
				throw new Error("cache hit must not use the network");
			},
		});
		expect(cached.path).toBe(expectedCache);

		const corruptCache = path.join(cacheDir, FIXTURE_GHOSTTY_VT_SHA256, artifact.name);
		fs.writeFileSync(corruptCache, "corrupt cache");
		const redownloaded = await resolveGhosttyVt({
			root,
			platform: "win-x64",
			cacheDir,
			artifact,
			fetchImpl: async () => new Response(bytes),
		});
		expect(redownloaded.path).toBe(expectedCache);
		expect(fs.readFileSync(expectedCache, "utf8")).toBe(FIXTURE_GHOSTTY_VT);

		const badCache = path.join(tempDir(), "bad-cache");
		await expect(
			resolveGhosttyVt({
				root,
				platform: "win-x64",
				cacheDir: badCache,
				artifact,
				fetchImpl: async () => new Response("wrong bytes"),
			}),
		).rejects.toThrow(/downloaded libghostty-vt.*SHA-256 mismatch/su);
		expect(fs.existsSync(path.join(badCache, FIXTURE_GHOSTTY_VT_SHA256, artifact.name))).toBe(false);

		await expect(
			resolveGhosttyVt({
				root,
				platform: "win-x64",
				cacheDir: path.join(tempDir(), "http-error-cache"),
				artifact,
				fetchImpl: async () => new Response("missing", { status: 404 }),
			}),
		).rejects.toThrow(/HTTP 404.*--ghostty-vt/su);
	});

	test("uses the repo-local native cache by default and honors ZETA_MYGO_NATIVE_CACHE", async () => {
		const fixture = payloadFixture({ platform: "linux-x64" });
		const artifact = fixture.ghosttyVtArtifact;
		const bytes = Buffer.from(FIXTURE_GHOSTTY_VT);
		const root = tempDir();
		const local = await resolveGhosttyVt({
			root,
			platform: "linux-x64",
			artifact,
			fetchImpl: async () => new Response(bytes),
		});
		expect(local.path).toBe(path.join(root, "temp", "mygo-natives", FIXTURE_GHOSTTY_VT_SHA256, artifact.name));
		expect(fs.existsSync(local.path)).toBe(true);

		const envCache = path.join(tempDir(), "env-cache");
		const previous = process.env.ZETA_MYGO_NATIVE_CACHE;
		process.env.ZETA_MYGO_NATIVE_CACHE = envCache;
		try {
			const fromEnv = await resolveGhosttyVt({
				root: tempDir(),
				platform: "linux-x64",
				artifact,
				fetchImpl: async () => new Response(bytes),
			});
			expect(fromEnv.path).toBe(path.join(envCache, FIXTURE_GHOSTTY_VT_SHA256, artifact.name));
			expect(fs.existsSync(fromEnv.path)).toBe(true);
		} finally {
			if (previous === undefined) delete process.env.ZETA_MYGO_NATIVE_CACHE;
			else process.env.ZETA_MYGO_NATIVE_CACHE = previous;
		}
	});
});
