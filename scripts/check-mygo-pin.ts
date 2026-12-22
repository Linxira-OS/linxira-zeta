#!/usr/bin/env bun
/**
 * REQ-245 Terminal release preflight: MyGo upstream pin check.
 *
 * The Terminal host pins `github.com/egoist/mygo` in
 * `terminal/mygo-trial/go.mod` (with `go.sum` hashes). Before a
 * `zeta-terminal-vX.Y.Z` tag (ADR-0163 keeps that release line dormant until
 * Zeta Code 2.0), run this preflight:
 *
 *   bun scripts/check-mygo-pin.ts --online
 *
 * Local checks (always on): the go.mod pin exists, go.sum has both module
 * hashes, and `terminal/mygo-trial/README.md` records the same current pin.
 *
 * With `--online`, GitHub releases for `egoist/mygo` are compared against the
 * pin. A newer compatible release must either bump `go.mod`/`go.sum`, the
 * README pin record, and pass Terminal CI + host smoke, or be recorded as a
 * deliberate hold in `terminal/mygo-trial/mygo-pin-hold.json`:
 *
 *   { "pinned": "v1.0.0-beta.13", "newer": "v1.0.0-beta.14", "reason": "..." }
 *
 * Usage:
 *   bun scripts/check-mygo-pin.ts [--root <dir>] [--online] [--json]
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";

const DEFAULT_ROOT = path.resolve(import.meta.dir, "..");
export const MYGO_MODULE = "github.com/egoist/mygo";
export const MYGO_RELEASES_URL = "https://api.github.com/repos/egoist/mygo/releases?per_page=30";

export interface MygoHoldRecord {
	pinned?: string;
	newer?: string;
	reason?: string;
}

export interface MygoPinReport {
	module: string;
	pin: string;
	readmePin?: string;
	latest?: string;
	hold?: MygoHoldRecord;
	ok: boolean;
	problems: string[];
}

export interface CheckMygoPinOptions {
	root?: string;
	/** Pre-fetched upstream release tags (tests); when absent no online check runs. */
	upstreamTags?: string[];
	/** Fetch upstream release tags (CLI --online). */
	fetchTags?: () => Promise<string[]>;
}

function normalizeVersion(raw: string): string {
	return raw.trim().replace(/^v/u, "");
}

/** Extract the required module version from a go.mod require block. */
export function parseGoModPin(gomod: string): string | undefined {
	const single = gomod.match(/(?:^|\n)\s*require\s+github\.com\/egoist\/mygo\s+([^\s/]+)/u);
	if (single?.[1]) return single[1];
	const requireBlocks: string[] = [];
	const blockPattern = /require\s*\(([\s\S]*?)\)/gu;
	for (const match of gomod.matchAll(blockPattern)) {
		if (match[1]) requireBlocks.push(match[1]);
	}
	for (const line of gomod.split(/\r?\n/u)) {
		const trimmed = line.trim();
		if (trimmed.startsWith(`${MYGO_MODULE} `)) {
			const fields = trimmed.split(/\s+/u);
			if (fields[1]) return fields[1];
		}
	}
	for (const block of requireBlocks) {
		for (const line of block.split(/\r?\n/u)) {
			const trimmed = line.trim().replace(/\s+\/\/.*$/u, "");
			const fields = trimmed.split(/\s+/u);
			if (fields[0] === MYGO_MODULE && fields[1]) return fields[1];
		}
	}
	return undefined;
}

export function checkGoSum(gosum: string, pin: string): string[] {
	const problems: string[] = [];
	const lines = new Set(
		gosum
			.split(/\r?\n/u)
			.map(line => line.trim())
			.filter(Boolean),
	);
	for (const suffix of ["", "/go.mod"]) {
		const prefix = `${MYGO_MODULE} ${pin}${suffix} h1:`;
		if (![...lines].some(line => line.startsWith(prefix))) {
			problems.push(
				`go.sum missing ${MYGO_MODULE} ${pin}${suffix} h1: entry; run go mod tidy in terminal/mygo-trial`,
			);
		}
	}
	return problems;
}

export function parseReadmePin(readme: string): string | undefined {
	const match = readme.match(/Current MyGo upstream pin:\s*`?v?([0-9A-Za-z.+-]+)`?/u);
	return match?.[1] ? `v${normalizeVersion(match[1])}` : undefined;
}

export function compareSemver(a: string, b: string): number {
	const left = normalizeVersion(a);
	const right = normalizeVersion(b);
	try {
		return Bun.semver.order(left, right);
	} catch {
		return left.localeCompare(right);
	}
}

function isValidSemver(raw: string): boolean {
	return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(normalizeVersion(raw));
}

/** Return upstream tags newer than pin, newest first. */
export function newerUpstreamTags(pin: string, tags: readonly string[]): string[] {
	const seen = new Set<string>();
	const newer: string[] = [];
	for (const raw of tags) {
		const tag = raw.trim().startsWith("v") ? raw.trim() : `v${raw.trim()}`;
		if (!isValidSemver(tag) || seen.has(tag)) continue;
		seen.add(tag);
		if (compareSemver(tag, pin) > 0) newer.push(tag);
	}
	return newer.sort((a, b) => compareSemver(b, a));
}

export async function fetchUpstreamTags(fetchImpl: typeof fetch = fetch): Promise<string[]> {
	const headers: Record<string, string> = {
		Accept: "application/vnd.github+json",
		"User-Agent": "zeta-terminal-release-preflight",
	};
	const token = process.env.GITHUB_TOKEN?.trim();
	if (token) headers.Authorization = `Bearer ${token}`;
	const response = await fetchImpl(MYGO_RELEASES_URL, { headers, signal: AbortSignal.timeout(15_000) });
	if (!response.ok) {
		throw new Error(`GitHub releases request failed: ${response.status} ${response.statusText}`);
	}
	const releases = (await response.json()) as Array<{ tag_name?: unknown; draft?: unknown }>;
	return releases
		.filter(release => !release.draft && typeof release.tag_name === "string")
		.map(release => release.tag_name as string);
}

async function readHoldRecord(root: string): Promise<MygoHoldRecord | undefined> {
	const file = path.join(root, "terminal/mygo-trial/mygo-pin-hold.json");
	try {
		const parsed: unknown = JSON.parse(await fs.readFile(file, "utf8"));
		if (typeof parsed === "object" && parsed !== null) return parsed as MygoHoldRecord;
	} catch {
		// Missing or invalid hold records are handled by the caller.
	}
	return undefined;
}

export async function checkMygoPin(options: CheckMygoPinOptions = {}): Promise<MygoPinReport> {
	const root = options.root ?? DEFAULT_ROOT;
	const problems: string[] = [];
	let pin = "";
	try {
		const gomod = await fs.readFile(path.join(root, "terminal/mygo-trial/go.mod"), "utf8");
		pin = parseGoModPin(gomod) ?? "";
		if (!pin) problems.push(`terminal/mygo-trial/go.mod: missing ${MYGO_MODULE} requirement`);
	} catch {
		problems.push("terminal/mygo-trial/go.mod: unreadable");
	}

	if (pin) {
		try {
			const gosum = await fs.readFile(path.join(root, "terminal/mygo-trial/go.sum"), "utf8");
			problems.push(...checkGoSum(gosum, pin));
		} catch {
			problems.push("terminal/mygo-trial/go.sum: unreadable");
		}
	}

	let readmePin: string | undefined;
	try {
		const readme = await fs.readFile(path.join(root, "terminal/mygo-trial/README.md"), "utf8");
		readmePin = parseReadmePin(readme);
		if (!readmePin) {
			problems.push("terminal/mygo-trial/README.md: missing 'Current MyGo upstream pin: `vX.Y.Z`' record");
		} else if (pin && readmePin !== pin) {
			problems.push(`terminal/mygo-trial/README.md pin ${readmePin} != go.mod pin ${pin}`);
		}
	} catch {
		problems.push("terminal/mygo-trial/README.md: unreadable");
	}

	let upstreamTags: string[] | undefined = options.upstreamTags;
	if (!upstreamTags && options.fetchTags) {
		try {
			upstreamTags = await options.fetchTags();
		} catch (error) {
			problems.push(
				`upstream MyGo release check failed: ${error instanceof Error ? error.message : String(error)}; ` +
					"rerun with network/GitHub access or record the offline preflight result explicitly",
			);
		}
	}

	let latest: string | undefined;
	let hold: MygoHoldRecord | undefined;
	if (pin && upstreamTags) {
		const newer = newerUpstreamTags(pin, upstreamTags);
		latest = newer[0];
		if (newer.length > 0 && latest) {
			hold = await readHoldRecord(root);
			const validHold =
				hold !== undefined &&
				typeof hold.reason === "string" &&
				hold.reason.trim() !== "" &&
				(typeof hold.pinned !== "string" || normalizeVersion(hold.pinned) === normalizeVersion(pin)) &&
				typeof hold.newer === "string" &&
				normalizeVersion(hold.newer) === normalizeVersion(latest);
			if (!validHold) {
				problems.push(
					`newer MyGo release ${latest} exists (pinned ${pin}); bump terminal/mygo-trial/go.mod + go.sum and the README pin, ` +
						"pass Terminal CI + host smoke, or record an incompatible hold in terminal/mygo-trial/mygo-pin-hold.json",
				);
			}
		}
	}

	return { module: MYGO_MODULE, pin, readmePin, latest, hold, ok: problems.length === 0, problems };
}

function parseArgs(args: readonly string[]): { root: string; online: boolean; json: boolean } {
	let root = DEFAULT_ROOT;
	let online = false;
	let json = false;
	for (let i = 0; i < args.length; i++) {
		const value = args[i];
		if (value === "--root") {
			root = path.resolve(args[++i] ?? "");
		} else if (value?.startsWith("--root=")) {
			root = path.resolve(value.split("=", 2)[1] ?? "");
		} else if (value === "--online") {
			online = true;
		} else if (value === "--json") {
			json = true;
		}
	}
	return { root, online, json };
}

async function main(): Promise<void> {
	const { root, online, json } = parseArgs(process.argv.slice(2));
	const report = await checkMygoPin(online ? { root, fetchTags: () => fetchUpstreamTags() } : { root });
	if (json) {
		console.log(JSON.stringify(report, null, 2));
	} else if (report.ok) {
		const details = report.latest && report.hold ? ` (deliberate hold for newer ${report.latest})` : "";
		console.log(`MyGo pin check OK: ${report.module} ${report.pin}${details}`);
	} else {
		console.error(`MyGo pin check failed for ${report.module} ${report.pin || "(unknown)"}:`);
		for (const problem of report.problems) console.error(`  - ${problem}`);
	}
	if (!report.ok) process.exit(1);
}

if (import.meta.main) {
	main().catch(error => {
		console.error(`check-mygo-pin: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	});
}
