/**
 * Team path model: an ownerless team container marker and the upward resolver
 * that turns any cwd inside a team into `{ teamRoot, teamId }`.
 *
 * Layout:
 *
 *   <team>/.zeta/team.json                       ownerless container marker
 *   <team>/repos/<repo>/                         canonical base repository
 *   <team>/worktrees/<repo>/<worker>/<home|task>/
 *
 * A repository registered in place carries `<repo>/.zeta/team-member.json` as
 * an offline breadcrumb; it is a discovery hint only.
 */

import { isEnoent } from "@linxiraos/pi-utils";
import { isRecord } from "@linxiraos/pi-utils/type-guards";
import * as fs from "node:fs";
import * as path from "node:path";
import { TeamError } from "./errors";

/** Current marker schema version. Bump only with a compatible reader. */
export const TEAM_SCHEMA_VERSION = 1;

export const TEAM_MARKER_FILE = path.join(".zeta", "team.json");
export const TEAM_MEMBER_MARKER_FILE = path.join(".zeta", "team-member.json");

export interface TeamMarker {
	schemaVersion: number;
	kind: "team";
	teamId: string;
	name: string;
}

export interface TeamMemberMarker {
	schemaVersion: number;
	kind: "team-member";
	teamId: string;
	repoName: string;
	teamRoot: string;
}

/** Everything the resolver can prove about the current working tree. */
export interface TeamLocation {
	teamRoot: string;
	teamId: string;
	teamName: string;
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === "string" && value.length > 0;
}

/** Read JSON, returning `undefined` when the file is absent. */
async function readJsonIfPresent(file: string): Promise<unknown | undefined> {
	try {
		return await Bun.file(file).json();
	} catch (error) {
		if (isEnoent(error)) return undefined;
		throw error;
	}
}

/** {@link readJsonIfPresent}, for the session-creation path that cannot await. */
function readJsonSyncIfPresent(file: string): unknown | undefined {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch (error) {
		if (isEnoent(error)) return undefined;
		throw error;
	}
	return JSON.parse(text) as unknown;
}

/** Parse and validate a team marker; throws with the offending path. */
export function parseTeamMarker(value: unknown, file: string): TeamMarker {
	if (!isRecord(value)) throw new TeamError(`Invalid team marker (expected an object): ${file}`);
	if (value.kind !== "team") throw new TeamError(`Invalid team marker (kind != "team"): ${file}`);
	if (value.schemaVersion !== TEAM_SCHEMA_VERSION) {
		throw new TeamError(
			`Unsupported team marker schemaVersion ${String(value.schemaVersion)} (expected ${TEAM_SCHEMA_VERSION}): ${file}`,
		);
	}
	if (!isNonEmptyString(value.teamId)) throw new TeamError(`Invalid team marker (missing teamId): ${file}`);
	if (!isNonEmptyString(value.name)) throw new TeamError(`Invalid team marker (missing name): ${file}`);
	return { schemaVersion: TEAM_SCHEMA_VERSION, kind: "team", teamId: value.teamId, name: value.name };
}

/** Parse an external-repository breadcrumb; throws with the offending path. */
export function parseTeamMemberMarker(value: unknown, file: string): TeamMemberMarker {
	if (!isRecord(value)) throw new TeamError(`Invalid team-member marker (expected an object): ${file}`);
	if (value.kind !== "team-member") {
		throw new TeamError(`Invalid team-member marker (kind != "team-member"): ${file}`);
	}
	if (value.schemaVersion !== TEAM_SCHEMA_VERSION) {
		throw new TeamError(
			`Unsupported team-member marker schemaVersion ${String(value.schemaVersion)} (expected ${TEAM_SCHEMA_VERSION}): ${file}`,
		);
	}
	if (!isNonEmptyString(value.teamId)) throw new TeamError(`Invalid team-member marker (missing teamId): ${file}`);
	if (!isNonEmptyString(value.repoName)) {
		throw new TeamError(`Invalid team-member marker (missing repoName): ${file}`);
	}
	if (!isNonEmptyString(value.teamRoot)) throw new TeamError(`Invalid team-member marker (missing teamRoot): ${file}`);
	return {
		schemaVersion: TEAM_SCHEMA_VERSION,
		kind: "team-member",
		teamId: value.teamId,
		repoName: value.repoName,
		teamRoot: value.teamRoot,
	};
}

export function teamMarkerPath(teamRoot: string): string {
	return path.join(teamRoot, TEAM_MARKER_FILE);
}

export function teamMemberMarkerPath(repoRoot: string): string {
	return path.join(repoRoot, TEAM_MEMBER_MARKER_FILE);
}

export function reposRoot(teamRoot: string): string {
	return path.join(teamRoot, "repos");
}

export function worktreesRoot(teamRoot: string): string {
	return path.join(teamRoot, "worktrees");
}

export function baseRepoPath(teamRoot: string, repoName: string): string {
	return path.join(reposRoot(teamRoot), repoName);
}

/** `<team>/worktrees/<repo>/<worker>/<home|task>`. */
export function workerWorktreePath(teamRoot: string, repoName: string, worker: string, entry: string): string {
	return path.join(worktreesRoot(teamRoot), repoName, worker, entry);
}

/** `team/<team>/<worker>/integration` */
export function integrationBranch(teamId: string, worker: string): string {
	return `team/${teamId}/${worker}/integration`;
}

/** `team/<team>/<worker>/<task>` */
export function taskBranch(teamId: string, worker: string, task: string): string {
	return `team/${teamId}/${worker}/${task}`;
}

/** Real path when the directory exists, absolute path otherwise. */
export function canonicalPath(target: string): string {
	try {
		return fs.realpathSync(target);
	} catch {
		return path.resolve(target);
	}
}

/** Compare two paths after canonicalization (case-insensitive on Windows). */
export function samePath(left: string, right: string): boolean {
	const a = canonicalPath(left);
	const b = canonicalPath(right);
	return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** Whether `candidate` is `root` itself or lives below it. */
export function pathWithin(root: string, candidate: string): boolean {
	const rel = path.relative(canonicalPath(root), canonicalPath(candidate));
	if (rel === "") return true;
	if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
	return true;
}

/** Read the team root marker, or `null` when the path is not a team root. */
export async function readTeamMarker(teamRoot: string): Promise<TeamMarker | null> {
	const file = teamMarkerPath(teamRoot);
	const value = await readJsonIfPresent(file);
	if (value === undefined) return null;
	return parseTeamMarker(value, file);
}

/** Write the ownerless team marker. */
export async function writeTeamMarker(teamRoot: string, marker: TeamMarker): Promise<void> {
	await Bun.write(teamMarkerPath(teamRoot), `${JSON.stringify(marker, null, "\t")}\n`);
}

/** Write the external-repository breadcrumb (discovery hint only). */
export async function writeTeamMemberMarker(repoRoot: string, marker: TeamMemberMarker): Promise<void> {
	await Bun.write(teamMemberMarkerPath(repoRoot), `${JSON.stringify(marker, null, "\t")}\n`);
}

/**
 * Walk upward from `startDir` looking for `.zeta/team.json`. When the upward
 * walk finds no team marker, an external repository's `.zeta/team-member.json`
 * breadcrumb is honored instead.
 */
export async function resolveTeamLocation(startDir: string): Promise<TeamLocation | null> {
	let dir = path.resolve(startDir);
	let memberCandidate: { value: unknown; file: string } | undefined;

	while (true) {
		const teamValue = await readJsonIfPresent(teamMarkerPath(dir));
		if (teamValue !== undefined) {
			const marker = parseTeamMarker(teamValue, teamMarkerPath(dir));
			return { teamRoot: dir, teamId: marker.teamId, teamName: marker.name };
		}
		if (!memberCandidate) {
			const memberValue = await readJsonIfPresent(teamMemberMarkerPath(dir));
			if (memberValue !== undefined) memberCandidate = { value: memberValue, file: teamMemberMarkerPath(dir) };
		}
		const parent = path.dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}

	return resolveMemberCandidate(memberCandidate, readTeamMarker);
}

/**
 * Synchronous {@link resolveTeamLocation}, for callers that cannot await.
 * Throws on a malformed marker just as the async resolver does.
 */
export function resolveTeamLocationSync(startDir: string): TeamLocation | null {
	let dir = path.resolve(startDir);
	let memberCandidate: { value: unknown; file: string } | undefined;

	while (true) {
		const teamValue = readJsonSyncIfPresent(teamMarkerPath(dir));
		if (teamValue !== undefined) {
			const marker = parseTeamMarker(teamValue, teamMarkerPath(dir));
			return { teamRoot: dir, teamId: marker.teamId, teamName: marker.name };
		}
		if (!memberCandidate) {
			const memberValue = readJsonSyncIfPresent(teamMemberMarkerPath(dir));
			if (memberValue !== undefined) memberCandidate = { value: memberValue, file: teamMemberMarkerPath(dir) };
		}
		const parent = path.dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}

	return resolveMemberCandidateSync(memberCandidate);
}

async function resolveMemberCandidate(
	candidate: { value: unknown; file: string } | undefined,
	readMarker: (teamRoot: string) => Promise<TeamMarker | null>,
): Promise<TeamLocation | null> {
	if (!candidate) return null;
	const member = parseTeamMemberMarker(candidate.value, candidate.file);
	const teamRoot = canonicalPath(member.teamRoot);
	const marker = await readMarker(teamRoot);
	if (!marker) {
		throw new TeamError(`team-member marker ${candidate.file} points at ${teamRoot}, which has no .zeta/team.json`);
	}
	if (marker.teamId !== member.teamId) {
		throw new TeamError(
			`team-member marker ${candidate.file} names team "${member.teamId}", but ${teamRoot} is "${marker.teamId}"`,
		);
	}
	return { teamRoot, teamId: marker.teamId, teamName: marker.name };
}

function resolveMemberCandidateSync(candidate: { value: unknown; file: string } | undefined): TeamLocation | null {
	if (!candidate) return null;
	const member = parseTeamMemberMarker(candidate.value, candidate.file);
	const teamRoot = canonicalPath(member.teamRoot);
	const markerFile = teamMarkerPath(teamRoot);
	const value = readJsonSyncIfPresent(markerFile);
	if (value === undefined) {
		throw new TeamError(`team-member marker ${candidate.file} points at ${teamRoot}, which has no .zeta/team.json`);
	}
	const marker = parseTeamMarker(value, markerFile);
	if (marker.teamId !== member.teamId) {
		throw new TeamError(
			`team-member marker ${candidate.file} names team "${member.teamId}", but ${teamRoot} is "${marker.teamId}"`,
		);
	}
	return { teamRoot, teamId: marker.teamId, teamName: marker.name };
}
