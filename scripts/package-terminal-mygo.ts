#!/usr/bin/env bun
/**
 * Package the MyGo Zeta Terminal host.
 *
 * The payload is the Go host, the target-platform `dist/` runtime payload
 * (renderer, matching wavesrv and versioned wsh, schema, zeta-pages; Electron
 * main/preload directories are excluded), bundled built-in plugins (when
 * supplied), the runtime prerequisites note, the user guides, and the license
 * files. It comes in two variants:
 *
 * - `full` (default): the family bundle. Requires a valid standalone
 *   `--cli <zetacode>` matching the root Zetacode package version and a valid
 *   `--ide <zetaide>` binary for the target platform; both are staged beside
 *   the host as `zetacode[.exe]` and `zetaide[.exe]`. Windows gets a zip plus
 *   the NSIS installer; Linux gets a zip and a tar.zst.
 * - `pure`: the Terminal-only payload. Does not require or stage the CLI or
 *   IDE. Linux gets a zip and a tar.zst; Windows gets a zip (no installer).
 *
 * Full output names keep `linxira-zeta-terminal-<platform>-<version>`; pure
 * adds `-pure` before the extension. Packaging copies only the target
 * platform's `wavesrv`/`wsh` binaries from `dist/bin`, so Windows packages
 * never carry Linux binaries (or vice versa).
 *
 * Payload validation happens before anything is staged: the frontend title,
 * target `wavesrv`/`wsh` binaries and their embedded `WaveVersion`, and (for
 * full) the Terminal/Zetacode manifests, CLI presence, standalone binary
 * shape for the target platform, and the CLI `--version` from an isolated
 * copy. After staging, the staged CLI is probed again before the zip is
 * written. The zetaide binary is validated as a regular executable with the
 * target platform's binary format without executing cross-platform binaries.
 *
 * The pinned MyGo `libghostty-vt` native library for the target platform is
 * verified by SHA-256 and copied beside the host executable in every package;
 * `--ghostty-vt <file>` supplies a pre-downloaded library, otherwise the pinned
 * release asset is fetched into `temp/mygo-natives/<sha256>/<name>` (override
 * with `ZETA_MYGO_NATIVE_CACHE`). Packaging fails rather than shipping without
 * a verified library.
 *
 * Usage:
 *   bun scripts/package-terminal-mygo.ts --platform win-x64 --version 1.6.0 \
 *     --variant full --host <zeta-terminal.exe> --dist terminal/dist \
 *     --cli <zetacode.exe> --ide <zetaide.exe> \
 *     --builtin-plugins packages/coding-agent/dist/builtin-plugins \
 *     --out terminal/make [--makensis makensis] [--ghostty-vt <file>] [--skip-installer]
 *
 * `--variant full|pure` defaults to `full`. `--skip-installer` (Windows full)
 * produces only the zip for non-publishing packaged smoke on hosts without
 * NSIS; normal Windows full packaging still requires `makensis` and fails
 * when it is missing. Pure packages never require NSIS.
 */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { writeZip, type ZipEntry } from "./packaging/zip";

const ROOT = path.resolve(import.meta.dir, "..");

export const GUIDE_FILES = ["user-guide.md", "user-guide.zh-CN.md"] as const;
export const RUNTIME_PREREQUISITES_FILE = "runtime-prerequisites.md";

export const PACKAGE_VARIANTS = ["full", "pure"] as const;
export type PackageVariant = (typeof PACKAGE_VARIANTS)[number];

/** Parse `--variant`; full (the Windows/Linux default family bundle) when omitted. */
export function parsePackageVariant(value: string | undefined): PackageVariant {
	if (value === undefined || value === "") return "full";
	if (value === "full" || value === "pure") return value;
	throw new Error(`invalid --variant ${JSON.stringify(value)}; expected full or pure`);
}

/** Archive base name without extension: full keeps the historical name, pure adds `-pure`. */
export function packageArtifactBaseName(platform: string, version: string, variant: PackageVariant = "full"): string {
	const normalized = version.replace(/^v/, "");
	return `linxira-zeta-terminal-${platform}-${normalized}${variant === "pure" ? "-pure" : ""}`;
}

const GHOSTTY_VT_RELEASE_BASE = "https://github.com/egoist/mygo/releases/download/libghostty-vt-befcdfd2c3a1";
const GHOSTTY_VT_CACHE_ENV = "ZETA_MYGO_NATIVE_CACHE";

export interface GhosttyVtArtifact {
	/** File name MyGo's terminal plugin looks for beside the host executable. */
	name: string;
	sha256: string;
	url: string;
}

export const GHOSTTY_VT_ARTIFACTS: Record<string, GhosttyVtArtifact> = {
	"win-x64": {
		name: "ghostty-vt.dll",
		sha256: "53e8e2dd979702e8f2c48107af19be5a76efc2e88eb7cf1097218e899665da41",
		url: `${GHOSTTY_VT_RELEASE_BASE}/libghostty-vt-windows-amd64.dll`,
	},
	"win-arm64": {
		name: "ghostty-vt.dll",
		sha256: "de56a362f12cce8be38e883ffc8aec90a890e0574eb73aac6e833a60fda26064",
		url: `${GHOSTTY_VT_RELEASE_BASE}/libghostty-vt-windows-arm64.dll`,
	},
	"linux-x64": {
		name: "libghostty-vt.so",
		sha256: "9dcd8af0de67778a561f436cb673a9fb1738be8fa00849dad49606baed1e57d7",
		url: `${GHOSTTY_VT_RELEASE_BASE}/libghostty-vt-linux-amd64.so`,
	},
	"linux-arm64": {
		name: "libghostty-vt.so",
		sha256: "fb163f8f123206956751f1c4f0303b40899513b7dc171a8ab8d85ba7cd541bc0",
		url: `${GHOSTTY_VT_RELEASE_BASE}/libghostty-vt-linux-arm64.so`,
	},
};

export function ghosttyVtArtifact(platform: string): GhosttyVtArtifact {
	const isWin = platform.startsWith("win");
	const arch = platform.endsWith("-arm64") ? "arm64" : "x64";
	const artifact = GHOSTTY_VT_ARTIFACTS[`${isWin ? "win" : "linux"}-${arch}`];
	if (!artifact) throw new Error(`unsupported platform for libghostty-vt: ${platform}`);
	return artifact;
}

const CLI_HEAD_BYTES = 64 * 1024;
const WRAPPER_EXTENSIONS: Record<string, true> = {
	".bat": true,
	".bunx": true,
	".cjs": true,
	".cmd": true,
	".js": true,
	".mjs": true,
	".ps1": true,
	".sh": true,
	".ts": true,
};
const BUN_SHIM_MARKERS = ["bun_shim_impl", "could not find bin metadata file", "Bun failed to remap this bin"] as const;
const STANDALONE_BINARY_MAGICS: readonly Buffer[] = [
	Buffer.from("MZ", "latin1"), // Windows PE
	Buffer.from([0x7f, 0x45, 0x4c, 0x46]), // ELF
	Buffer.from([0xfe, 0xed, 0xfa, 0xce]), // Mach-O 32
	Buffer.from([0xce, 0xfa, 0xed, 0xfe]),
	Buffer.from([0xfe, 0xed, 0xfa, 0xcf]), // Mach-O 64
	Buffer.from([0xcf, 0xfa, 0xed, 0xfe]),
	Buffer.from([0xca, 0xfe, 0xba, 0xbe]), // Mach-O universal
];

function arg(name: string): string | undefined {
	const index = process.argv.indexOf(`--${name}`);
	if (index >= 0) return process.argv[index + 1];
	const inline = process.argv.find(value => value.startsWith(`--${name}=`));
	return inline?.split("=", 2)[1];
}

function flag(name: string): boolean {
	const inline = process.argv.find(value => value.startsWith(`--${name}=`));
	if (inline) {
		const value = inline.slice(name.length + 3).toLowerCase();
		return value !== "0" && value !== "false";
	}
	return process.argv.includes(`--${name}`);
}

function required(name: string): string {
	const value = arg(name);
	if (!value) throw new Error(`missing --${name}`);
	return value;
}

export interface PlatformBinaryNames {
	isWin: boolean;
	arch: "x64" | "arm64";
	goos: "windows" | "linux";
	ext: "" | ".exe";
	hostBinary: string;
	cliName: string;
	ideName: string;
	wavesrvName: string;
	wshName: string;
}

export function platformBinaryNames(platform: string, version: string): PlatformBinaryNames {
	const isWin = platform.startsWith("win");
	const arch = platform.endsWith("-arm64") ? "arm64" : "x64";
	const goos = isWin ? "windows" : "linux";
	const ext = isWin ? ".exe" : "";
	return {
		isWin,
		arch,
		goos,
		ext,
		hostBinary: `zeta-terminal${ext}`,
		cliName: `zetacode${ext}`,
		ideName: `zetaide${ext}`,
		wavesrvName: `wavesrv.${arch}${ext}`,
		wshName: `wsh-${version}-${goos}.${arch}${ext}`,
	};
}

async function requireRegularFile(file: string, what: string): Promise<number> {
	let stat;
	try {
		stat = await fs.stat(file);
	} catch {
		throw new Error(`${what} not found: ${file}`);
	}
	if (!stat.isFile() || stat.size <= 0) {
		throw new Error(`${what} is empty or not a file: ${file}`);
	}
	return stat.size;
}

/**
 * Extract the `main.WaveVersion` linked into a wavesrv/wsh binary. The Go
 * linker stores `-ldflags ... -X main.WaveVersion=<version>` in the build
 * info section, so this works for cross-built binaries without executing them.
 */
export function readWaveVersion(bytes: Uint8Array): string | undefined {
	const text = new TextDecoder("latin1").decode(bytes);
	const linked = text.match(/\bmain\.WaveVersion=([^\s"'\\]+)/u);
	if (linked?.[1]) return linked[1];
	const generic = text.match(/\bWaveVersion=([0-9][0-9A-Za-z.+-]*)/u);
	return generic?.[1];
}

export interface DistPayloadInfo {
	wavesrvPath: string;
	wavesrvVersion: string;
	wshPath: string;
	wshVersion: string;
}

export async function validateDistPayload(options: {
	platform: string;
	version: string;
	dist: string;
}): Promise<DistPayloadInfo> {
	const { platform, version, dist } = options;
	const names = platformBinaryNames(platform, version);
	// A stale upstream `terminal/dist` must never be packaged as Zeta Terminal:
	// its default web tab and Electron-only APIs do not belong to this host.
	const indexHtmlPath = path.join(dist, "frontend", "index.html");
	let indexHtml: string;
	try {
		indexHtml = await fs.readFile(indexHtmlPath, "utf8");
	} catch {
		throw new Error(`missing Terminal frontend build: ${indexHtmlPath}`);
	}
	if (!/<title>\s*Zeta Terminal\s*<\/title>/iu.test(indexHtml)) {
		throw new Error(
			`${indexHtmlPath} is not a Zeta Terminal build (title must be "Zeta Terminal"); rebuild terminal/frontend first`,
		);
	}

	const wavesrvPath = path.join(dist, "bin", names.wavesrvName);
	await requireRegularFile(wavesrvPath, `required ${names.goos} wavesrv binary`);
	const wavesrvVersion = readWaveVersion(await fs.readFile(wavesrvPath));
	if (!wavesrvVersion) {
		throw new Error(`cannot read main.WaveVersion from ${wavesrvPath}; rebuild the Terminal backend for ${version}`);
	}
	if (wavesrvVersion !== version) {
		throw new Error(
			`${wavesrvPath}: WaveVersion ${wavesrvVersion} != package version ${version}; rebuild the Terminal backend for ${version}`,
		);
	}

	const wshPath = path.join(dist, "bin", names.wshName);
	let wshVersion = "";
	try {
		await requireRegularFile(wshPath, `required ${names.goos} wsh binary for ${version}`);
	} catch (error) {
		// A minimal dist may not carry shell-integration binaries. If any wsh
		// binary is present, however, the target platform's matching version
		// must exist: packaging must not ship only stale wsh files.
		let wshEntries: string[] = [];
		try {
			wshEntries = (await fs.readdir(path.join(dist, "bin"))).filter(name => name.startsWith("wsh-"));
		} catch {
			wshEntries = [];
		}
		if (wshEntries.length > 0) throw error;
		return { wavesrvPath, wavesrvVersion, wshPath: "", wshVersion };
	}
	wshVersion = readWaveVersion(await fs.readFile(wshPath)) ?? "";
	if (!wshVersion) {
		throw new Error(`cannot read main.WaveVersion from ${wshPath}; rebuild wsh for ${version}`);
	}
	if (wshVersion !== version) {
		throw new Error(
			`${wshPath}: WaveVersion ${wshVersion} != package version ${version}; rebuild wsh for ${version}`,
		);
	}
	return { wavesrvPath, wavesrvVersion, wshPath, wshVersion };
}

export async function readPackageVersion(root: string, rel: string): Promise<string> {
	let manifest: { version?: unknown };
	try {
		manifest = JSON.parse(await fs.readFile(path.join(root, rel), "utf8")) as { version?: unknown };
	} catch {
		throw new Error(`${rel}: unreadable package manifest`);
	}
	if (typeof manifest.version !== "string" || manifest.version.trim() === "") {
		throw new Error(`${rel}: missing package version`);
	}
	return manifest.version.trim();
}

export async function validateTerminalVersion(root: string, version: string): Promise<void> {
	const terminalVersion = await readPackageVersion(root, "terminal/package.json");
	if (terminalVersion !== version) {
		throw new Error(
			`--version ${version} does not match terminal/package.json ${terminalVersion}; pass the Terminal line version`,
		);
	}
}

export async function validatePackageVersions(root: string, version: string): Promise<string> {
	await validateTerminalVersion(root, version);
	return readPackageVersion(root, "packages/coding-agent/package.json");
}

export function parseCliVersionOutput(output: string): string | undefined {
	const trimmed = output.trim();
	if (!trimmed) return undefined;
	const token = trimmed.split(/\s+/u).at(-1) ?? "";
	const slash = token.lastIndexOf("/");
	const raw = slash >= 0 ? token.slice(slash + 1) : token;
	const version = raw.replace(/^v/u, "");
	return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(version) ? version : undefined;
}

async function pathExists(file: string): Promise<boolean> {
	try {
		await fs.stat(file);
		return true;
	} catch {
		return false;
	}
}

export function sha256Hex(bytes: Uint8Array): string {
	return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

export async function sha256File(file: string): Promise<string> {
	return sha256Hex(await fs.readFile(file));
}

export async function verifySha256File(file: string, expectedSha256: string, what = "file"): Promise<void> {
	const expected = expectedSha256.toLowerCase();
	const actual = await sha256File(file);
	if (actual !== expected) {
		throw new Error(
			`${what} SHA-256 mismatch for ${file}: expected ${expected}, got ${actual}; refusing to ship an unverified file`,
		);
	}
}

export interface ResolveGhosttyVtOptions {
	root: string;
	platform: string;
	/** Pre-downloaded library supplied with --ghostty-vt; verified against the pinned hash. */
	file?: string;
	/** Cache root override; defaults to ZETA_MYGO_NATIVE_CACHE or <root>/temp/mygo-natives. */
	cacheDir?: string;
	/** Artifact metadata override for deterministic tests; defaults to the pinned platform map. */
	artifact?: GhosttyVtArtifact;
	/** Fetch implementation override for deterministic tests; defaults to global fetch. */
	fetchImpl?: (url: string) => Promise<Response>;
}

export interface ResolvedGhosttyVt {
	path: string;
	name: string;
	sha256: string;
}

export async function resolveGhosttyVt(options: ResolveGhosttyVtOptions): Promise<ResolvedGhosttyVt> {
	const artifact = options.artifact ?? ghosttyVtArtifact(options.platform);
	const expected = artifact.sha256.toLowerCase();
	if (options.file) {
		const file = path.resolve(options.file);
		await requireRegularFile(file, "libghostty-vt native library");
		await verifySha256File(file, expected, `libghostty-vt (${artifact.name})`);
		return { path: file, name: artifact.name, sha256: expected };
	}
	const envCache = process.env[GHOSTTY_VT_CACHE_ENV];
	const cacheRoot = path.resolve(
		options.cacheDir ?? (envCache?.trim() ? envCache : undefined) ?? path.join(options.root, "temp", "mygo-natives"),
	);
	const cached = path.join(cacheRoot, expected, artifact.name);
	if (await pathExists(cached)) {
		try {
			await verifySha256File(cached, expected, `cached libghostty-vt (${artifact.name})`);
			return { path: cached, name: artifact.name, sha256: expected };
		} catch {
			// A corrupt cache entry must never be shipped; fetch the pinned asset again.
			await fs.rm(cached, { force: true });
		}
	}
	const fetchImpl = options.fetchImpl ?? fetch;
	let response: Response;
	try {
		response = await fetchImpl(artifact.url);
	} catch (error) {
		throw new Error(
			`cannot download libghostty-vt ${artifact.name} from ${artifact.url}: ${error instanceof Error ? error.message : String(error)}; pass --ghostty-vt <file> or populate ${cached}`,
		);
	}
	if (!response.ok) {
		throw new Error(
			`cannot download libghostty-vt ${artifact.name} from ${artifact.url}: HTTP ${response.status}; pass --ghostty-vt <file> or populate ${cached}`,
		);
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	const actual = sha256Hex(bytes);
	if (actual !== expected) {
		throw new Error(
			`downloaded libghostty-vt ${artifact.name} SHA-256 mismatch from ${artifact.url}: expected ${expected}, got ${actual}; refusing to ship an unverified native library`,
		);
	}
	await fs.mkdir(path.dirname(cached), { recursive: true });
	await fs.writeFile(cached, bytes);
	return { path: cached, name: artifact.name, sha256: expected };
}

async function readHead(file: string, size: number, maxBytes = CLI_HEAD_BYTES): Promise<Buffer> {
	const length = Math.min(size, maxBytes);
	const handle = await fs.open(file, "r");
	try {
		const buffer = Buffer.alloc(length);
		const { bytesRead } = await handle.read(buffer, 0, length, 0);
		return buffer.subarray(0, bytesRead);
	} finally {
		await handle.close();
	}
}

async function ensureExecutable(file: string): Promise<void> {
	if (process.platform === "win32") return;
	const stat = await fs.stat(file);
	if ((stat.mode & 0o111) !== 0) return;
	await fs.chmod(file, stat.mode | 0o755);
}

interface StandaloneExecutableSpec {
	what: string;
	product: string;
	passHint: string;
}

const CLI_EXECUTABLE: StandaloneExecutableSpec = {
	what: "zetacode CLI",
	product: "zetacode",
	passHint: "compiled zetacode CLI",
};

const IDE_EXECUTABLE: StandaloneExecutableSpec = {
	what: "zetaide binary",
	product: "zetaide",
	passHint: "zetaide binary for the target platform",
};

function platformExecutableExpectation(platform: string): { magic: Buffer; label: string } {
	if (platform.startsWith("win")) {
		return { magic: Buffer.from("MZ", "latin1"), label: "Windows PE executable" };
	}
	if (platform.startsWith("linux")) {
		return { magic: Buffer.from([0x7f, 0x45, 0x4c, 0x46]), label: "Linux ELF executable" };
	}
	throw new Error(`unsupported platform for executable validation: ${platform}`);
}

/**
 * Reject package-manager launchers before probing. A Bun `node_modules/.bin`
 * `.exe` is an 8 KB shim that finds its `.bunx` metadata relative to the
 * repository path; copied alone into a zip it fails with "could not find bin
 * metadata file". Script wrappers (`.cmd`, `.bat`, `#!...`) are not standalone
 * binaries either. When a target platform is supplied, the binary must also
 * have that platform's native executable magic so a Linux package never gets a
 * Windows `.exe` (or vice versa).
 */
async function assertStandaloneExecutable(
	file: string,
	spec: StandaloneExecutableSpec,
	platform?: string,
): Promise<void> {
	const resolved = path.resolve(file);
	const size = await requireRegularFile(file, spec.what);
	if (/(?:^|[\\/])node_modules[\\/]\.bin[\\/]/iu.test(resolved)) {
		throw new Error(
			`${spec.what} ${file} points into node_modules/.bin, which is a package-manager shim, not a standalone ${spec.product} binary; pass the ${spec.passHint}`,
		);
	}
	const extension = path.extname(resolved).toLowerCase();
	if (WRAPPER_EXTENSIONS[extension]) {
		throw new Error(
			`${spec.what} ${file} is a ${extension} wrapper/shim, not a standalone ${spec.product} binary; pass the ${spec.passHint}`,
		);
	}
	const sidecar = path.join(path.dirname(resolved), `${path.basename(resolved, path.extname(resolved))}.bunx`);
	if (await pathExists(sidecar)) {
		throw new Error(
			`${spec.what} ${file} is a Bun bin shim (found sidecar ${sidecar}), not a standalone ${spec.product} binary; pass the ${spec.passHint}`,
		);
	}
	const head = await readHead(resolved, size);
	const magic = STANDALONE_BINARY_MAGICS.some(
		marker => head.length >= marker.length && head.subarray(0, marker.length).equals(marker),
	);
	if (!magic) {
		throw new Error(
			`${spec.what} ${file} is not a standalone executable binary (wrapper scripts and launchers are rejected); pass the ${spec.passHint}`,
		);
	}
	if (BUN_SHIM_MARKERS.some(marker => head.includes(marker, 0, "latin1"))) {
		throw new Error(
			`${spec.what} ${file} is a Bun bin shim (${size} B launcher), not a standalone ${spec.product} binary; pass the ${spec.passHint}`,
		);
	}
	if (platform) {
		const expected = platformExecutableExpectation(platform);
		const matches =
			head.length >= expected.magic.length && head.subarray(0, expected.magic.length).equals(expected.magic);
		if (!matches) {
			throw new Error(
				`${spec.what} ${file} is not a ${expected.label} for target ${platform}; pass the matching ${spec.passHint}`,
			);
		}
	}
}

async function assertStandaloneCLI(cli: string, platform?: string): Promise<void> {
	await assertStandaloneExecutable(cli, CLI_EXECUTABLE, platform);
}

/**
 * Validate the zetaide binary shape without executing it: cross-platform
 * packages may stage a binary for another OS, so only the regular-file shape,
 * standalone executable magic, and target platform format are checked.
 */
export async function validateIDE(options: { ide: string; platform: string }): Promise<string> {
	const resolved = path.resolve(options.ide);
	await assertStandaloneExecutable(options.ide, IDE_EXECUTABLE, options.platform);
	return resolved;
}

async function spawnCLIVersion(cliPath: string): Promise<{ stdout: string; stderr: string; code: number }> {
	const proc = Bun.spawn([path.resolve(cliPath), "--version"], {
		stdout: "pipe",
		stderr: "pipe",
		timeout: 15_000,
		windowsHide: true,
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { stdout, stderr, code };
}

export async function probeCLIVersion(cliPath: string): Promise<string> {
	let result: { stdout: string; stderr: string; code: number };
	try {
		result = await spawnCLIVersion(cliPath);
	} catch (error) {
		throw new Error(
			`CLI version check failed (${cliPath} --version): ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	if (result.code !== 0) {
		throw new Error(`CLI version check failed (${cliPath} --version exited ${result.code}): ${result.stderr.trim()}`);
	}
	const version = parseCliVersionOutput(result.stdout);
	if (!version) {
		throw new Error(`CLI ${cliPath} --version did not report a version: ${JSON.stringify(result.stdout.trim())}`);
	}
	return version;
}

async function probeIsolatedCLI(cli: string, probe: (cliPath: string) => Promise<string>): Promise<string> {
	const isolatedDir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-terminal-cli-"));
	const baseName = path.basename(cli);
	const isolatedName =
		process.platform === "win32" && !baseName.toLowerCase().endsWith(".exe") ? `${baseName}.exe` : baseName;
	const isolated = path.join(isolatedDir, isolatedName);
	try {
		await fs.copyFile(cli, isolated);
		await ensureExecutable(isolated);
		try {
			return await probe(isolated);
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			throw new Error(
				`CLI isolated run failed (${cli} copied to ${isolated}): ${detail}; pass a standalone zetacode binary that runs outside the repository (not a Bun shim or wrapper)`,
			);
		}
	} finally {
		await fs.rm(isolatedDir, { recursive: true, force: true });
	}
}

export async function validateCLI(options: {
	cli: string;
	expectedVersion: string;
	probe?: (cliPath: string) => Promise<string>;
	platform?: string;
}): Promise<string> {
	const { cli, expectedVersion } = options;
	await assertStandaloneCLI(cli, options.platform);
	const reported = await probeIsolatedCLI(cli, options.probe ?? probeCLIVersion);
	if (reported !== expectedVersion) {
		throw new Error(
			`${cli}: CLI reports ${reported}, expected ${expectedVersion} from packages/coding-agent/package.json; build the matching zetacode CLI`,
		);
	}
	return reported;
}

export async function verifyStagedCLI(
	stagedCli: string,
	expectedVersion: string,
	probe: (cliPath: string) => Promise<string> = probeCLIVersion,
): Promise<string> {
	await requireRegularFile(stagedCli, "staged zetacode CLI");
	await ensureExecutable(stagedCli);
	let reported: string;
	try {
		reported = await probe(stagedCli);
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		throw new Error(`staged CLI verification failed (${stagedCli}): ${detail}; refusing to write package`);
	}
	if (reported !== expectedVersion) {
		throw new Error(
			`staged CLI verification failed (${stagedCli}): CLI reports ${reported}, expected ${expectedVersion}; refusing to write package`,
		);
	}
	return reported;
}

export interface ValidatePayloadOptions {
	root?: string;
	platform: string;
	version: string;
	dist: string;
	/** Packaging variant; full (default) requires a matching CLI and zetaide binary. */
	variant?: PackageVariant;
	cli?: string;
	ide?: string;
	probeCLI?: (cliPath: string) => Promise<string>;
}

export interface ValidatedPayload extends DistPayloadInfo {
	variant: PackageVariant;
	expectedCliVersion?: string;
	cliVersion?: string;
	idePath?: string;
}

export async function validatePayload(options: ValidatePayloadOptions): Promise<ValidatedPayload> {
	const root = options.root ?? ROOT;
	const variant = parsePackageVariant(options.variant);
	if (variant === "pure") {
		// Pure packages are Terminal-only: the CLI/IDE lines are not required
		// and their manifests or binaries are never inspected.
		await validateTerminalVersion(root, options.version);
		const dist = await validateDistPayload({
			platform: options.platform,
			version: options.version,
			dist: options.dist,
		});
		return { ...dist, variant };
	}
	const expectedCliVersion = await validatePackageVersions(root, options.version);
	const dist = await validateDistPayload({
		platform: options.platform,
		version: options.version,
		dist: options.dist,
	});
	if (!options.cli) {
		throw new Error("full package requires --cli <zetacode binary>; pass it or build --variant pure");
	}
	if (!options.ide) {
		throw new Error("full package requires --ide <zetaide binary>; pass it or build --variant pure");
	}
	const cliVersion = await validateCLI({
		cli: options.cli,
		expectedVersion: expectedCliVersion,
		probe: options.probeCLI,
		platform: options.platform,
	});
	const idePath = await validateIDE({ ide: options.ide, platform: options.platform });
	return { ...dist, variant, expectedCliVersion, cliVersion, idePath };
}

export async function validateBuiltinPlugins(pluginsDir: string): Promise<void> {
	let plugins: Array<{ isDirectory(): boolean; name: string }>;
	try {
		plugins = await fs.readdir(pluginsDir, { withFileTypes: true });
	} catch {
		throw new Error(`built-in plugin payload not found: ${pluginsDir}`);
	}
	if (!plugins.some(entry => entry.isDirectory())) {
		throw new Error(`built-in plugin payload has no plugin directories: ${pluginsDir}`);
	}
}

function distRelativePath(source: string): string {
	const normalized = source.replaceAll("\\", "/").replace(/^\.\//u, "");
	const marker = "/dist/";
	const index = normalized.lastIndexOf(marker);
	if (index >= 0) return normalized.slice(index + marker.length);
	if (normalized === "dist" || normalized.endsWith("/dist")) return "";
	if (normalized.startsWith("dist/")) return normalized.slice("dist/".length);
	return normalized;
}

export function distCopyFilter(version: string, platform?: string): (source: string) => boolean {
	const normalizedVersion = version.replace(/^v/, "");
	const names = platform ? platformBinaryNames(platform, normalizedVersion) : undefined;
	return source => {
		const name = path.basename(source);
		if (source.endsWith(".map") || source.endsWith(".bak") || name === "builder-debug.yml") return false;
		const segments = distRelativePath(source).split("/").filter(Boolean);
		// The MyGo host serves dist/frontend and launches dist/bin; Electron's
		// main/preload bundles are rollback-only and are not shipped.
		if (segments[0] === "main" || segments[0] === "preload") return false;
		if (segments[0] === "bin" && segments.length >= 2) {
			if (names) {
				// Never carry other-platform or stale wavesrv/wsh binaries.
				return name === names.wavesrvName || name === names.wshName;
			}
			if (name.startsWith("wsh-") && !name.startsWith(`wsh-${normalizedVersion}-`)) return false;
		}
		return true;
	};
}

export function runtimePrerequisitesText(version: string, variant: PackageVariant = "full"): string {
	const payloadDescription =
		variant === "full"
			? `This full family bundle ships the native MyGo host with its matching \`zetacode\` CLI and \`zetaide\` binary beside it, plus the \`dist/\` runtime payload.`
			: `This pure Terminal-only package ships the native MyGo host and the \`dist/\` runtime payload. It does not bundle \`zetacode\` or \`zetaide\`; install them separately, for example from system packages, or use the full family bundle.`;
	const bundledTools =
		variant === "full"
			? "- The bundled `zetacode` CLI and `zetaide` binary beside the host are preferred over separate PATH installations."
			: "- This pure package includes no `zetacode` or `zetaide`; provide them through your system packages or PATH.";
	return `# Zeta Terminal runtime prerequisites

Zeta Terminal ${version} — ${payloadDescription}

## Windows 10/11 x64

- Microsoft Edge WebView2 Runtime is required for the native window and for
  embedded browser blocks.
- Nushell is recommended. PowerShell 7+ (\`pwsh.exe\`) is the only supported
  PowerShell; Windows PowerShell 5.1 and \`cmd.exe\` are not supported.
- Optional: set \`ZETA_TERMINAL_CDP_PORT\` to a port in 1-65535 to choose the
  preferred WebView2 CDP loopback port. A busy preferred port is replaced with a
  free loopback port before the endpoint is advertised to sessions. Port \`0\`
  selects an ephemeral CDP port and does not advertise an automation endpoint.

## Linux x64

- GTK 4 and WebKitGTK 6.0 runtime packages are required. No Chromium is bundled.
- Nushell is recommended; Bash, Zsh and Fish are also supported.
- WebKitGTK has no CDP endpoint, so agent browser automation uses the external
  Chromium/CDP fallback.
- On Arch Linux, system-package consumers can choose the full duplicate-carried
  bundle or the pure package paired with system \`zetacode\` and \`zetaide\`
  packages.

## Runtime payload

- Keep \`dist/\` beside the \`zeta-terminal\` executable with the versioned
  \`dist/bin/\` binaries intact. Only the target platform's \`wavesrv\` and
  \`wsh\` binaries are packaged; cross-platform binaries and Electron-only
  \`dist/main\`/\`dist/preload\` directories are excluded.
- The pinned \`libghostty-vt\` native library (\`ghostty-vt.dll\` on Windows,
  \`libghostty-vt.so\` on Linux) is bundled beside the host executable.
  Terminal blocks load it locally; no download is attempted at runtime.
${bundledTools}
- Package updates are disabled in this beta line; update through the package
  manager or install a new build.
`;
}

export async function writePackagedDocs(
	stageDir: string,
	root: string = ROOT,
	version = "",
	variant: PackageVariant = "full",
): Promise<string[]> {
	const docsDir = path.join(stageDir, "docs");
	await fs.mkdir(docsDir, { recursive: true });
	const guideDir = path.join(root, "terminal/mygo-trial/guide");
	for (const name of GUIDE_FILES) {
		await fs.copyFile(path.join(guideDir, name), path.join(docsDir, name));
	}
	await fs.writeFile(
		path.join(docsDir, RUNTIME_PREREQUISITES_FILE),
		runtimePrerequisitesText(version, variant),
		"utf8",
	);
	return [...GUIDE_FILES, RUNTIME_PREREQUISITES_FILE];
}

async function collect(root: string, dir = root): Promise<ZipEntry[]> {
	const entries: ZipEntry[] = [];
	for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) entries.push(...(await collect(root, full)));
		else if (entry.isFile()) entries.push({ name: path.relative(root, full).replaceAll("\\", "/"), file: full });
	}
	return entries.sort((a, b) => a.name.localeCompare(b.name));
}

export async function collectZipEntries(stage: string, names: PlatformBinaryNames): Promise<ZipEntry[]> {
	const entries = await collect(stage);
	if (names.isWin) return entries;
	const ghosttyVtName = ghosttyVtArtifact(`linux-${names.arch}`).name;
	return entries.map(entry => {
		const executable =
			entry.name === names.hostBinary ||
			entry.name === names.cliName ||
			entry.name === names.ideName ||
			entry.name === ghosttyVtName ||
			entry.name.startsWith("dist/bin/");
		return executable ? { ...entry, mode: 0o755 } : entry;
	});
}

async function resolveMakensis(command: string): Promise<string> {
	const hint = "install NSIS or pass --skip-installer to build only the zip for non-publishing packaged smoke";
	if (command.includes("/") || command.includes("\\")) {
		try {
			const stat = await fs.stat(command);
			if (stat.isFile()) return command;
		} catch {
			// Fall through to the shared error below.
		}
		throw new Error(`makensis not found: ${command}; ${hint}`);
	}
	const found = Bun.which(command);
	if (!found) throw new Error(`makensis not found in PATH: ${command}; ${hint}`);
	return found;
}

export interface PackageTerminalOptions {
	root?: string;
	platform: string;
	version: string;
	/** Packaging variant; full (default family bundle) requires `cli` and `ide`. */
	variant?: PackageVariant;
	host: string;
	dist: string;
	/** Required for full packages; ignored for pure Terminal-only packages. */
	cli?: string;
	/** Required for full packages; ignored for pure Terminal-only packages. */
	ide?: string;
	builtinPlugins?: string;
	out: string;
	makensis?: string;
	skipInstaller?: boolean;
	ghosttyVt?: string;
	ghosttyVtCacheDir?: string;
	ghosttyVtArtifact?: GhosttyVtArtifact;
	fetchImpl?: (url: string) => Promise<Response>;
	probeCLI?: (cliPath: string) => Promise<string>;
	probeStagedCLI?: (cliPath: string) => Promise<string>;
}

export interface PackageTerminalResult {
	stage: string;
	variant: PackageVariant;
	zipPath: string;
	ghosttyVtPath: string;
	installerPath?: string;
	archivePath?: string;
	expectedCliVersion?: string;
	cliVersion?: string;
}

export async function packageTerminalMyGo(options: PackageTerminalOptions): Promise<PackageTerminalResult> {
	const root = path.resolve(options.root ?? ROOT);
	const platform = options.platform;
	const version = options.version.replace(/^v/, "");
	const variant = parsePackageVariant(options.variant);
	const host = path.resolve(options.host);
	const dist = path.resolve(options.dist);
	const cli = options.cli ? path.resolve(options.cli) : undefined;
	const ide = options.ide ? path.resolve(options.ide) : undefined;
	const builtinPlugins = options.builtinPlugins ? path.resolve(options.builtinPlugins) : undefined;
	const out = path.resolve(options.out);
	const skipInstaller = options.skipInstaller ?? false;
	const names = platformBinaryNames(platform, version);

	await requireRegularFile(host, "MyGo host binary");
	if (builtinPlugins) await validateBuiltinPlugins(builtinPlugins);
	const payload = await validatePayload({
		root,
		platform,
		version,
		variant,
		dist,
		cli,
		ide,
		probeCLI: options.probeCLI,
	});
	// Pure packages are Terminal-only: they never need NSIS, and Windows pure
	// builds are zip-only. Full Windows packages keep the zip + NSIS installer.
	const installer =
		variant === "full" && names.isWin && !skipInstaller
			? await resolveMakensis(options.makensis ?? "makensis")
			: undefined;
	const ghosttyVt = await resolveGhosttyVt({
		root,
		platform,
		file: options.ghosttyVt,
		cacheDir: options.ghosttyVtCacheDir,
		artifact: options.ghosttyVtArtifact,
		fetchImpl: options.fetchImpl,
	});

	const stage = path.join(out, variant === "pure" ? `stage-${platform}-pure` : `stage-${platform}`);
	await fs.rm(stage, { recursive: true, force: true });
	await fs.mkdir(stage, { recursive: true });
	const stagedHost = path.join(stage, names.hostBinary);
	await fs.copyFile(host, stagedHost);
	let stagedCli: string | undefined;
	let stagedIde: string | undefined;
	if (variant === "full") {
		if (!cli || !ide) {
			throw new Error(
				`full package requires ${!cli ? "--cli <zetacode binary>" : "--ide <zetaide binary>"} after validation; pass both or build --variant pure`,
			);
		}
		stagedCli = path.join(stage, names.cliName);
		stagedIde = path.join(stage, names.ideName);
		await fs.copyFile(cli, stagedCli);
		await fs.copyFile(ide, stagedIde);
		await requireRegularFile(stagedIde, "staged zetaide binary");
	}
	const stagedGhosttyVt = path.join(stage, ghosttyVt.name);
	await fs.copyFile(ghosttyVt.path, stagedGhosttyVt);
	await fs.cp(dist, path.join(stage, "dist"), {
		recursive: true,
		// Source maps, backups, Electron main/preload and other-platform
		// wavesrv/wsh binaries are excluded; keep the target platform payload.
		filter: distCopyFilter(version, platform),
	});
	if (builtinPlugins) {
		await fs.cp(builtinPlugins, path.join(stage, "dist", "builtin-plugins"), { recursive: true });
	}
	for (const name of ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.txt"]) {
		await fs.copyFile(path.join(root, name), path.join(stage, name));
	}
	await writePackagedDocs(stage, root, version, variant);
	if (!names.isWin && process.platform !== "win32") {
		await fs.chmod(stagedHost, 0o755);
		if (stagedCli) await fs.chmod(stagedCli, 0o755);
		if (stagedIde) await fs.chmod(stagedIde, 0o755);
		await fs.chmod(stagedGhosttyVt, 0o755);
		const binDir = path.join(stage, "dist", "bin");
		for (const entry of await fs.readdir(binDir, { withFileTypes: true })) {
			if (entry.isFile()) await fs.chmod(path.join(binDir, entry.name), 0o755);
		}
	}

	// Full packages probe the staged CLI before writing any archive: a shim
	// that happened to pass pre-validation must never produce a zip that looks
	// ready to ship. Pure packages stage no CLI and skip this probe.
	if (variant === "full") {
		if (!stagedCli || payload.expectedCliVersion === undefined) {
			throw new Error("full package is missing staged CLI validation metadata; refusing to write package");
		}
		await verifyStagedCLI(
			stagedCli,
			payload.expectedCliVersion,
			options.probeStagedCLI ?? options.probeCLI ?? probeCLIVersion,
		);
	}

	const baseName = packageArtifactBaseName(platform, version, variant);
	const zipPath = path.join(out, `${baseName}.zip`);
	await writeZip(await collectZipEntries(stage, names), zipPath);

	let installerPath: string | undefined;
	let archivePath: string | undefined;
	if (installer) {
		await fs.copyFile(path.join(root, "terminal/build/installer-mygo.nsi"), path.join(stage, "installer-mygo.nsi"));
		const proc = Bun.spawn([installer, `-DAPP_VERSION=${version}`, "installer-mygo.nsi"], {
			cwd: stage,
			stdout: "inherit",
			stderr: "inherit",
		});
		const code = await proc.exited;
		if (code !== 0) throw new Error(`makensis exited ${code}`);
		const exeName = `${baseName}.exe`;
		installerPath = path.join(out, exeName);
		await fs.rename(path.join(stage, exeName), installerPath);
	} else if (!names.isWin) {
		const tarName = `${baseName}.tar.zst`;
		archivePath = path.join(out, tarName);
		const proc = Bun.spawn(["tar", "--zstd", "-cf", archivePath, "-C", stage, "."], {
			stdout: "inherit",
			stderr: "inherit",
		});
		const code = await proc.exited;
		if (code !== 0) throw new Error(`tar --zstd exited ${code}`);
	}

	return {
		stage,
		variant,
		zipPath,
		ghosttyVtPath: stagedGhosttyVt,
		installerPath,
		archivePath,
		expectedCliVersion: payload.expectedCliVersion,
		cliVersion: payload.cliVersion,
	};
}

async function main(): Promise<void> {
	const platform = required("platform");
	const version = required("version");
	const result = await packageTerminalMyGo({
		platform,
		version,
		variant: parsePackageVariant(arg("variant")),
		host: required("host"),
		dist: required("dist"),
		cli: arg("cli"),
		ide: arg("ide"),
		builtinPlugins: arg("builtin-plugins"),
		out: arg("out") ?? "terminal/make",
		makensis: arg("makensis"),
		ghosttyVt: arg("ghostty-vt"),
		skipInstaller: flag("skip-installer"),
	});
	const artifacts = [result.zipPath, result.installerPath, result.archivePath].filter(
		(file): file is string => file !== undefined,
	);
	const sizes = await Promise.all(
		artifacts.map(async file => `${path.basename(file)}: ${(await fs.stat(file)).size} B`),
	);
	console.log(sizes.join("\n"));
}

if (import.meta.main) {
	main().catch(error => {
		console.error(`package-terminal-mygo: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	});
}
