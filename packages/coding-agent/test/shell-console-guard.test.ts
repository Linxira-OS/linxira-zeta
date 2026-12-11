/**
 * Static guard for the Windows hidden-console invariant.
 *
 * A shell spawn is a console program. A console-less host (the TUI behind
 * ConPTY, an ACP host behind an editor, a pipe-only service shell) that spawns
 * one without `windowsHide` gets a fresh console *window*, which Windows may
 * also focus. The native shell spawner and ConPTY paths are covered by their
 * own Rust tests; this guard keeps the JS spawn sites in the shell subsystem
 * from losing the flag.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.join(import.meta.dir, "..");

/** Shell code plus the helpers that launch a shell process or the user's shell. */
const SHELL_SOURCES = [
	"src/exec",
	"src/tools/bash.ts",
	"src/tools/bash-interactive.ts",
	"src/subprocess/worker-client.ts",
	"src/utils/shell-snapshot.ts",
	"test/shell-process-worker.test.ts",
] as const;

function filesUnder(entry: string): string[] {
	const full = path.join(ROOT, entry);
	if (fs.statSync(full).isFile()) return [full];
	return fs.readdirSync(full, { withFileTypes: true }).flatMap(dirent => {
		const child = path.join(full, dirent.name);
		if (dirent.isDirectory()) return filesUnder(path.relative(ROOT, child));
		return dirent.isFile() && /\.tsx?$/u.test(child) ? [child] : [];
	});
}

/** The argument text of every `Bun.spawn(...)`/`Bun.spawnSync(...)` call in `source`. */
function spawnCalls(source: string): string[] {
	const calls: string[] = [];
	for (const match of source.matchAll(/\bBun\.spawn(?:Sync)?\s*\(/gu)) {
		const open = (match.index ?? 0) + match[0].length;
		let depth = 1;
		let quote: string | undefined;
		let at = open;
		for (; at < source.length && depth > 0; at++) {
			const char = source[at];
			if (quote !== undefined) {
				if (char === "\\") at++;
				else if (char === quote) quote = undefined;
				continue;
			}
			if (char === '"' || char === "'" || char === "`") quote = char;
			else if (char === "(") depth++;
			else if (char === ")") depth--;
		}
		calls.push(source.slice(open, at - 1));
	}
	return calls;
}

const FILES = SHELL_SOURCES.flatMap(filesUnder);

/**
 * Programs that open a visible terminal window by design. They are allowed
 * only behind an explicit user request: the web gateway's `POST /api/open`
 * "terminal" target, and the extension `openTerminal`/multiplexer API whose
 * request the user starts. Nothing in a normal bash/service/update/LSP/MCP
 * path may name one.
 */
const VISIBLE_TERMINAL_LAUNCHER =
	/x-terminal-emulator|gnome-terminal|xfce4-terminal|["']konsole["']|["']xterm["']|open["'],\s*["']-a["'],\s*["']Terminal["']|tell application ["']Terminal|["']wt\.exe["']|WindowsTerminal\.exe|["']cmd\.exe["'],\s*["']\/d["'],\s*["']\/s["'],\s*["']\/c["'],\s*["']start["']/u;
const VISIBLE_TERMINAL_ALLOWLIST: Record<string, true> = { "src/server/web-gateway/open.ts": true };

/** Console programs launched by startup/LSP/update/clipboard probes, where the flag sits in an options variable. */
const HIDDEN_CONSOLE_PROBES = [
	"src/tools/host-process-guard.ts",
	"src/lsp/config.ts",
	"src/default-workspace/index.ts",
	"src/discovery/agents.ts",
	"src/utils/clipboard.ts",
	"src/cli/update-cli.ts",
	"src/server/web-gateway/update.ts",
	"src/modes/components/sidebar-git.ts",
	"src/binja/runtime.ts",
	"src/subprocess/worker-runtime.ts",
] as const;

/** `createTerminal` is the ACP editor-terminal opt-in; only these modules may call it. */
const CREATE_TERMINAL_SOURCES: Record<string, true> = {
	"src/tools/bash.ts": true,
	"src/modes/acp/acp-client-bridge.ts": true,
	"src/session/client-bridge.ts": true,
	"src/extensibility/extensions/types.ts": true,
};

describe("shell spawns never open a Windows console", () => {
	it("keeps visible terminal launchers behind explicit user actions", () => {
		for (const file of filesUnder("src")) {
			const name = path.relative(ROOT, file).replaceAll("\\", "/");
			const source = fs.readFileSync(file, "utf8");
			if (VISIBLE_TERMINAL_LAUNCHER.test(source)) {
				expect(Object.hasOwn(VISIBLE_TERMINAL_ALLOWLIST, name), `${name} launches a visible terminal`).toBe(true);
			}
			if (/\.createTerminal\s*\(/u.test(source)) {
				expect(
					Object.hasOwn(CREATE_TERMINAL_SOURCES, name),
					`${name} calls createTerminal outside the ACP opt-in`,
				).toBe(true);
			}
		}
		const opener = fs.readFileSync(path.join(ROOT, "src/server/web-gateway/open.ts"), "utf8");
		expect(opener).toContain("handleOpenPost");
		expect(opener).toContain('type: "terminal"');
	});

	it("hides startup/LSP/update/clipboard console probes", () => {
		for (const file of HIDDEN_CONSOLE_PROBES) {
			const source = fs.readFileSync(path.join(ROOT, file), "utf8");
			expect(source, `${file} spawns a console program without windowsHide`).toMatch(/windowsHide\s*:/u);
		}
	});

	it("scans every spawn site that matters", () => {
		const names = FILES.map(file => path.relative(ROOT, file).replaceAll("\\", "/"));
		expect(names).toContain("src/exec/bash-executor.ts");
		expect(names).toContain("src/exec/shell-process-worker.ts");
		expect(names).toContain("test/shell-process-worker.test.ts");
		for (const file of ["src/utils/shell-snapshot.ts", "src/subprocess/worker-client.ts"]) {
			expect(
				spawnCalls(fs.readFileSync(path.join(ROOT, file), "utf8")).length,
				`${file} has no spawn`,
			).toBeGreaterThan(0);
		}
	});

	for (const file of FILES) {
		const name = path.relative(ROOT, file).replaceAll("\\", "/");
		it(`${name} hides console programs`, () => {
			for (const call of spawnCalls(fs.readFileSync(file, "utf8"))) {
				expect(call, `${name}: Bun.spawn without windowsHide: true`).toContain("windowsHide: true");
			}
		});
	}
});
