#!/usr/bin/env bun

/**
 * Decoupled release-line registry — the single source of truth for what each
 * product line owns.
 *
 *   zetacode      vX.Y.Z              Bun/Rust runtime + @linxiraos/* runtime npm packages
 *   zetaide       zetaide-vX.Y.Z      TermIDE workbench/editor npm packages + bare binaries
 *   terminal      zeta-terminal-vX.Y.Z Electron/Go Terminal packages (no npm)
 *
 * The runtime packages stay in lockstep because they share wire/API contracts
 * and the `zeta update` install line. zetaide and Terminal are independent
 * products: their manifests, tags, releases and npm groups move on their own
 * version, never on Zetacode's.
 *
 * `desktop/` is frozen: it is deliberately absent from every line here, so no
 * bump, consistency gate or release-asset list can pull it back in.
 *
 * Tag ownership is exclusive. A `v*` tag means exactly Zetacode; component
 * tags carry their own prefix. `1.6.0` is reserved for explicit manual owner
 * confirmation and is never inferred by a script.
 *
 * CLI:
 *   bun scripts/release-lines.ts resolve-tag zetaide-v1.5.21 [--line zetaide] [--github-output]
 *   bun scripts/release-lines.ts tag zetaide 1.5.21
 *   bun scripts/release-lines.ts list
 */

import { NPM_DISTRIBUTIONS } from "./npm-distributions";

export type ReleaseLineId = "zetacode" | "zetaide" | "terminal";

/** Reserved for explicit manual owner confirmation; never auto-selected. */
export const OWNER_RESERVED_VERSION = "1.6.0";

export interface ReleaseTag {
	line: ReleaseLineId;
	version: string;
	tag: string;
	prerelease: string | null;
}

export interface PayloadFile {
	/** Repo-relative payload binary path. */
	binary: string;
	/** Optional sidecar stamp written by `scripts/stamp-native-version.ts`-style tooling. */
	stamp?: string;
}

export interface ReleaseLine {
	id: ReleaseLineId;
	displayName: string;
	/** Tag prefix including the trailing hyphen (`v`, `zetaide-v`, `zeta-terminal-v`). */
	tagPrefix: string;
	/** Manifest whose version is the line's source of truth. */
	versionSource: string;
	/** Manifests whose `version` must equal the line version. */
	manifests: string[];
	/** Package-lock style manifests: `version` and `packages[""].version` must match. */
	lockManifests?: string[];
	/** Runtime package dirs (zetacode only). */
	packageDirs?: string[];
	/** Root workspaces.catalog keys (zetacode only). */
	catalogKeys?: Array<{ key: string; pkg: string }>;
	/** npm distribution registry line (zetaide only). */
	npmDistributionLine?: "zetaide";
	/** Committed payload binaries that must carry the line version. */
	payloads?: PayloadFile[];
	/** Changelog promoted for this line's release notes. */
	changelog?: string;
	/** Key in release-scope.json (`releases` for zetacode, `componentReleases` otherwise). */
	scopeKey: "releases" | "zetaide" | "zeta-terminal";
	releaseWorkflow: string;
	/** Release-asset families owned by this line. */
	assets: string[];
}

/** Runtime package dirs — the Zetacode lockstep group. */
export const RUNTIME_PACKAGE_DIRS = [
	"packages/utils",
	"packages/agent",
	"packages/catalog",
	"packages/ai",
	"packages/tui",
	"packages/mnemopi",
	"packages/snapcompact",
	"packages/stats",
	"packages/coding-agent",
	"packages/channels",
	"packages/natives",
	"packages/omptype",
	"packages/wire",
	"plugins/official/pi-messenger",
] as const;

/** Root catalog key → package dir mapping for the runtime lockstep group. */
export const RUNTIME_CATALOG_KEYS: ReadonlyArray<{ key: string; pkg: string }> = [
	{ key: "@linxiraos/pi-utils", pkg: "utils" },
	{ key: "@linxiraos/pi-agent-core", pkg: "agent" },
	{ key: "@linxiraos/pi-catalog", pkg: "catalog" },
	{ key: "@linxiraos/pi-ai", pkg: "ai" },
	{ key: "@linxiraos/pi-tui", pkg: "tui" },
	{ key: "@linxiraos/pi-mnemopi", pkg: "mnemopi" },
	{ key: "@linxiraos/zeta-compact", pkg: "snapcompact" },
	{ key: "@linxiraos/pi-stats", pkg: "stats" },
	{ key: "@linxiraos/zeta", pkg: "coding-agent" },
	{ key: "@linxiraos/pi-channels", pkg: "channels" },
	{ key: "@linxiraos/pi-natives", pkg: "natives" },
	{ key: "@linxiraos/zeta-schema", pkg: "omptype" },
	{ key: "@linxiraos/pi-wire", pkg: "wire" },
];

const ZETAIDE_DISTRIBUTIONS = NPM_DISTRIBUTIONS.filter(distribution => distribution.line === "zetaide");
const ZETAIDE_NPM_MANIFESTS = ZETAIDE_DISTRIBUTIONS.flatMap(distribution => [
	`${distribution.dir}/package.json`,
	...distribution.leaves.map(leaf => `${leaf.dir}/package.json`),
]);

export const RELEASE_LINES: Readonly<Record<ReleaseLineId, ReleaseLine>> = {
	zetacode: {
		id: "zetacode",
		displayName: "Zetacode",
		tagPrefix: "v",
		versionSource: "packages/coding-agent/package.json",
		manifests: RUNTIME_PACKAGE_DIRS.map(dir => `${dir}/package.json`),
		packageDirs: [...RUNTIME_PACKAGE_DIRS],
		catalogKeys: [...RUNTIME_CATALOG_KEYS],
		changelog: "UPDATE-LOG.md",
		scopeKey: "releases",
		releaseWorkflow: ".github/workflows/ci.yml",
		assets: [
			"zeta-cli-linux-x64",
			"zeta-cli-linux-musl-x64",
			"zeta-cli-windows-x64.exe",
			"zeta-browser-relay-extension.zip",
			"zeta-plugin-example-*.zip",
			"packaging/package-linkage.json",
			"LICENSE",
			"THIRD-PARTY-NOTICES.txt",
			"SHA256SUMS.txt",
		],
	},
	zetaide: {
		id: "zetaide",
		displayName: "zetaide",
		tagPrefix: "zetaide-v",
		versionSource: "termide/npm/ide/package.json",
		manifests: ZETAIDE_NPM_MANIFESTS,
		npmDistributionLine: "zetaide",
		payloads: [
			{
				binary: "termide/npm/ide-linux-x64/bin/termide-linux-x64",
				stamp: "termide/npm/ide-linux-x64/bin/termide-linux-x64.stamp.json",
			},
			{
				binary: "termide/npm/ide-windows-x64/bin/termide.exe",
				stamp: "termide/npm/ide-windows-x64/bin/termide.exe.stamp.json",
			},
			{ binary: "editor/npm/editor-linux-x64/bin/termide-editor-linux-x64" },
			{ binary: "editor/npm/editor-windows-x64/bin/termide-editor.exe" },
		],
		changelog: "termide/CHANGELOG.md",
		scopeKey: "zetaide",
		releaseWorkflow: ".github/workflows/zetaide-release.yml",
		assets: ["zeta-ide-linux-x64", "zeta-ide-win-x64.exe", "LICENSE", "THIRD-PARTY-NOTICES.txt", "SHA256SUMS.txt"],
	},
	terminal: {
		id: "terminal",
		displayName: "Zeta Terminal",
		tagPrefix: "zeta-terminal-v",
		versionSource: "terminal/package.json",
		manifests: ["terminal/package.json"],
		lockManifests: ["terminal/package-lock.json"],
		changelog: "terminal/CHANGELOG.md",
		scopeKey: "zeta-terminal",
		releaseWorkflow: ".github/workflows/terminal-release.yml",
		assets: [
			"linxira-zeta-terminal-linux-x64-*.zip",
			"linxira-zeta-terminal-win-x64-*.zip",
			"LICENSE",
			"THIRD-PARTY-NOTICES.txt",
			"SHA256SUMS.txt",
		],
	},
};

export const COMPONENT_RELEASE_LINES = ["zetaide", "terminal"] as const;

const STABLE_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$/;

/** Strip a leading `v`; component tags are handled by `parseReleaseTag`. */
export function normalizeVersion(input: string): string {
	return input.trim().replace(/^v/, "");
}

/** `1.6.0` is reserved for explicit manual owner confirmation. */
export function isOwnerReservedVersion(input: string): boolean {
	return normalizeVersion(input) === OWNER_RESERVED_VERSION;
}

/**
 * Throwing guard for the version a script is about to select. No script infers
 * a version today; this keeps a future auto-bump from silently choosing the
 * owner-reserved release.
 */
export function assertVersionSelectable(version: string, options: { ownerConfirmed?: boolean } = {}): void {
	if (isOwnerReservedVersion(version) && options.ownerConfirmed !== true) {
		throw new Error(
			`Version ${OWNER_RESERVED_VERSION} is reserved for explicit manual owner confirmation. ` +
				"Pass --owner-confirmed-1.6.0 (and record the owner decision) to release it.",
		);
	}
}

/**
 * Parse a release tag and assign it to exactly one line.
 *
 * `vX.Y.Z` is Zetacode only. `zetaide-vX.Y.Z` and `zeta-terminal-vX.Y.Z` belong
 * to their components. Anything else (including bare `X.Y.Z`) is not a release
 * tag. Prereleases parse for detection, but component release policy currently
 * rejects them.
 */
export function parseReleaseTag(tag: string): ReleaseTag | null {
	for (const line of Object.values(RELEASE_LINES)) {
		if (!tag.startsWith(line.tagPrefix)) continue;
		const version = tag.slice(line.tagPrefix.length);
		const match = STABLE_SEMVER.exec(version);
		if (!match) continue;
		const core = `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}`;
		return {
			line: line.id,
			version: match[4] ? `${core}-${match[4]}` : core,
			tag,
			prerelease: match[4] ?? null,
		};
	}
	return null;
}

/** Build the tag for a line. Version must be explicit semver (leading `v` allowed). */
export function tagForLine(lineId: ReleaseLineId, versionInput: string): string {
	const line = RELEASE_LINES[lineId];
	const version = normalizeVersion(versionInput);
	if (!STABLE_SEMVER.test(version)) {
		throw new Error(`Invalid ${line.displayName} version "${versionInput}" (expected X.Y.Z).`);
	}
	return `${line.tagPrefix}${version}`;
}

/** Whether a tag belongs to the given line. */
export function tagBelongsToLine(tag: string, lineId: ReleaseLineId): boolean {
	return parseReleaseTag(tag)?.line === lineId;
}

function argValue(args: readonly string[], flag: string): string | null {
	const withEquals = args.find(arg => arg.startsWith(`${flag}=`));
	if (withEquals) return withEquals.slice(flag.length + 1);
	const index = args.indexOf(flag);
	return index === -1 ? null : (args[index + 1] ?? null);
}

async function emitGithubOutputs(values: Record<string, string>): Promise<void> {
	const outputPath = process.env.GITHUB_OUTPUT;
	if (!outputPath) return;
	await Bun.write(
		outputPath,
		`${Object.entries(values)
			.map(([key, value]) => `${key}=${value}`)
			.join("\n")}\n`,
		{ createPath: true },
	);
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const command = args[0];

	if (command === "resolve-tag") {
		const tag = args[1];
		const parsed = tag ? parseReleaseTag(tag) : null;
		const expectedLine = argValue(args, "--line") as ReleaseLineId | null;
		if (!parsed) {
			console.error(`error: "${tag ?? ""}" is not a Zetacode, zetaide or Zeta Terminal release tag`);
			process.exit(1);
		}
		if (expectedLine && parsed.line !== expectedLine) {
			console.error(`error: tag ${tag} belongs to ${parsed.line}, not ${expectedLine}`);
			process.exit(1);
		}
		const values = {
			line: parsed.line,
			version: parsed.version,
			tag: parsed.tag,
			stable: parsed.prerelease === null ? "true" : "false",
		};
		if (args.includes("--github-output")) await emitGithubOutputs(values);
		else console.log(JSON.stringify(values));
		process.exit(0);
	}

	if (command === "tag") {
		const line = args[1] as ReleaseLineId | undefined;
		const version = args[2];
		if (!line || !(line in RELEASE_LINES) || !version) {
			console.error("usage: bun scripts/release-lines.ts tag <zetacode|zetaide|terminal> <version>");
			process.exit(2);
		}
		try {
			console.log(tagForLine(line, version));
		} catch (err) {
			console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
			process.exit(1);
		}
		process.exit(0);
	}

	if (command === "list") {
		console.log(
			JSON.stringify(
				Object.values(RELEASE_LINES).map(line => ({
					id: line.id,
					tagPrefix: line.tagPrefix,
					versionSource: line.versionSource,
					releaseWorkflow: line.releaseWorkflow,
					assets: line.assets,
				})),
				null,
				2,
			),
		);
		process.exit(0);
	}

	console.error(
		"usage: bun scripts/release-lines.ts <resolve-tag|tag|list> [args]\n" +
			"  resolve-tag <tag> [--line <line>] [--github-output]\n" +
			"  tag <line> <version>\n" +
			"  list",
	);
	process.exit(2);
}
