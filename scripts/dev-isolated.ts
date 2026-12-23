#!/usr/bin/env bun
/**
 * Launch the source checkout under the developer isolation profile.
 *
 *   bun scripts/dev-isolated.ts                 # dev zetacode TUI (connected mode)
 *   bun scripts/dev-isolated.ts zeta            # dev ZETA (standalone, local only)
 *   bun scripts/dev-isolated.ts code            # dev zetacode TUI (alias: cli/tui)
 *   bun scripts/dev-isolated.ts serve           # dev host + pages + stats + gateway
 *   bun scripts/dev-isolated.ts pages           # Vite dev server for the HTML pages
 *   bun scripts/dev-isolated.ts demo            # dev serve + pages Vite dev server
 *   bun scripts/dev-isolated.ts stats           # dev stats dashboard only
 *   bun scripts/dev-isolated.ts desktop         # Electron shell on dev state
 *   bun scripts/dev-isolated.ts --print         # resolved paths/ports/env
 *   bun scripts/dev-isolated.ts --check         # guard (exit 1 on drift)
 *
 * Everything after the mode is forwarded to the CLI (`serve` flags included).
 * The profile is defined in `scripts/dev-isolation.ts`; `docs/dev-isolation.md`
 * documents the env matrix, ports, reset steps and audited gaps.
 */
import * as fs from "node:fs";
import * as path from "node:path";

import {
	applyDevIsolationEnv,
	GAPS,
	resolveDevIsolation,
	verifyDevIsolation,
	type DevIsolation,
} from "./dev-isolation";

type Mode = "cli" | "tui" | "zeta" | "code" | "serve" | "pages" | "demo" | "stats" | "desktop";

const MODES: readonly Mode[] = ["cli", "tui", "zeta", "code", "serve", "pages", "demo", "stats", "desktop"];

const USAGE = `Usage: bun scripts/dev-isolated.ts [--print|--check|--json|--help] [mode] [args...]

Modes:
  zeta       Standalone dev ZETA (local-first; never attaches to a host)
  code       Dev zetacode TUI in connected mode (default; aliases: cli/tui)
  serve      Dev host + built HTML pages + stats dashboard + web gateway
  pages      Vite dev server for live HTML page editing (needs a dev serve)
  demo       Start dev serve (if needed) and the pages Vite dev server
  stats      Dev stats dashboard only
  desktop    Electron desktop shell using dev state (requires a running dev serve)

Isolation flags:
  --print    Print resolved paths, ports and environment; do not launch
  --check    Verify the resolution guard and exit
  --json     With --print/--check, emit JSON
  --help     Show this help`;

const CLI_ENTRY = path.join("packages", "coding-agent", "src", "cli.ts");
const STANDALONE_ENTRY = path.join("packages", "coding-agent", "src", "cli-standalone.ts");
const VITE_BIN = path.join("node_modules", "vite", "bin", "vite.js");
const DESKTOP_DIR = "desktop";

interface ParsedArgs {
	mode: Mode;
	print: boolean;
	check: boolean;
	json: boolean;
	passthrough: string[];
}

function fail(message: string): never {
	console.error(`dev-isolated: ${message}`);
	process.exit(1);
}

function parseArgs(argv: string[]): ParsedArgs {
	let mode: Mode = "cli";
	let print = false;
	let check = false;
	let json = false;
	let index = 0;
	while (index < argv.length) {
		const arg = argv[index]!;
		if (arg === "--help" || arg === "-h") {
			console.log(USAGE);
			process.exit(0);
		}
		if (arg === "--print") print = true;
		else if (arg === "--check") check = true;
		else if (arg === "--json") json = true;
		else if ((MODES as readonly string[]).includes(arg)) {
			mode = arg as Mode;
			index++;
			break;
		} else {
			fail(`unknown option before mode: ${arg}\n\n${USAGE}`);
		}
		index++;
	}
	return { mode, print, check, json, passthrough: argv.slice(index) };
}

function describeIsolation(isolation: DevIsolation): Record<string, string> {
	return {
		"config root": isolation.configRoot,
		profile: isolation.profileRoot,
		"agent dir": isolation.agentDir,
		"team db": isolation.teamDb,
		"serve registry": isolation.serveRegistry,
		"serve instance dir": isolation.serveInstanceDir,
		"session tabs": isolation.tabsFile,
		"stats db": isolation.statsDb,
		"trash dir": isolation.trashDir,
		workspace: isolation.workspaceDir,
		"desktop user data": isolation.desktopUserData,
		"pages dir": isolation.pagesDir,
		"web port": String(isolation.ports.web),
		"gateway port": String(isolation.ports.gateway),
		"stats port": String(isolation.ports.stats),
		"pages port": String(isolation.ports.pages),
		"web url": isolation.urls.web,
		"gateway url": isolation.urls.gateway,
		"stats url": isolation.urls.stats,
		"pages url": isolation.urls.pages,
	};
}

function printIsolation(isolation: DevIsolation, json: boolean): void {
	const fields = describeIsolation(isolation);
	if (json) {
		console.log(
			JSON.stringify(
				{
					...fields,
					env: isolation.env,
					clearedEnv: isolation.clearedEnv,
					gaps: GAPS.map(gap => gap.key),
				},
				null,
				2,
			),
		);
		return;
	}
	console.log("Development isolation profile");
	for (const [label, value] of Object.entries(fields)) console.log(`  ${label.padEnd(20)} ${value}`);
	console.log("\nExported environment");
	for (const [key, value] of Object.entries(isolation.env)) console.log(`  ${key}=${value}`);
	console.log("\nCleared from the child environment");
	console.log(`  ${isolation.clearedEnv.join(", ")}`);
	console.log("\nAudited gaps (see docs/dev-isolation.md)");
	for (const gap of GAPS) console.log(`  [${gap.key}] ${gap.summary}`);
}

function verify(isolation: DevIsolation, json: boolean): boolean {
	const failures = verifyDevIsolation(isolation);
	if (json) {
		console.log(JSON.stringify({ ok: failures.length === 0, failures }, null, 2));
	} else if (failures.length === 0) {
		console.log(
			`check-dev-isolation: ok (root ${isolation.configRoot}; ports ${isolation.ports.web}/${isolation.ports.gateway}/${isolation.ports.stats}/${isolation.ports.pages})`,
		);
	} else {
		for (const failure of failures) console.error(`check-dev-isolation: ${failure}`);
	}
	return failures.length === 0;
}

function warnAboutPages(isolation: DevIsolation): void {
	const index = path.join(isolation.pagesDir, "index.html");
	if (!fs.existsSync(index)) {
		console.warn(
			`dev-isolated: built HTML pages are missing at ${isolation.pagesDir}; run \`bun run build:pages\`, ` +
				`or use \`bun scripts/dev-isolated.ts demo\` for the Vite dev server.`,
		);
	}
}

async function spawnInherited(cmd: string[], env: NodeJS.ProcessEnv, cwd: string): Promise<never> {
	const child = Bun.spawn({ cmd, env, cwd, stdio: ["inherit", "inherit", "inherit"] });
	const code = await child.exited;
	process.exit(code ?? 0);
}

function cliCommand(isolation: DevIsolation, args: string[], entry: string = CLI_ENTRY): string[] {
	return [process.execPath, path.join(isolation.repoRoot, entry), ...args];
}

function serveArgs(isolation: DevIsolation): string[] {
	return [
		"serve",
		"--web-port",
		String(isolation.ports.web),
		"--gateway-port",
		String(isolation.ports.gateway),
		"--stats-port",
		String(isolation.ports.stats),
		"--no-browser",
	];
}

function pagesCommand(isolation: DevIsolation): string[] {
	const vite = path.join(isolation.repoRoot, VITE_BIN);
	if (!fs.existsSync(vite)) fail(`Vite is not installed at ${vite}; run \`bun install\` first.`);
	if (!fs.existsSync(isolation.pagesViteConfig)) {
		fail(`pages Vite config is missing at ${isolation.pagesViteConfig}`);
	}
	return [
		process.execPath,
		vite,
		"--config",
		isolation.pagesViteConfig,
		"--host",
		"127.0.0.1",
		"--port",
		String(isolation.ports.pages),
		"--strictPort",
	];
}

function pagesEnv(isolation: DevIsolation, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	return {
		...env,
		ZETA_PAGES_DEV_PORT: String(isolation.ports.pages),
		ZETA_PAGES_PROXY_TARGET: isolation.urls.web,
	};
}

function findElectron(desktopDir: string): string | null {
	const candidates =
		process.platform === "win32"
			? [path.join(desktopDir, "node_modules", "electron", "dist", "electron.exe")]
			: process.platform === "darwin"
				? [
						path.join(
							desktopDir,
							"node_modules",
							"electron",
							"dist",
							"Electron.app",
							"Contents",
							"MacOS",
							"Electron",
						),
					]
				: [path.join(desktopDir, "node_modules", "electron", "dist", "electron")];
	return candidates.find(candidate => fs.existsSync(candidate)) ?? null;
}

interface RegistryRecord {
	webUrl?: string;
}

async function devServeIsRunning(isolation: DevIsolation): Promise<boolean> {
	let url = isolation.urls.web;
	try {
		const record = (await Bun.file(isolation.serveRegistry).json()) as RegistryRecord;
		if (record.webUrl) url = record.webUrl;
	} catch {
		// Missing or torn registry: fall through to the dedicated dev URL.
	}
	try {
		const response = await fetch(`${url.replace(/\/+$/, "")}/api/server/identity`, {
			signal: AbortSignal.timeout(2_500),
		});
		return response.ok;
	} catch {
		return false;
	}
}

async function waitForDevServe(isolation: DevIsolation, child: Bun.Subprocess, timeoutMs = 25_000): Promise<boolean> {
	let exited = false;
	void child.exited.then(
		() => {
			exited = true;
		},
		() => {
			exited = true;
		},
	);
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (exited) return false;
		if (await devServeIsRunning(isolation)) return true;
		await Bun.sleep(200);
	}
	return false;
}

async function launchDesktop(isolation: DevIsolation, env: NodeJS.ProcessEnv, args: string[]): Promise<never> {
	const desktopDir = path.join(isolation.repoRoot, DESKTOP_DIR);
	const mainJs = path.join(desktopDir, "dist", "main.js");
	if (!fs.existsSync(mainJs)) {
		fail(`desktop shell is not built (${mainJs}); run \`npm ci && npm run build\` in ${desktopDir}`);
	}
	const electron = findElectron(desktopDir);
	if (!electron) {
		fail(`Electron is not installed in ${desktopDir}; run \`npm ci\` there`);
	}
	if (!(await devServeIsRunning(isolation))) {
		fail(
			`no dev serve instance answers at ${isolation.urls.web}. Start one first:\n` +
				`  bun scripts/dev-isolated.ts serve\n` +
				`The desktop shell reuses a running dev instance; it must not spawn a service on the installed ports.`,
		);
	}
	const serveCommand = [process.execPath, path.join(isolation.repoRoot, "scripts", "dev-isolated.ts"), "serve"]
		.map(part => (/[\s"']/.test(part) ? `"${part}"` : part))
		.join(" ");
	return spawnInherited(
		[electron, `--user-data-dir=${isolation.desktopUserData}`, ...args, desktopDir],
		{ ...env, ZETA_SERVE_COMMAND: serveCommand },
		desktopDir,
	);
}

async function launchPages(isolation: DevIsolation, env: NodeJS.ProcessEnv, args: string[]): Promise<never> {
	if (!(await devServeIsRunning(isolation))) {
		fail(
			`no dev serve instance answers at ${isolation.urls.web}. Start one first:\n` +
				`  bun scripts/dev-isolated.ts serve\n` +
				`or run \`bun scripts/dev-isolated.ts demo\` to start both.`,
		);
	}
	console.log(
		`dev-isolated: HTML pages dev server at ${isolation.urls.pages}/zeta-pages/ (API proxy ${isolation.urls.web})`,
	);
	await spawnInherited([...pagesCommand(isolation), ...args], pagesEnv(isolation, env), process.cwd());
}

async function launchDemo(isolation: DevIsolation, env: NodeJS.ProcessEnv, args: string[]): Promise<never> {
	const viteCommand = [...pagesCommand(isolation), ...args];
	const children: Bun.Subprocess[] = [];
	let stopping = false;
	const shutdown = (code: number): never => {
		if (!stopping) {
			stopping = true;
			for (const child of children) {
				try {
					child.kill();
				} catch {
					// already gone
				}
			}
		}
		process.exit(code);
	};
	process.on("SIGINT", () => shutdown(0));
	process.on("SIGTERM", () => shutdown(0));

	let serve: Bun.Subprocess | undefined;
	if (!(await devServeIsRunning(isolation))) {
		serve = Bun.spawn({
			cmd: cliCommand(isolation, serveArgs(isolation)),
			env,
			cwd: process.cwd(),
			stdio: ["inherit", "inherit", "inherit"],
		});
		children.push(serve);
		if (!(await waitForDevServe(isolation, serve))) {
			for (const child of children) {
				try {
					child.kill();
				} catch {
					// already gone
				}
			}
			fail(`dev serve did not become ready at ${isolation.urls.web}`);
		}
	}
	const pages = Bun.spawn({
		cmd: viteCommand,
		env: pagesEnv(isolation, env),
		cwd: process.cwd(),
		stdio: ["inherit", "inherit", "inherit"],
	});
	children.push(pages);
	console.log(
		`dev-isolated: demo ready\n` +
			`  pages (Vite): ${isolation.urls.pages}/zeta-pages/\n` +
			`  host + API:   ${isolation.urls.web}\n` +
			`  gateway:      ${isolation.urls.gateway}\n` +
			`  stats:        ${isolation.urls.stats}`,
	);
	const exits: Array<Promise<{ name: string; code: number | null }>> = [
		pages.exited.then(code => ({ name: "pages", code })),
	];
	if (serve) exits.push(serve.exited.then(code => ({ name: "serve", code })));
	const first = await Promise.race(exits);
	if (!stopping) {
		for (const child of children) {
			try {
				child.kill();
			} catch {
				// already gone
			}
		}
	}
	if (first.code !== 0) console.error(`dev-isolated: ${first.name} exited with code ${first.code ?? "null"}`);
	process.exit(first.code ?? 0);
}

const parsed = parseArgs(process.argv.slice(2));
const isolation = resolveDevIsolation();

if (parsed.check) {
	process.exit(verify(isolation, parsed.json) ? 0 : 1);
}
if (parsed.print) {
	printIsolation(isolation, parsed.json);
	process.exit(0);
}

if (parsed.mode === "serve" || parsed.mode === "desktop") warnAboutPages(isolation);
const env = applyDevIsolationEnv(isolation);

if (parsed.mode === "desktop") {
	await launchDesktop(isolation, env, parsed.passthrough);
}
if (parsed.mode === "pages") {
	await launchPages(isolation, env, parsed.passthrough);
}
if (parsed.mode === "demo") {
	await launchDemo(isolation, env, parsed.passthrough);
}

const command =
	parsed.mode === "serve"
		? cliCommand(isolation, [...serveArgs(isolation), ...parsed.passthrough])
		: parsed.mode === "stats"
			? cliCommand(isolation, ["stats", "--port", String(isolation.ports.stats), ...parsed.passthrough])
			: parsed.mode === "zeta"
				? cliCommand(isolation, parsed.passthrough, STANDALONE_ENTRY)
				: cliCommand(isolation, parsed.passthrough);

await spawnInherited(command, env, process.cwd());
