/**
 * Static guard for the no-console-window invariant.
 *
 * A process spawn can open a terminal window the user never asked for:
 *
 * - Windows: a console program spawned without `windowsHide` gets a fresh
 *   console window whenever the host has no console to share (an ACP/editor
 *   host, a pipe-only service, the Chrome native-messaging host, a ConPTY
 *   child). `windowsHide: true` maps to `CREATE_NO_WINDOW`; a host that *does*
 *   own a console keeps it by computing the flag instead of hard-coding it.
 * - Linux: `x-terminal-emulator`, `gnome-terminal`, `xfce4-terminal`,
 *   `konsole` and `xterm` open a terminal window by definition.
 * - macOS: `open -a Terminal` and `osascript … tell application "Terminal"`.
 * - Windows terminal hosts: `wt.exe`, `WindowsTerminal.exe`, `cmd.exe /c start`
 *   and `conhost`.
 *
 * The guard scans every product source file. Each spawn-family call
 * (`Bun.spawn`, `Bun.spawnSync`, `spawn`, `spawnSync`, `execFile`,
 * `execFileSync`, `execFileAsync`) must either carry `windowsHide`, pass an
 * options value that resolves to it (a same-file `const` object literal, a
 * spread/argument naming one, or a builder listed in
 * `HIDDEN_OPTIONS_BUILDERS`), or appear in one of the two documented lists
 * below. Native `PtySession`/`Shell` spawns are not JS spawns and are covered
 * by their own Rust tests.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.join(import.meta.dir, "..");
const REPO_ROOT = path.resolve(ROOT, "..", "..");
const PACKAGES_ROOT = path.join(REPO_ROOT, "packages");

/** Product sources are scanned in full; these test helpers spawn shells too. */
const EXTRA_SPAWN_SOURCES = ["packages/coding-agent/test/shell-process-worker.test.ts"] as const;

function filesUnder(directory: string): string[] {
	if (fs.statSync(directory).isFile()) return [directory];
	return fs.readdirSync(directory, { withFileTypes: true }).flatMap(dirent => {
		const child = path.join(directory, dirent.name);
		if (dirent.isDirectory()) return filesUnder(child);
		return dirent.isFile() && /\.tsx?$/u.test(child) ? [child] : [];
	});
}

/** Every `packages/<pkg>/src` production source, across the whole workspace. */
function productionSources(): string[] {
	const files: string[] = [];
	for (const entry of fs.readdirSync(PACKAGES_ROOT, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const src = path.join(PACKAGES_ROOT, entry.name, "src");
		if (fs.existsSync(src) && fs.statSync(src).isDirectory()) files.push(...filesUnder(src));
	}
	return files;
}

const rel = (file: string): string => path.relative(REPO_ROOT, file).replaceAll("\\", "/");

const BRACKET_PAIRS: Record<string, string> = { "(": ")", "{": "}", "[": "]" };
const CLOSERS: Record<string, true> = { ")": true, "}": true, "]": true };

/** Tokens after which a `/` starts a regex literal rather than a division. */
const REGEX_ALLOWED_CHAR: Record<string, true> = {
	"(": true,
	",": true,
	"=": true,
	":": true,
	"[": true,
	"!": true,
	"&": true,
	"|": true,
	"?": true,
	"{": true,
	"}": true,
	";": true,
	"+": true,
	"-": true,
	"*": true,
	"%": true,
	"~": true,
	"^": true,
	"<": true,
	">": true,
	"/": true,
	"\\": true,
};
const REGEX_ALLOWED_WORD: Record<string, true> = {
	return: true,
	typeof: true,
	case: true,
	in: true,
	of: true,
	new: true,
	delete: true,
	void: true,
	instanceof: true,
	do: true,
	else: true,
	yield: true,
	await: true,
};

interface StrippedSource {
	/** Comments and string/template/regex contents blanked: call detection. */
	code: string;
	/** Only comments blanked, literals intact: visible-launcher detection. */
	comments: string;
}

/** `[A-Za-z0-9_$]`: the identifier alphabet, plus `$`. */
function isWordChar(char: string): boolean {
	const code = char.charCodeAt(0);
	return (
		code === 36 ||
		code === 95 ||
		(code >= 48 && code <= 57) ||
		(code >= 65 && code <= 90) ||
		(code >= 97 && code <= 122)
	);
}

function isBlankChar(char: string): boolean {
	return char === " " || char === "\n" || char === "\t" || char === "\r" || char === "\f" || char === "\v";
}

/**
 * A small JS/TS lexer. One pass yields two same-length views of the source,
 * with offsets and newlines preserved so the original can be sliced:
 *
 * - `code` blanks comments and string/template/regex contents. Call detection
 *   uses it, so a `spawn(` in a doc string is not a call.
 * - `comments` blanks only comments. The visible-launcher scan uses it, because
 *   a terminal emulator legitimately lives in a string while `conhost` is also
 *   discussed in comments.
 */
function stripSource(source: string): StrippedSource {
	const codeParts: string[] = [];
	const commentsParts: string[] = [];
	let codeAt = 0;
	let commentsAt = 0;
	const blankText = (text: string): string => text.replace(/[^\n]/gu, " ");
	const blankCode = (from: number, to: number): void => {
		if (to <= from) return;
		codeParts.push(source.slice(codeAt, from), blankText(source.slice(from, to)));
		codeAt = to;
	};
	// Ranges arrive in source order, so each view is assembled from a cursor.
	const blankBoth = (from: number, to: number): void => {
		if (to <= from) return;
		blankCode(from, to);
		commentsParts.push(source.slice(commentsAt, from), blankText(source.slice(from, to)));
		commentsAt = to;
	};

	const scanString = (i: number, quote: string): number => {
		const start = i++;
		while (i < source.length) {
			if (source[i] === "\\") {
				i += 2;
				continue;
			}
			if (source[i] === quote) {
				i++;
				break;
			}
			i++;
		}
		blankCode(start, i);
		return i;
	};

	const scanRegex = (i: number): number => {
		const start = i++;
		let inClass = false;
		while (i < source.length) {
			const c = source[i];
			if (c === "\\") {
				i += 2;
				continue;
			}
			if (c === "\n") break;
			if (c === "[") inClass = true;
			else if (c === "]") inClass = false;
			else if (c === "/" && !inClass) {
				i++;
				while (i < source.length && isWordChar(source[i])) i++;
				break;
			}
			i++;
		}
		blankCode(start, i);
		return i;
	};

	const scanTemplate = (i: number): number => {
		i++;
		let chunk = i;
		while (i < source.length) {
			if (source[i] === "\\") {
				i += 2;
				continue;
			}
			if (source[i] === "`") {
				i++;
				blankCode(chunk, i);
				return i;
			}
			if (source[i] === "$" && source[i + 1] === "{") {
				blankCode(chunk, i + 2);
				i = scanCode(i + 2, true);
				// The expression's closing `}` is template punctuation, not code:
				// leaving it in the masked text would unbalance every bracket scan.
				blankCode(i - 1, i);
				chunk = i;
				continue;
			}
			i++;
		}
		blankCode(chunk, i);
		return i;
	};

	function scanCode(i: number, stopAtCloseBrace: boolean): number {
		let depth = 0;
		let prev = "";
		let word = "";
		while (i < source.length) {
			const c = source[i];
			const n = source[i + 1];
			if (c === "/" && n === "/") {
				const start = i;
				while (i < source.length && source[i] !== "\n") i++;
				blankBoth(start, i);
				continue;
			}
			if (c === "/" && n === "*") {
				const start = i;
				i += 2;
				while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i++;
				i = Math.min(i + 2, source.length);
				blankBoth(start, i);
				continue;
			}
			if (c === '"' || c === "'") {
				i = scanString(i, c);
				prev = "x";
				word = "";
				continue;
			}
			if (c === "`") {
				i = scanTemplate(i);
				prev = "x";
				word = "";
				continue;
			}
			const regexAllowed = prev === "" || REGEX_ALLOWED_CHAR[prev] === true || REGEX_ALLOWED_WORD[word] === true;
			if (c === "/" && regexAllowed) {
				const before = i;
				i = scanRegex(i);
				if (i !== before) {
					prev = "x";
					word = "";
					continue;
				}
			}
			if (stopAtCloseBrace) {
				if (c === "{") depth++;
				else if (c === "}" && depth-- === 0) return i + 1;
			}
			if (isBlankChar(c)) {
				i++;
				continue;
			}
			if (isWordChar(c)) {
				const start = i;
				while (i < source.length && isWordChar(source[i])) i++;
				word = source.slice(start, i);
				prev = "x";
				continue;
			}
			prev = c;
			word = "";
			i++;
		}
		return i;
	}

	scanCode(0, false);
	codeParts.push(source.slice(codeAt));
	commentsParts.push(source.slice(commentsAt));
	return { code: codeParts.join(""), comments: commentsParts.join("") };
}

/** Index just past the matching close bracket for the opener at `open`. */
function closeOf(masked: string, open: number): number {
	const stack: string[] = [];
	for (let i = open; i < masked.length; i++) {
		const closer = BRACKET_PAIRS[masked[i]];
		if (closer) stack.push(closer);
		else if (CLOSERS[masked[i]] === true && masked[i] === stack[stack.length - 1]) {
			stack.pop();
			if (stack.length === 0) return i + 1;
		}
	}
	return masked.length;
}

/** Top-level comma-separated arguments of a call whose `(` is at `open - 1`. */
function callArguments(source: string, masked: string, open: number): string[] {
	const end = closeOf(masked, open - 1) - 1;
	const args: string[] = [];
	let depth = 0;
	let start = open;
	for (let i = open; i < end; i++) {
		const ch = masked[i];
		if (BRACKET_PAIRS[ch]) depth++;
		else if (CLOSERS[ch] === true) depth--;
		else if (ch === "," && depth === 0) {
			args.push(source.slice(start, i).trim());
			start = i + 1;
		}
	}
	const tail = source.slice(start, end).trim();
	if (tail.length > 0) args.push(tail);
	return args;
}

const SPAWN_FAMILY: Record<string, true> = {
	spawn: true,
	spawnSync: true,
	execFile: true,
	execFileSync: true,
	execFileAsync: true,
};

const IMPORTED_FROM_CHILD_PROCESS = /\bimport\s+([^;]*?)\bfrom\s+["'](?:node:)?child_process["']/gu;

interface SpawnNames {
	/** Local names bound to a child_process spawn-family export. */
	plain: Record<string, true>;
	/** Namespace imports (`import * as cp from "node:child_process"`). */
	namespaces: Record<string, true>;
}

function spawnNames(source: string): SpawnNames {
	const plain: Record<string, true> = {};
	const namespaces: Record<string, true> = {};
	for (const m of source.matchAll(IMPORTED_FROM_CHILD_PROCESS)) {
		const clause = m[1];
		const braces = /\{([\s\S]*?)\}/u.exec(clause);
		if (braces) {
			for (const part of braces[1].split(",")) {
				const [original, alias] = part.split(/\s+as\s+/u).map(part => part.trim());
				if (original && SPAWN_FAMILY[original] === true) plain[alias || original] = true;
			}
		}
		const ns = /\*\s+as\s+([A-Za-z_$][\w$]*)/u.exec(clause);
		if (ns) namespaces[ns[1]] = true;
	}
	// `execFileAsync` is the promisified `execFile` everywhere in this repo.
	for (const m of source.matchAll(
		/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:[\w$.]*\s*\.\s*)?promisify\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/gu,
	)) {
		if (SPAWN_FAMILY[m[2]] === true || plain[m[2]] === true) plain[m[1]] = true;
	}
	return { plain, namespaces };
}

/** `windowsHide` is present and not statically disabled (`windowsHide: false` / `: 0`). */
const WINDOWS_HIDE = /windowsHide\s*:\s*(?!\s*(?:false\b|0\b))/u;

/**
 * Option builders that set (or compute) `windowsHide` for every call site.
 * `keeps the hidden spawn wrappers hidden` verifies each file still does.
 */
const HIDDEN_OPTIONS_BUILDERS: Record<string, string> = {
	resolveDaemonSpawnOptions: "packages/coding-agent/src/launch/spawn-options.ts",
	resolveHostedSpawnOptions: "packages/coding-agent/src/backend/hosted-spawn.ts",
	runtimeInstallSpawnOptions: "packages/utils/src/runtime-install.ts",
	agySpawnOptions: "packages/ai/src/providers/antigravity-cli/spawn-options.ts",
};

/** Names the call passes straight through as an options value. */
function optionsNames(expression: string): string[] {
	const names: string[] = [];
	const whole = /^\s*([A-Za-z_$][\w$]*)\s*(?:as\s+[^,)]+)?$/u.exec(expression);
	if (whole) names.push(whole[1]);
	for (const m of expression.matchAll(/\.\.\.\s*([A-Za-z_$][\w$]*)/gu)) names.push(m[1]);
	return names;
}

/** Text of `const|let|var <name> = …;`, from the original source. */
function initializerOf(source: string, masked: string, name: string): string | undefined {
	const escaped = name.replaceAll("$", "\\$");
	const declaration = new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\b[^=;\\n]*?=\\s*`, "u").exec(masked);
	if (!declaration) return undefined;
	const start = declaration.index + declaration[0].length;
	let depth = 0;
	for (let i = start; i < masked.length; i++) {
		const ch = masked[i];
		if (BRACKET_PAIRS[ch]) depth++;
		else if (CLOSERS[ch] === true) depth--;
		else if (depth === 0 && (ch === ";" || ch === "\n")) return source.slice(start, i);
	}
	return source.slice(start);
}

/** Whether an options expression (and the constants it spreads) sets `windowsHide`. */
function hiddenOptions(expression: string, source: string, masked: string, depth = 0): boolean {
	if (WINDOWS_HIDE.test(expression)) return true;
	if (depth >= 3) return false;
	const directBuilder = /^\s*([A-Za-z_$][\w$]*)\s*\(/u.exec(expression);
	if (directBuilder && Object.hasOwn(HIDDEN_OPTIONS_BUILDERS, directBuilder[1])) return true;
	for (const name of optionsNames(expression)) {
		const initializer = initializerOf(source, masked, name);
		if (initializer === undefined) continue;
		const builder = /^\s*([A-Za-z_$][\w$]*)\s*\(/u.exec(initializer);
		if (builder && Object.hasOwn(HIDDEN_OPTIONS_BUILDERS, builder[1])) return true;
		if (hiddenOptions(initializer, source, masked, depth + 1)) return true;
	}
	return false;
}

interface SpawnSite {
	line: number;
	callee: string;
	hidden: boolean;
}

/** An `spawn(input: T): R;` method signature in an interface is not a call. */
function isMethodSignature(masked: string, start: number, close: number): boolean {
	const lineStart = masked.lastIndexOf("\n", start) + 1;
	const before = masked.slice(lineStart, start).trim();
	if (before !== "" && !/^(?:readonly|public|private|protected|static|abstract)$/u.test(before)) return false;
	return /^\s*:\s*(?!:)/u.test(masked.slice(close + 1, close + 9));
}

function spawnSites(source: string, masked: string): SpawnSite[] {
	const { plain, namespaces } = spawnNames(source);
	const sites: SpawnSite[] = [];
	const call = /([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)\s*\(|\b([A-Za-z_$][\w$]*)\s*\(/gu;
	for (const m of masked.matchAll(call)) {
		const start = m.index ?? 0;
		const before = start === 0 ? "" : masked[start - 1];
		if (before === "." || /[\w$]/u.test(before)) continue;
		let callee: string | undefined;
		if (m[1] !== undefined) {
			const member = m[2];
			if (m[1] === "Bun" && (member === "spawn" || member === "spawnSync")) callee = `Bun.${member}`;
			else if (Object.hasOwn(namespaces, m[1]) && SPAWN_FAMILY[member] === true) callee = `${m[1]}.${member}`;
			if (callee === undefined) continue;
		} else {
			const name = m[3];
			// `execFileAsync` is always the promisified `execFile` in this repo, and is
			// re-exported by gateways, so it counts no matter where it was imported.
			if (name !== "execFileAsync" && !Object.hasOwn(plain, name)) continue;
			const prefix = masked.slice(Math.max(0, start - 12), start);
			if (/\bfunction\s*$/u.test(prefix) || /\bnew\s+$/u.test(prefix)) continue;
			callee = name;
		}
		const open = start + m[0].length;
		const close = closeOf(masked, open - 1) - 1;
		if (isMethodSignature(masked, start, close)) continue;
		const args = callArguments(source, masked, open);
		sites.push({
			line: masked.slice(0, start).split("\n").length,
			callee,
			// Any argument can be the options bag: `execFile(file, args, options, callback)`
			// puts the options before the callback.
			hidden: args.some(arg => hiddenOptions(arg, source, masked)),
		});
	}
	return sites;
}

/**
 * Spawns that cannot create a console window: GUI executables (which own their
 * window) and helpers that only exist outside Windows. `sites` is the number of
 * un-flagged spawn calls the file is allowed to have, so adding another spawn
 * to one of these files fails until its target is reviewed here.
 */
const NON_CONSOLE_SPAWN_ALLOWLIST: Record<string, { sites: number; reason: string }> = {
	"packages/coding-agent/src/cli/desktop-entry.ts": {
		sites: 1,
		reason: "launches Zeta.exe, the GUI desktop app",
	},
	"packages/coding-agent/src/daemon/client.ts": {
		sites: 1,
		reason: "POSIX branch only; the win32 branch uses native spawnBreakaway",
	},
	"packages/coding-agent/src/tools/browser/launch.ts": {
		sites: 2,
		reason: "Linux executable probe and POSIX-only --version probe of a GUI browser",
	},
	"packages/coding-agent/src/tools/browser/registry.ts": {
		sites: 1,
		reason: "launches the user's GUI browser, whose window is the product",
	},
	"packages/coding-agent/src/tools/browser/relay/chrome/oscrypt.ts": {
		sites: 1,
		reason: "macOS keychain `security` command; no Windows console exists",
	},
	"packages/coding-agent/src/tools/browser/relay/chromium-profiles.ts": {
		sites: 1,
		reason: "restarts the user's GUI browser",
	},
	"packages/coding-agent/src/tools/browser/relay/wsl-networking.ts": {
		sites: 1,
		reason: "WSL-only /bin/wslinfo probe",
	},
	"packages/coding-agent/src/tools/browser/webkit/host.ts": {
		sites: 1,
		reason: "WebKit browser host, a GUI window process",
	},
	"packages/coding-agent/src/tools/browser/webkit/viewer.ts": {
		sites: 1,
		reason: "WebKit viewer, a GUI window process",
	},
	"packages/coding-agent/src/utils/open.ts": { sites: 1, reason: "WSL-only wslpath helper" },
};

/**
 * Spawn sites that are real gaps in the invariant: console programs launched
 * with no `windowsHide`, reachable from a host that owns no console. They are
 * listed instead of failed so the guard passes on the current tree; the test
 * below fails when an entry goes stale (a fix landed) or its count drifts, so
 * the gap cannot disappear silently. TODO: give each site
 * `windowsHide: !hostHasInheritableConsole()` (or `windowsHide: true` where
 * the child never needs console inheritance).
 */
const KNOWN_SOURCE_LEAKS: Record<string, { sites: number; note: string }> = {};

/**
 * Programs that open a visible terminal window by design. They are allowed
 * only behind an explicit user request: the web gateway's `POST /api/open`
 * "terminal" target. Nothing in a normal bash/service/update/LSP/MCP path may
 * name one. Comments are stripped first (`conhost`, for instance, is discussed
 * in several comments); strings are kept, so an argv entry still matches.
 */
const VISIBLE_TERMINAL_LAUNCHER =
	/x-terminal-emulator|gnome-terminal|xfce4-terminal|["']konsole["']|["']xterm["']|["']open["'],\s*["']-a["'],\s*["']Terminal["']|open -a Terminal|tell application ["']Terminal|["']wt\.exe["']|WindowsTerminal\.exe|["']cmd\.exe["'],\s*["']\/d["'],\s*["']\/s["'],\s*["']\/c["'],\s*["']start["']|\bconhost(?:\.exe)?\b/u;
const VISIBLE_TERMINAL_ALLOWLIST: Record<string, true> = {
	"packages/coding-agent/src/server/web-gateway/open.ts": true,
};

/** `createTerminal` is the ACP editor-terminal opt-in; only these modules may call it. */
const CREATE_TERMINAL_SOURCES: Record<string, true> = {
	"packages/coding-agent/src/tools/bash.ts": true,
	"packages/coding-agent/src/modes/acp/acp-client-bridge.ts": true,
	"packages/coding-agent/src/session/client-bridge.ts": true,
	"packages/coding-agent/src/extensibility/extensions/types.ts": true,
};

/** Namespaced spawn wrappers that set `windowsHide` themselves. */
const HIDDEN_SPAWN_WRAPPERS: Record<string, string> = {
	ptree: "packages/utils/src/ptree.ts",
	runHiddenCommand: "packages/utils/src/hidden-command.ts",
};

/**
 * Bun shell template commands (`Bun.$` / `$` imported from "bun") cannot set
 * `windowsHide`, so a console command launched through one flashes a window on
 * Windows. Product code must use `runHiddenCommand` or `Bun.spawn` with
 * `windowsHide` instead; only tests and explicit visible-terminal paths may be
 * allowlisted here.
 */
const BUN_SHELL_ALLOWLIST: Record<string, { sites: number; reason: string }> = {};

const SCANNED_FILES = [...productionSources(), ...EXTRA_SPAWN_SOURCES.map(entry => path.join(REPO_ROOT, entry))];

const BUN_IMPORT = /\bimport\s+([^;]*?)\bfrom\s+["']bun["']/gu;

/** Local names bound to Bun's shell tag (`$` or `$ as ...`) plus `Bun.$`. */
function shellTagNames(source: string): string[] {
	const names = ["Bun.$"];
	for (const match of source.matchAll(BUN_IMPORT)) {
		const braces = /\{([\s\S]*?)\}/u.exec(match[1]);
		if (!braces) continue;
		for (const part of braces[1].split(",")) {
			const [original, alias] = part.split(/\s+as\s+/u).map(part => part.trim());
			if (original === "$") names.push(alias || "$");
		}
	}
	return names;
}

interface ShellSite {
	line: number;
	name: string;
}

/**
 * Bun shell commands used as tagged templates in the masked code view.
 * Template contents are blanked by the lexer, leaving the tag and its opening
 * backtick, so comments, strings and regex literals cannot look like one.
 */
function shellTagSites(source: string, masked: string): ShellSite[] {
	const sites: ShellSite[] = [];
	for (const name of shellTagNames(source)) {
		const pattern = name
			.split(".")
			.map(part => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
			.join("\\s*\\.\\s*");
		const call = new RegExp(`(?<![A-Za-z0-9_$.])${pattern}\\s*\``, "gu");
		for (const match of masked.matchAll(call)) {
			sites.push({
				line: masked.slice(0, match.index).split("\n").length,
				name,
			});
		}
	}
	return sites;
}

interface FileAnalysis {
	sites: SpawnSite[];
	shellSites: ShellSite[];
	launchesVisibleTerminal: boolean;
	callsCreateTerminal: boolean;
}

/** Cheap per-file gate before the lexer: a spawn call always names its callee. */
const MAY_SPAWN = /\bspawn|execFile|createTerminal/u;
const MAY_SHELL = /\bBun\s*\.\s*\$|["']bun["']/u;

/** Every scanned file, stripped and lexed once. */
const ANALYSIS: Record<string, FileAnalysis> = {};
for (const file of SCANNED_FILES) {
	const name = rel(file);
	const source = fs.readFileSync(file, "utf8");
	const perhaps = MAY_SPAWN.test(source) || VISIBLE_TERMINAL_LAUNCHER.test(source) || MAY_SHELL.test(source);
	const stripped = perhaps ? stripSource(source) : undefined;
	const inProductSource = name.startsWith("packages/") && name.includes("/src/");
	ANALYSIS[name] = {
		sites: stripped ? spawnSites(source, stripped.code) : [],
		shellSites: stripped ? shellTagSites(source, stripped.code) : [],
		launchesVisibleTerminal:
			inProductSource && stripped !== undefined && VISIBLE_TERMINAL_LAUNCHER.test(stripped.comments),
		callsCreateTerminal: inProductSource && stripped !== undefined && /\.createTerminal\s*\(/u.test(stripped.code),
	};
}

const UNHIDDEN_COUNT: Record<string, number> = {};
const SHELL_COUNT: Record<string, number> = {};
for (const [name, analysis] of Object.entries(ANALYSIS)) {
	UNHIDDEN_COUNT[name] = analysis.sites.filter(site => !site.hidden).length;
	SHELL_COUNT[name] = analysis.shellSites.length;
}

describe("spawns never open a console window", () => {
	it("hides every console spawn site in product sources", () => {
		const failures: string[] = [];
		for (const [name, analysis] of Object.entries(ANALYSIS)) {
			for (const site of analysis.sites) {
				if (site.hidden) continue;
				if (Object.hasOwn(NON_CONSOLE_SPAWN_ALLOWLIST, name)) continue;
				if (Object.hasOwn(KNOWN_SOURCE_LEAKS, name)) continue;
				failures.push(`${name}:${site.line} ${site.callee}() without windowsHide`);
			}
		}
		expect(failures, "spawn sites missing windowsHide (add windowsHide or an allowlist reason)").toEqual([]);
	});

	it("accounts for every documented exception", () => {
		for (const [name, entry] of Object.entries(NON_CONSOLE_SPAWN_ALLOWLIST)) {
			expect(Object.hasOwn(KNOWN_SOURCE_LEAKS, name), `${name} is both allowed and a known leak`).toBe(false);
			expect(entry.reason.length, `${name} allowlist entry needs a reason`).toBeGreaterThan(0);
			expect(UNHIDDEN_COUNT[name] ?? 0, `${name}: allowlist count is stale`).toBe(entry.sites);
		}
		for (const [name, entry] of Object.entries(KNOWN_SOURCE_LEAKS)) {
			expect(entry.note.length, `${name} leak entry needs a note`).toBeGreaterThan(0);
			expect(UNHIDDEN_COUNT[name] ?? 0, `${name}: leak count changed (fixed? update KNOWN_SOURCE_LEAKS)`).toBe(
				entry.sites,
			);
		}
	});

	it("hides every Bun shell tag in product sources", () => {
		const failures: string[] = [];
		for (const [name, analysis] of Object.entries(ANALYSIS)) {
			for (const site of analysis.shellSites) {
				if (Object.hasOwn(BUN_SHELL_ALLOWLIST, name)) continue;
				failures.push(`${name}:${site.line} ${site.name}\`...\` without windowsHide`);
			}
		}
		expect(failures, "Bun shell commands missing windowsHide (use runHiddenCommand or Bun.spawn)").toEqual([]);
	});

	it("allows Bun shell tags only in tests or explicit visible-terminal paths", () => {
		for (const [name, entry] of Object.entries(BUN_SHELL_ALLOWLIST)) {
			expect(entry.reason.length, `${name} shell allowlist entry needs a reason`).toBeGreaterThan(0);
			const isTest = /(?:^|\/)test\//u.test(name);
			expect(
				isTest || Object.hasOwn(VISIBLE_TERMINAL_ALLOWLIST, name),
				`${name} may use Bun shell only in tests or an explicit visible-terminal path`,
			).toBe(true);
			expect(SHELL_COUNT[name] ?? 0, `${name}: shell allowlist count is stale`).toBe(entry.sites);
		}
	});

	it("detects Bun shell template usage in code, not comments or string literals", () => {
		const sample = [
			"// Bun.$`commented`",
			'const literal = "Bun.$`string`";',
			'import { $ } from "bun";',
			"const a = await Bun.$`bun --version`;",
			"const b = await $`git status`;",
			"const c = `prefix ${await $`inner --flag`} suffix`;",
		].join("\n");
		const sites = shellTagSites(sample, stripSource(sample).code);
		expect(sites.map(site => site.name)).toEqual(["Bun.$", "$", "$"]);
	});

	it("scans every spawn family across all packages' product sources", () => {
		const callees: Record<string, true> = {};
		for (const analysis of Object.values(ANALYSIS)) {
			for (const site of analysis.sites) callees[site.callee] = true;
		}
		for (const callee of ["Bun.spawn", "Bun.spawnSync", "spawn", "spawnSync", "execFile", "execFileAsync"]) {
			expect(Object.hasOwn(callees, callee), `guard no longer finds any ${callee}() call`).toBe(true);
		}
		for (const name of [
			"packages/coding-agent/src/subprocess/worker-client.ts",
			"packages/coding-agent/src/utils/shell-snapshot.ts",
			"packages/coding-agent/src/server/web-gateway/open.ts",
			"packages/coding-agent/src/server/web-gateway/file-index.ts",
			"packages/coding-agent/src/server/web-gateway/skill-updates.ts",
			"packages/coding-agent/src/utils/directory-listing.ts",
			"packages/coding-agent/src/commands/daemon.ts",
			"packages/utils/src/ptree.ts",
			"packages/ai/src/providers/aws-credentials.ts",
			"packages/tui/src/driver/mux/notify.ts",
		]) {
			expect(ANALYSIS[name]?.sites.length ?? 0, `${name} has no spawn-family call`).toBeGreaterThan(0);
		}
	});

	it("keeps the hidden spawn wrappers hidden", () => {
		for (const [wrapper, file] of Object.entries(HIDDEN_OPTIONS_BUILDERS)) {
			const source = fs.readFileSync(path.join(REPO_ROOT, file), "utf8");
			expect(source, `${file} no longer sets windowsHide`).toMatch(WINDOWS_HIDE);
			expect(source, `${file} does not define ${wrapper}`).toContain(`function ${wrapper}`);
		}
		for (const [wrapper, file] of Object.entries(HIDDEN_SPAWN_WRAPPERS)) {
			const pathName = path.join(REPO_ROOT, file);
			const source = fs.readFileSync(pathName, "utf8");
			const sites = spawnSites(source, stripSource(source).code);
			expect(sites.length, `${wrapper} wrapper has no Bun.spawn`).toBeGreaterThan(0);
			for (const site of sites) {
				expect(site.hidden, `${rel(pathName)}:${site.line} ${wrapper}.spawn lost windowsHide`).toBe(true);
			}
		}
	});

	it("keeps visible terminal launchers behind explicit user actions", () => {
		for (const [name, analysis] of Object.entries(ANALYSIS)) {
			if (!analysis.launchesVisibleTerminal) continue;
			expect(Object.hasOwn(VISIBLE_TERMINAL_ALLOWLIST, name), `${name} launches a visible terminal`).toBe(true);
		}
		const opener = fs.readFileSync(
			path.join(REPO_ROOT, "packages/coding-agent/src/server/web-gateway/open.ts"),
			"utf8",
		);
		expect(opener).toContain("handleOpenPost");
		expect(opener).toContain('type: "terminal"');
	});

	it("keeps createTerminal behind the ACP opt-in", () => {
		for (const [name, analysis] of Object.entries(ANALYSIS)) {
			if (!analysis.callsCreateTerminal) continue;
			expect(
				Object.hasOwn(CREATE_TERMINAL_SOURCES, name),
				`${name} calls createTerminal outside the ACP opt-in`,
			).toBe(true);
		}
	});
});

/** Product sources as `{name, text}` for the layout-ownership guards below. */
const PRODUCT_TEXTS = productionSources().map(file => ({
	name: rel(file),
	text: fs.readFileSync(file, "utf8"),
}));

/** The masked text inside the bracket opened at `open` (exclusive). */
function balancedText(masked: string, open: number): string {
	const opener = masked[open];
	const closer = opener === "(" ? ")" : opener === "{" ? "}" : "]";
	let depth = 0;
	for (let i = open + 1; i < masked.length; i++) {
		const ch = masked[i];
		if (ch === opener) depth++;
		else if (ch === closer) {
			if (depth === 0) return masked.slice(open + 1, i);
			depth--;
		}
	}
	return masked.slice(open + 1);
}

/** Whether `expression` (masked code) or the const it names sets `layout`. */
function setsLayout(masked: string, expression: string): boolean {
	if (/\blayout\s*(?::|[,}])/u.test(expression)) return true;
	const identifier = /^\s*([A-Za-z_$][\w$]*)\s*$/u.exec(expression)?.[1];
	if (!identifier) return false;
	const declaration = new RegExp(`\\b(?:const|let|var)\\s+${identifier}\\b[^=]*=\\s*\\{`, "u").exec(masked);
	if (!declaration) return false;
	const open = (declaration.index ?? 0) + declaration[0].length - 1;
	return /\blayout\s*(?::|[,}])/u.test(balancedText(masked, open));
}

describe("execution host and console ownership", () => {
	it("never reads the ambient hosted-shell environment variable in product source", () => {
		const offenders = PRODUCT_TEXTS.filter(({ text }) => text.includes("ZETA_HOSTED_SHELL")).map(({ name }) => name);
		expect(offenders).toEqual([]);
	});

	it("passes explicit layout at every product native Shell/executeShell call", () => {
		const failures: string[] = [];
		for (const { name, text } of PRODUCT_TEXTS) {
			if (!/["']@linxiraos\/pi-natives["']/u.test(text)) continue;
			const nativeImports = [
				...text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']@linxiraos\/pi-natives["']/gsu),
			].map(match => match[1]);
			const imported = new Set(
				nativeImports
					.flatMap(clause => clause.split(","))
					.map(
						part =>
							part
								.trim()
								.replace(/^type\s+/u, "")
								.split(/\s+as\s+/u)[0] ?? "",
					),
			);
			const masked = stripSource(text).code;
			const checkCalls = (pattern: RegExp, label: string) => {
				for (const match of masked.matchAll(pattern)) {
					const open = (match.index ?? 0) + match[0].length - 1;
					const args = balancedText(masked, open);
					if (!setsLayout(masked, args)) {
						const line = masked.slice(0, match.index ?? 0).split("\n").length;
						failures.push(`${name}:${line} ${label} without explicit layout`);
					}
				}
			};
			if (imported.has("Shell")) checkCalls(/\bnew\s+Shell\s*\(/gu, "new Shell()");
			if (imported.has("executeShell")) checkCalls(/\bexecuteShell\s*\(/gu, "executeShell()");
		}
		expect(failures).toEqual([]);
	});

	it("keeps PTY creation behind an explicit viewer token", () => {
		const interactive = PRODUCT_TEXTS.find(item => item.name.endsWith("src/tools/bash-interactive.ts"))!.text;
		expect(interactive).toMatch(/if\s*\(options\.viewer\s*!==\s*"custom-view"\)/u);
		expect(interactive).toMatch(/viewer:\s*PtyViewer/u);
		const executor = PRODUCT_TEXTS.find(item => item.name.endsWith("src/exec/bash-executor.ts"))!.text;
		expect(executor).toMatch(/options\?\.consoleMode\s*===\s*"pty"/u);
		expect(executor).not.toContain("ZETA_HOSTED_SHELL");
		const bash = PRODUCT_TEXTS.find(item => item.name.endsWith("src/tools/bash.ts"))!.text;
		expect(bash).toMatch(/resolvePtyViewer\(/u);
		expect(bash).toMatch(/viewer:\s*run\.viewer/u);
	});

	it("spawns process shells with an explicit process-shell layout", () => {
		const worker = PRODUCT_TEXTS.find(item => item.name.endsWith("src/exec/shell-process-worker.ts"))!.text;
		expect(worker).toMatch(/executionHost:\s*"process-shell"/u);
		expect(worker).toMatch(/resolveShellLayout\(/u);
		const services = PRODUCT_TEXTS.find(item => item.name.endsWith("src/launch/services.ts"))!.text;
		expect(services).toMatch(/console:\s*pty\s*\?\s*"pty"\s*:\s*"hidden"/u);
		const bash = PRODUCT_TEXTS.find(item => item.name.endsWith("src/tools/bash.ts"))!.text;
		expect(bash).toMatch(/console:\s*"pty"/u);
	});

	it("never inherits stdio for background serve/handoff/own-host spawns", () => {
		for (const name of [
			"packages/coding-agent/src/commands/serve.ts",
			"packages/coding-agent/src/server/serve-handoff.ts",
			"packages/coding-agent/src/backend/control.ts",
			"packages/coding-agent/src/backend/own-host.ts",
			"packages/coding-agent/src/commands/daemon.ts",
			"packages/coding-agent/src/backend/hosted-spawn.ts",
		]) {
			const text = PRODUCT_TEXTS.find(item => item.name === name)?.text ?? "";
			expect(text, `${name} is missing`).not.toBe("");
			expect(text, `${name} inherits stdio in a background spawn`).not.toMatch(
				/stdio\s*:\s*(?:["']inherit["']|\[[^\]]*["']inherit["'])/u,
			);
		}
		const serve = PRODUCT_TEXTS.find(item => item.name.endsWith("src/commands/serve.ts"))!.text;
		expect(serve).toContain("spawnHostedProcess");
		expect(serve).not.toMatch(/\bBun\.spawn\s*\(/u);
		const hosted = PRODUCT_TEXTS.find(item => item.name.endsWith("src/backend/hosted-spawn.ts"))!.text;
		expect(hosted).toContain("windowsHide: true");
		expect(hosted).toContain("resolveHostedSpawnOptions");
	});

	it("keeps attach-side VCS helpers on the hidden native path", async () => {
		const statusLine = PRODUCT_TEXTS.find(item => item.name.endsWith("src/modes/interactive/status-line.ts"))!.text;
		expect(statusLine).toContain("@linxiraos/pi-natives/vcs");
		expect(statusLine).not.toMatch(/["']node:child_process["']|["']child_process["']/u);
		const attach = PRODUCT_TEXTS.find(item => item.name.endsWith("src/backend/attach-link.ts"))!.text;
		expect(attach).toMatch(/runBash[\s\S]*#wire\.bash\(/u);
		expect(attach).not.toMatch(/new\s+PtySession\s*\(/u);
	});
});
