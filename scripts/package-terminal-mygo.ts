#!/usr/bin/env bun
/**
 * Package the MyGo Zeta Terminal host.
 *
 * The payload is the Go host, `dist/` (React renderer, wavesrv, schema), the
 * matching zetacode CLI, bundled built-in plugins (when supplied) and the
 * license files. Windows gets a zip plus the NSIS installer from
 * `terminal/build/installer-mygo.nsi`; Linux gets a zip and a tar.zst for the
 * pacman package.
 *
 * Usage:
 *   bun scripts/package-terminal-mygo.ts --platform win-x64 --version 1.5.25 \
 *     --host <zeta-terminal.exe> --dist terminal/dist \
 *     --cli <zetacode.exe> --builtin-plugins packages/coding-agent/dist/builtin-plugins \
 *     --out terminal/make [--makensis makensis]
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { writeZip, type ZipEntry } from "./packaging/zip";

const ROOT = path.resolve(import.meta.dir, "..");

function arg(name: string): string | undefined {
	const index = process.argv.indexOf(`--${name}`);
	if (index >= 0) return process.argv[index + 1];
	const inline = process.argv.find(value => value.startsWith(`--${name}=`));
	return inline?.split("=", 2)[1];
}

function required(name: string): string {
	const value = arg(name);
	if (!value) throw new Error(`missing --${name}`);
	return value;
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

async function main(): Promise<void> {
	const platform = required("platform");
	const version = required("version").replace(/^v/, "");
	const host = path.resolve(required("host"));
	const dist = path.resolve(required("dist"));
	const cli = path.resolve(required("cli"));
	const builtinPlugins = arg("builtin-plugins");
	const out = path.resolve(arg("out") ?? "terminal/make");
	const isWin = platform.startsWith("win");
	const binary = isWin ? "zeta-terminal.exe" : "zeta-terminal";
	const cliName = isWin ? "zetacode.exe" : "zetacode";

	const stage = path.join(out, `stage-${platform}`);
	// A stale upstream `terminal/dist` must never be packaged as Zeta Terminal:
	// its default web tab and Electron-only APIs do not belong to this host.
	const indexHtml = await fs.readFile(path.join(dist, "frontend", "index.html"), "utf8");
	if (!/<title>\s*Zeta Terminal\s*<\/title>/iu.test(indexHtml)) {
		throw new Error(
			`${dist}/frontend/index.html is not a Zeta Terminal build (title must be "Zeta Terminal"); rebuild terminal/frontend first`,
		);
	}
	await fs.rm(stage, { recursive: true, force: true });
	await fs.mkdir(stage, { recursive: true });
	await fs.copyFile(host, path.join(stage, binary));
	await fs.copyFile(cli, path.join(stage, cliName));
	await fs.cp(dist, path.join(stage, "dist"), {
		recursive: true,
		// Source maps and builder backups are development artifacts; shipping
		// them inflates the installer and exposes stale server binaries.
		filter: source => {
			const name = path.basename(source);
			return (
				!source.endsWith(".map") &&
				!source.endsWith(".bak") &&
				!source.endsWith("builder-debug.yml") &&
				(!name.startsWith("wsh-") || name.startsWith(`wsh-${version}-`))
			);
		},
	});
	if (builtinPlugins) {
		const pluginsDir = path.resolve(builtinPlugins);
		let plugins: Array<{ isDirectory(): boolean; name: string }>;
		try {
			plugins = await fs.readdir(pluginsDir, { withFileTypes: true });
		} catch {
			throw new Error(`built-in plugin payload not found: ${pluginsDir}`);
		}
		if (!plugins.some(entry => entry.isDirectory())) {
			throw new Error(`built-in plugin payload has no plugin directories: ${pluginsDir}`);
		}
		await fs.cp(pluginsDir, path.join(stage, "dist", "builtin-plugins"), { recursive: true });
	}
	for (const name of ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.txt"]) {
		await fs.copyFile(path.join(ROOT, name), path.join(stage, name));
	}

	const zipName = `linxira-zeta-terminal-${platform}-${version}.zip`;
	await writeZip(await collect(stage), path.join(out, zipName));

	if (isWin) {
		const makensis = arg("makensis") ?? "makensis";
		await fs.copyFile(path.join(ROOT, "terminal/build/installer-mygo.nsi"), path.join(stage, "installer-mygo.nsi"));
		const proc = Bun.spawn([makensis, `-DAPP_VERSION=${version}`, "installer-mygo.nsi"], {
			cwd: stage,
			stdout: "inherit",
			stderr: "inherit",
		});
		const code = await proc.exited;
		if (code !== 0) throw new Error(`makensis exited ${code}`);
		const exeName = `linxira-zeta-terminal-${platform}-${version}.exe`;
		await fs.rename(path.join(stage, exeName), path.join(out, exeName));
	} else {
		const tarName = `linxira-zeta-terminal-${platform}-${version}.tar.zst`;
		const proc = Bun.spawn(["tar", "--zstd", "-cf", path.join(out, tarName), "-C", stage, "."], {
			stdout: "inherit",
			stderr: "inherit",
		});
		const code = await proc.exited;
		if (code !== 0) throw new Error(`tar --zstd exited ${code}`);
	}

	const sizes = await Promise.all(
		(await fs.readdir(out))
			.filter(name => name.startsWith(`linxira-zeta-terminal-${platform}-${version}`))
			.map(async name => `${name}: ${(await fs.stat(path.join(out, name))).size} B`),
	);
	console.log(sizes.join("\n"));
}

main().catch(error => {
	console.error(`package-terminal-mygo: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
});
