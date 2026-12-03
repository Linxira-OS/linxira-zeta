#!/usr/bin/env bun

/**
 * Build the portable all-in-one Zeta suite.
 *
 * The suite puts the packaged Zeta Terminal, the matching zetacode CLI, zetaide
 * and the TermIDE editor payload in one folder, with launchers that do not
 * depend on npm, PATH or an installer. The Terminal copy already carries its
 * own bundled zetacode under resources/.
 *
 * Usage:
 *   bun scripts/build-all-in-one.ts --terminal <packaged-app-dir> [--cli <file>]
 *     [--ide <file>] [--editor <file>] [--out <dir>] [--zip] [--no-zip]
 *
 * Defaults resolve the Windows x64 artifacts this repository builds:
 *   packages/coding-agent/dist/zeta-cli-win32-x64.exe
 *   termide/npm/ide-windows-x64/bin/termide.exe
 *   editor/npm/editor-windows-x64/bin/termide-editor.exe
 */

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { $ } from "bun";

const ROOT = path.resolve(import.meta.dir, "..");
const PLATFORM_ID =
	process.platform === "win32" ? "win32-x64" : process.platform === "linux" ? "linux-x64" : "darwin-x64";
const NPM_PLATFORM = process.platform === "win32" ? "windows-x64" : PLATFORM_ID;

type Args = {
	terminal?: string;
	cli: string;
	ide: string;
	editor: string;
	out: string;
	zip: boolean;
};

function value(argv: string[], name: string): string | undefined {
	const at = argv.indexOf(name);
	return at >= 0 ? argv[at + 1] : undefined;
}

function defaults(): Args {
	const exe = process.platform === "win32" ? ".exe" : "";
	const platform = PLATFORM_ID;
	const now = new Date();
	const stamp = now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
	return {
		terminal: value(process.argv, "--terminal"),
		cli: value(process.argv, "--cli") ?? path.join(ROOT, "packages/coding-agent/dist", `zeta-cli-${platform}${exe}`),
		ide: value(process.argv, "--ide") ?? path.join(ROOT, "termide/npm", `ide-${NPM_PLATFORM}/bin/termide${exe}`),
		editor:
			value(process.argv, "--editor") ??
			path.join(ROOT, "editor/npm", `editor-${NPM_PLATFORM}/bin/termide-editor${exe}`),
		out: path.resolve(value(process.argv, "--out") ?? path.join(ROOT, "terminal/make", `suite-${stamp}`)),
		zip: !process.argv.includes("--no-zip"),
	};
}

function fail(message: string): never {
	console.error(`build-all-in-one: ${message}`);
	process.exit(1);
}

function requireFile(file: string, label: string): string {
	if (!fs.existsSync(file) || !fs.statSync(file).isFile()) fail(`${label} not found: ${file}`);
	return file;
}

function cloneTree(src: string, dest: string): void {
	fs.mkdirSync(dest, { recursive: true });
	for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
		const from = path.join(src, entry.name);
		const to = path.join(dest, entry.name);
		if (entry.isDirectory()) cloneTree(from, to);
		else if (entry.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(from), to);
		else {
			try {
				fs.linkSync(from, to);
			} catch {
				fs.copyFileSync(from, to);
			}
			fs.chmodSync(to, fs.statSync(src + path.sep + entry.name).mode);
		}
	}
}

function sha256(file: string): string {
	const hash = createHash("sha256");
	const fd = fs.openSync(file, "r");
	const buffer = Buffer.allocUnsafe(8 * 1024 * 1024);
	try {
		for (;;) {
			const read = fs.readSync(fd, buffer, 0, buffer.length, null);
			if (read <= 0) break;
			hash.update(buffer.subarray(0, read));
		}
	} finally {
		fs.closeSync(fd);
	}
	return hash.digest("hex");
}

function versionOf(packageFile: string): string {
	try {
		return (JSON.parse(fs.readFileSync(packageFile, "utf8")) as { version?: string }).version ?? "unknown";
	} catch {
		return "unknown";
	}
}

async function zipDirectory(out: string): Promise<string> {
	const zipPath = `${out}.zip`;
	if (fs.existsSync(zipPath)) fs.rmSync(zipPath);
	const sevenZip =
		Bun.which("7z") ??
		Bun.which("7zz") ??
		(process.platform === "win32" && fs.existsSync("C:\\Program Files\\7-Zip\\7z.exe")
			? "C:\\Program Files\\7-Zip\\7z.exe"
			: undefined);
	if (sevenZip) {
		await $`${sevenZip} a -tzip -mx=6 ${zipPath} .`.cwd(out).quiet();
	} else if (process.platform === "win32") {
		const escapedOut = path.join(out, "*").replace(/'/g, "''");
		const escapedZip = zipPath.replace(/'/g, "''");
		await $`powershell -NoProfile -Command "Compress-Archive -Path '${escapedOut}' -DestinationPath '${escapedZip}' -Force"`.quiet();
	} else {
		await $`zip -qr ${zipPath} .`.cwd(out).quiet();
	}
	return zipPath;
}

const args = defaults();
if (!args.terminal) fail("--terminal <packaged Zeta Terminal directory> is required");
const terminal = path.resolve(args.terminal);
if (!fs.existsSync(terminal) || !fs.statSync(terminal).isDirectory()) fail(`Terminal directory not found: ${terminal}`);
const cli = requireFile(args.cli, "zetacode CLI");
const ide = fs.existsSync(args.ide) ? args.ide : undefined;
const editor = fs.existsSync(args.editor) ? args.editor : undefined;
if (fs.existsSync(args.out)) fail(`output already exists: ${args.out}`);
fs.mkdirSync(args.out, { recursive: true });

const terminalName = process.platform === "win32" ? "Zeta Terminal" : "zeta-terminal";
const exe = process.platform === "win32" ? ".exe" : "";
const products: { name: string; path: string; version: string; bytes: number; sha256: string }[] = [];

console.log(`suite: ${args.out}`);
cloneTree(terminal, path.join(args.out, terminalName));
fs.mkdirSync(path.join(args.out, "cli"), { recursive: true });
const cliDest = path.join(args.out, "cli", `zetacode${exe}`);
fs.copyFileSync(cli, cliDest);
// The Terminal app and the standalone CLI must be the same build, not merely the
// same version string. Overwrite the app's resources copy with the CLI given here.
const bundledCli = path.join(args.out, terminalName, "resources", `zetacode${exe}`);
if (fs.existsSync(bundledCli)) {
	// cloneTree hard-links files; unlink first so replacing the bundled CLI does not
	// write through to the source artifact.
	fs.rmSync(bundledCli);
	fs.copyFileSync(cli, bundledCli);
}
let ideDest: string | undefined;
if (ide) {
	fs.mkdirSync(path.join(args.out, "zetaide"), { recursive: true });
	ideDest = path.join(args.out, "zetaide", `termide${exe}`);
	fs.copyFileSync(ide, ideDest);
}
let editorDest: string | undefined;
if (editor) {
	fs.mkdirSync(path.join(args.out, "editor"), { recursive: true });
	editorDest = path.join(args.out, "editor", `termide-editor${exe}`);
	fs.copyFileSync(editor, editorDest);
}

const terminalExecutable =
	process.platform === "win32"
		? path.join(args.out, terminalName, "Zeta Terminal.exe")
		: path.join(args.out, terminalName, "zeta-terminal");
const terminalVersion = versionOf(path.join(ROOT, "terminal/package.json"));
const cliVersion = versionOf(path.join(ROOT, "packages/coding-agent/package.json"));
const addProduct = (name: string, file: string | undefined, version: string): void => {
	if (!file || !fs.existsSync(file)) return;
	products.push({
		name,
		path: path.relative(args.out, file),
		version,
		bytes: fs.statSync(file).size,
		sha256: sha256(file),
	});
};
addProduct("Zeta Terminal", terminalExecutable, terminalVersion);
addProduct("zetacode", cliDest, cliVersion);
if (ideDest)
	addProduct("zetaide", ideDest, versionOf(path.join(ROOT, "termide/npm", `ide-${NPM_PLATFORM}/package.json`)));
if (editorDest)
	addProduct("editor", editorDest, versionOf(path.join(ROOT, "editor/npm", `editor-${NPM_PLATFORM}/package.json`)));
if (terminalVersion !== cliVersion) {
	console.warn(
		`warning: Terminal ${terminalVersion} and zetacode ${cliVersion} versions differ; the bundle is not a matching pair`,
	);
}

for (const file of ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.txt"]) {
	const source = path.join(ROOT, file);
	if (fs.existsSync(source)) fs.copyFileSync(source, path.join(args.out, file));
}

const readme = `Zeta all-in-one suite
=====================

Zeta Terminal ${terminalVersion}
- Launch: ${terminalName}${path.sep}${terminalName}${exe}
- The Terminal bundle carries its own matching zetacode under ${terminalName}${path.sep}resources${path.sep}.
- No npm install and no PATH edit are required.

Command line
- Agent: cli${path.sep}zetacode${exe}
- IDE: zetaide${path.sep}termide${exe} (or zetaide.cmd)
- Editor payload: editor${path.sep}termide-editor${exe}

Set ZETACODE_PATH only to override the bundled CLI.
TUI is the default renderer; opt into TSP with agent:renderer = tsp.
`;
await Bun.write(path.join(args.out, "README.txt"), readme);
if (process.platform === "win32") {
	await Bun.write(
		path.join(args.out, "start.cmd"),
		`@echo off\r\nstart "" "%~dp0${terminalName}\\${terminalName}.exe"\r\n`,
	);
	await Bun.write(path.join(args.out, "zetacode.cmd"), `@echo off\r\n"%~dp0cli\\zetacode.exe" %*\r\n`);
	if (ide) await Bun.write(path.join(args.out, "zetaide.cmd"), `@echo off\r\n"%~dp0zetaide\\termide.exe" %*\r\n`);
}

const manifest = {
	generatedAt: new Date().toISOString(),
	platform: process.platform,
	arch: process.arch,
	terminalVersion,
	matchingCli: fs.existsSync(bundledCli),
	products,
};
await Bun.write(path.join(args.out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify({ out: args.out, products: products.map(product => product.name), zip: args.zip }, null, 2));
if (args.zip) console.log(`zip: ${await zipDirectory(args.out)}`);
