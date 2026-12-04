/**
 * TUI entry classification for a working directory inside (or outside) a Team.
 *
 * The resolver answers one question: what should `zetacode` open here?
 *
 * | cwd                                      | kind                    | open                                  |
 * | ---------------------------------------- | ----------------------- | ------------------------------------- |
 * | exactly `<team>` (`.zeta/team.json`)     | `team-root`             | Team Hub (a UI, never an Agent)       |
 * | exactly `<team>/pms/<pm>` (`.zeta/pm.json`) | `pm-root`            | Team Hub focused on that PM           |
 * | `<team>/repos/<repo>[/…]`                | `base-repo`             | coding TUI + warning, no engineer crumb |
 * | `<team>/worktrees/<repo>/<pm>/<eng>/<wt>[/…]` | `engineer-worktree` | coding TUI + breadcrumb               |
 * | any other directory below `<team>`       | `unmarked-team-subdir`  | coding TUI + warning, no guessing     |
 * | outside every Team                       | `outside`               | ordinary coding TUI                   |
 *
 * A malformed or unsupported marker never throws out of the TUI entry path: it
 * is reported as a warning so the ordinary coding session still opens. Vibe is
 * never enabled here.
 */

import { getProjectDir } from "@linxiraos/pi-utils/dirs";
import * as fs from "node:fs";
import * as path from "node:path";
import { TeamLaunchRefusalError } from "./errors";
import {
	canonicalPath,
	parseTeamMemberMarker,
	resolveTeamLocation,
	resolveTeamLocationSync,
	samePath,
	TEAM_MEMBER_MARKER_FILE,
	type TeamLocation,
} from "./paths";

export type TeamEntryKind =
	| "outside"
	| "team-root"
	| "pm-root"
	| "base-repo"
	| "engineer-worktree"
	| "unmarked-team-subdir";

/** A worktree is either an engineer's persistent home or one task checkout. */
export type TeamEntryWorktreeKind = "home" | "task";

export interface TeamEntry {
	kind: TeamEntryKind;
	/** Absolute, canonical working directory this entry describes. */
	cwd: string;
	teamRoot?: string;
	teamId?: string;
	teamName?: string;
	pmId?: string;
	pmName?: string;
	/** Base repository name when the cwd is inside `<team>/repos/<repo>`. */
	repoName?: string;
	engineerName?: string;
	worktreeKind?: TeamEntryWorktreeKind;
	/** `home` or the task directory name. */
	worktreeName?: string;
	/** Absolute root of the engineer/task worktree (the cwd may be a folder inside it). */
	worktreeRoot?: string;
	/**
	 * Display-only crumb parts, in the order `Team / PM / repo / engineer /
	 * worktree`. Never contains an absolute path.
	 */
	breadcrumb?: string[];
	/** Non-fatal explanation shown as a TUI warning; the coding session still opens. */
	warning?: string;
	/** A marker existed but could not be trusted (schema/parse/ownership). */
	invalidMarker?: boolean;
	/** Set when the team was reached through an external repository breadcrumb. */
	externalRepo?: boolean;
}

interface TeamMemberBreadcrumb {
	repoName: string;
}

function relativeSegments(root: string, target: string): string[] {
	const rel = path.relative(canonicalPath(root), canonicalPath(target));
	return rel.split(path.sep).filter(Boolean);
}

function isInside(root: string, target: string): boolean {
	const rel = path.relative(canonicalPath(root), canonicalPath(target));
	return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Find `.zeta/team-member.json` from `startDir` upward; it only links a team to a repo. */
async function findTeamMemberBreadcrumb(startDir: string): Promise<TeamMemberBreadcrumb | null> {
	let dir = path.resolve(startDir);
	while (true) {
		const file = path.join(dir, TEAM_MEMBER_MARKER_FILE);
		try {
			const value: unknown = await Bun.file(file).json();
			return { repoName: parseTeamMemberMarker(value, file).repoName };
		} catch {
			// Absent (or malformed) breadcrumb: keep walking. The team root marker
			// walk is authoritative, so a hint never blocks entry resolution.
		}
		const parent = path.dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

function baseFields(location: TeamLocation, cwd: string): TeamEntry {
	return {
		kind: "outside",
		cwd,
		teamRoot: location.teamRoot,
		teamId: location.teamId,
		teamName: location.teamName,
		pmId: location.pmId,
	};
}

/**
 * Classify `cwd` for the TUI entry matrix. Never opens a database and never
 * creates a session; the markers are the discovery input.
 */
export async function resolveTeamEntry(cwd: string = getProjectDir()): Promise<TeamEntry> {
	const canonicalCwd = canonicalPath(cwd);
	let location: TeamLocation | null;
	try {
		location = await resolveTeamLocation(canonicalCwd);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			kind: "outside",
			cwd: canonicalCwd,
			warning: `Team markers could not be read (${message}). Opening a normal coding session.`,
			invalidMarker: true,
		};
	}
	if (!location) return { kind: "outside", cwd: canonicalCwd };

	const entry = baseFields(location, canonicalCwd);
	const teamName = location.teamName;

	// A linked repository lives outside the team root; its breadcrumb is the only
	// discovery hint. It is still a base repository, never an Agent cwd.
	if (!isInside(location.teamRoot, canonicalCwd)) {
		let repoName: string;
		try {
			repoName = (await findTeamMemberBreadcrumb(canonicalCwd))?.repoName ?? path.basename(canonicalCwd);
		} catch {
			repoName = path.basename(canonicalCwd);
		}
		return {
			...entry,
			kind: "base-repo",
			repoName,
			externalRepo: true,
			breadcrumb: [teamName, "repos", repoName],
			warning: `This is the linked base repository "${repoName}" for team "${teamName}". A base repository is not an agent workspace; open an engineer home or task worktree instead.`,
		};
	}

	const segments = relativeSegments(location.teamRoot, canonicalCwd);

	if (segments.length === 0) {
		return { ...entry, kind: "team-root" };
	}

	// Exact PM workspace: the marker walk found `.zeta/pm.json` at this very dir.
	if (location.pmRoot && samePath(location.pmRoot, canonicalCwd)) {
		const name = await readPmDisplayName(location);
		return { ...entry, kind: "pm-root", pmName: name };
	}

	if (segments[0] === "repos" && segments.length >= 2) {
		const repoName = segments[1]!;
		return {
			...entry,
			kind: "base-repo",
			repoName,
			breadcrumb: [teamName, "repos", repoName],
			warning: `This is the canonical base repository "${repoName}" for team "${teamName}". A base repository stays on its default branch and is never an agent workspace; open an engineer home or task worktree instead.`,
		};
	}

	if (segments[0] === "worktrees" && segments.length >= 5) {
		const [, repoName, pmDir, engineerName, worktreeName] = segments;
		const pmName = (await readPmDisplayName(location)) ?? pmDir;
		const worktreeKind: TeamEntryWorktreeKind = worktreeName === "home" ? "home" : "task";
		return {
			...entry,
			kind: "engineer-worktree",
			repoName,
			pmId: location.pmId ?? pmDir,
			pmName,
			engineerName,
			worktreeKind,
			worktreeName,
			worktreeRoot: path.join(location.teamRoot, "worktrees", repoName!, pmDir!, engineerName!, worktreeName!),
			breadcrumb: [teamName, pmName ?? pmDir!, repoName!, engineerName!, worktreeName!],
		};
	}

	const detail =
		segments[0] === "pms" && segments.length >= 2
			? `PM workspace area "${segments.slice(0, 2).join("/")}"`
			: segments[0] === "worktrees"
				? "the team worktree area"
				: `a subdirectory of team "${teamName}"`;
	const pmName = await readPmDisplayName(location);
	if (pmName) entry.pmName = pmName;
	return {
		...entry,
		kind: "unmarked-team-subdir",
		breadcrumb: pmName ? [teamName, pmName] : [teamName],
		warning: `${detail} has no PM, repository, or engineer worktree marker; opening a normal coding session. Team Hub is available with /team hub.`,
	};
}

/** Read the PM marker's display name, tolerating a missing/malformed marker. */
async function readPmDisplayName(location: TeamLocation): Promise<string | undefined> {
	if (!location.pmRoot) return location.pmId;
	try {
		const file = path.join(location.pmRoot, ".zeta", "pm.json");
		const value: unknown = await Bun.file(file).json();
		const record = value as { name?: unknown };
		if (typeof record.name === "string" && record.name.length > 0) return record.name;
	} catch {
		// Fall through to the directory/id label.
	}
	if (location.pmId) return location.pmId;
	return fs.existsSync(location.pmRoot) ? path.basename(location.pmRoot) : undefined;
}

/** Whether this entry launches the Team Hub instead of a coding session. */
export function isTeamHubEntry(entry: TeamEntry): boolean {
	return entry.kind === "team-root" || entry.kind === "pm-root";
}

/** Launch intent inputs that decide whether a bare interactive launch may auto-open the Team Hub. */
export interface TeamHubLaunchPolicy {
	/** An interactive TUI launch; headless/print modes never open the Hub. */
	readonly interactive: boolean;
	/**
	 * The launch already chose a session: `--resume`, `--continue`, `--fork`,
	 * `--restore`, an imported session, a goal, a join link, or a prompt.
	 */
	readonly explicitSession: boolean;
	/** `--backend`/`--attach` (or a resolved backend transport) owns the session elsewhere. */
	readonly backend: boolean;
}

/**
 * Resolve whether a bare interactive launch should auto-open the Team Hub.
 * Returns the Team entry only for an exact Team root or PM workspace with no
 * explicit session choice; every other launch keeps its normal coding meaning.
 * Never opens a database, creates a session, or asks the model.
 */
export async function resolveTeamHubLaunch(
	policy: TeamHubLaunchPolicy & { readonly cwd?: string },
): Promise<TeamEntry | undefined> {
	if (!policy.interactive || policy.explicitSession || policy.backend) return undefined;
	const entry = await resolveTeamEntry(policy.cwd);
	return isTeamHubEntry(entry) ? entry : undefined;
}

/** Whether a write-capable agent may launch in `cwd`. */
export interface TeamWriteLaunchGuard {
	allowed: boolean;
	/** Why the launch is refused; present only when `allowed` is false. */
	reason?: string;
	kind?: TeamEntryKind;
	/** Engineer/task worktree root the guard resolves; absent elsewhere. */
	worktreeRoot?: string;
}

/**
 * Enforce the Team layout at launch: a canonical base repository
 * (`<team>/repos/<repo>`, or a linked repository outside the team root) is
 * never an agent workspace. Read-only work is still allowed by callers that
 * only consult the guard for writers; this function answers only the
 * write-launch question. Marker failures never block a launch — a broken
 * marker is a doctor problem, not a reason to refuse work.
 */
export function teamWriteLaunchGuard(cwd: string): TeamWriteLaunchGuard {
	let location: TeamLocation | null;
	try {
		location = resolveTeamLocationSync(cwd);
	} catch {
		return { allowed: true };
	}
	if (!location) return { allowed: true };
	const canonicalCwd = canonicalPath(cwd);
	const teamRoot = canonicalPath(location.teamRoot);
	const relative = path.relative(teamRoot, canonicalCwd);
	if (relative.startsWith("..") || path.isAbsolute(relative)) {
		// A linked repository discovered through `.zeta/team-member.json`: its
		// breadcrumb names the team, but the checkout is still the base repo.
		return {
			allowed: false,
			kind: "base-repo",
			reason:
				`This is a linked Team base repository, not an agent workspace. ` +
				`Open the engineer's home or task worktree under ${path.join(teamRoot, "worktrees")} instead; ` +
				"a base repository stays on its default branch.",
		};
	}
	const segments = relative.split(path.sep).filter(Boolean);
	if (segments[0] === "repos" && segments.length >= 2) {
		return {
			allowed: false,
			kind: "base-repo",
			reason:
				`Team base repository "${segments[1]}" is not an agent workspace; it stays on its default branch. ` +
				`Open the engineer's home or task worktree under ${path.join(teamRoot, "worktrees")} instead.`,
		};
	}
	if (segments[0] === "worktrees" && segments.length >= 5) {
		const [, repoName, pmDir, engineerName, worktreeName] = segments;
		return {
			allowed: true,
			kind: "engineer-worktree",
			worktreeRoot: canonicalPath(path.join(teamRoot, "worktrees", repoName!, pmDir!, engineerName!, worktreeName!)),
		};
	}
	return { allowed: true };
}

/**
 * Refuse a write-capable Team session launch at a canonical or linked base
 * repository. Startup calls this before creating a session so a base repo never
 * becomes an agent cwd; marker failures stay non-fatal (a doctor problem, not a
 * launch blocker), and non-Team directories pass through.
 */
export function assertTeamLaunchAllowed(cwd: string): TeamWriteLaunchGuard {
	const guard = teamWriteLaunchGuard(cwd);
	if (!guard.allowed) {
		throw new TeamLaunchRefusalError(guard.reason ?? "This Team checkout is not an agent workspace.", guard.kind);
	}
	return guard;
}

/**
 * The engineer/task worktree root that contains `cwd`, when `cwd` sits in the
 * locked `<team>/worktrees/<repo>/<pm>/<engineer>/<home|task>` layout.
 * Synchronous (session creation cannot await) and tolerant of broken markers:
 * a non-Team or malformed location has no worktree root.
 */
export function teamWorktreeRoot(cwd: string): string | undefined {
	return teamWriteLaunchGuard(cwd).worktreeRoot;
}
