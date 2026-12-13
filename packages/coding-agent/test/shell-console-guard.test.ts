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

/** Product sources are scanned in full; these test helpers spawn shells too. */
const EXTRA_SPAWN_SOURCES = ["test/shell-process-worker.test.ts"] as const;

function filesUnder(entry: string): string[] {
	const full = path.join(ROOT, entry);
	if (fs.statSync(full).isFile()) return [full];
	return fs.readdirSync(full, { withFileTypes: true }).flatMap(dirent => {
		const child = path.join(full, dirent.name);
		if (dirent.isDirectory()) return filesUnder(path.relative(ROOT, child));
		return dirent.isFile() && /\.tsx?$/u.test(child) ? [child] : [];
	});
}

const rel = (file: string): string => path.relative(ROOT, file).replaceAll("\\", "/");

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

const IMPORTED_FROM_CHILD_PROCESS = /\bimport\s+([\s\S]{0,400}?)\s+from\s+["'](?:node:)?child_process["']/gu;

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
	resolveDaemonSpawnOptions: "src/launch/spawn-options.ts",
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
	"src/cli/desktop-entry.ts": { sites: 1, reason: "launches Zeta.exe, the GUI desktop app" },
	"src/daemon/client.ts": { sites: 1, reason: "POSIX branch only; the win32 branch uses native spawnBreakaway" },
	"src/tools/browser/launch.ts": {
		sites: 2,
		reason: "Linux executable probe and POSIX-only --version probe of a GUI browser",
	},
	"src/tools/browser/registry.ts": {
		sites: 1,
		reason: "launches the user's GUI browser, whose window is the product",
	},
	"src/tools/browser/relay/chrome/oscrypt.ts": {
		sites: 1,
		reason: "macOS keychain `security` command; no Windows console exists",
	},
	"src/tools/browser/relay/chromium-profiles.ts": { sites: 1, reason: "restarts the user's GUI browser" },
	"src/tools/browser/relay/wsl-networking.ts": { sites: 1, reason: "WSL-only /bin/wslinfo probe" },
	"src/tools/browser/webkit/host.ts": { sites: 1, reason: "WebKit browser host, a GUI window process" },
	"src/tools/browser/webkit/viewer.ts": { sites: 1, reason: "WebKit viewer, a GUI window process" },
	"src/utils/open.ts": { sites: 1, reason: "WSL-only wslpath helper" },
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
const VISIBLE_TERMINAL_ALLOWLIST: Record<string, true> = { "src/server/web-gateway/open.ts": true };

/** `createTerminal` is the ACP editor-terminal opt-in; only these modules may call it. */
const CREATE_TERMINAL_SOURCES: Record<string, true> = {
	"src/tools/bash.ts": true,
	"src/modes/acp/acp-client-bridge.ts": true,
	"src/session/client-bridge.ts": true,
	"src/extensibility/extensions/types.ts": true,
};

/** Namespaced spawn wrappers that set `windowsHide` themselves. */
const HIDDEN_SPAWN_WRAPPERS: Record<string, string> = {
	ptree: path.join(ROOT, "..", "utils", "src", "ptree.ts"),
};

const SCANNED_FILES = [...filesUnder("src"), ...EXTRA_SPAWN_SOURCES.map(entry => path.join(ROOT, entry))];

interface FileAnalysis {
	sites: SpawnSite[];
	launchesVisibleTerminal: boolean;
	callsCreateTerminal: boolean;
}

/** Cheap per-file gate before the lexer: a spawn call always names its callee. */
const MAY_SPAWN = /\bspawn|execFile|createTerminal/u;

/** Every scanned file, stripped and lexed once. */
const ANALYSIS: Record<string, FileAnalysis> = {};
for (const file of SCANNED_FILES) {
	const name = rel(file);
	const source = fs.readFileSync(file, "utf8");
	const perhaps = MAY_SPAWN.test(source) || VISIBLE_TERMINAL_LAUNCHER.test(source);
	const stripped = perhaps ? stripSource(source) : undefined;
	const inProductSource = name.startsWith("src/");
	ANALYSIS[name] = {
		sites: stripped ? spawnSites(source, stripped.code) : [],
		launchesVisibleTerminal:
			inProductSource && stripped !== undefined && VISIBLE_TERMINAL_LAUNCHER.test(stripped.comments),
		callsCreateTerminal: inProductSource && stripped !== undefined && /\.createTerminal\s*\(/u.test(stripped.code),
	};
}

const UNHIDDEN_COUNT: Record<string, number> = {};
for (const [name, analysis] of Object.entries(ANALYSIS)) {
	UNHIDDEN_COUNT[name] = analysis.sites.filter(site => !site.hidden).length;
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

	it("scans every spawn family across product sources", () => {
		const callees: Record<string, true> = {};
		for (const analysis of Object.values(ANALYSIS)) {
			for (const site of analysis.sites) callees[site.callee] = true;
		}
		for (const callee of ["Bun.spawn", "Bun.spawnSync", "spawn", "spawnSync", "execFile", "execFileAsync"]) {
			expect(Object.hasOwn(callees, callee), `guard no longer finds any ${callee}() call`).toBe(true);
		}
		for (const name of [
			"src/subprocess/worker-client.ts",
			"src/utils/shell-snapshot.ts",
			"src/server/web-gateway/open.ts",
			"src/server/web-gateway/file-index.ts",
			"src/server/web-gateway/skill-updates.ts",
			"src/utils/directory-listing.ts",
			"src/commands/daemon.ts",
		]) {
			expect(ANALYSIS[name]?.sites.length ?? 0, `${name} has no spawn-family call`).toBeGreaterThan(0);
		}
	});

	it("keeps the hidden spawn wrappers hidden", () => {
		for (const [wrapper, file] of Object.entries(HIDDEN_OPTIONS_BUILDERS)) {
			const source = fs.readFileSync(path.join(ROOT, file), "utf8");
			expect(source, `${file} no longer sets windowsHide`).toMatch(WINDOWS_HIDE);
			expect(source, `${file} does not define ${wrapper}`).toContain(`function ${wrapper}`);
		}
		for (const [wrapper, file] of Object.entries(HIDDEN_SPAWN_WRAPPERS)) {
			const source = fs.readFileSync(file, "utf8");
			const sites = spawnSites(source, stripSource(source).code);
			expect(sites.length, `${wrapper} wrapper has no Bun.spawn`).toBeGreaterThan(0);
			for (const site of sites) {
				expect(site.hidden, `${rel(file)}:${site.line} ${wrapper}.spawn lost windowsHide`).toBe(true);
			}
		}
	});

	it("keeps visible terminal launchers behind explicit user actions", () => {
		for (const [name, analysis] of Object.entries(ANALYSIS)) {
			if (!analysis.launchesVisibleTerminal) continue;
			expect(Object.hasOwn(VISIBLE_TERMINAL_ALLOWLIST, name), `${name} launches a visible terminal`).toBe(true);
		}
		const opener = fs.readFileSync(path.join(ROOT, "src/server/web-gateway/open.ts"), "utf8");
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
