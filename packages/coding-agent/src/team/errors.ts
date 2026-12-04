/** A user-facing team layout / registration failure. */
export class TeamError extends Error {
	override name = "TeamError";

	constructor(message: string) {
		super(message);
	}
}

/**
 * A Team launch refusal: the cwd is not an agent workspace, or a worktree
 * already has a live session. Startup prints these as a clean one-line error
 * instead of a fatal stack.
 */
export class TeamLaunchError extends TeamError {
	override name = "TeamLaunchError";
}

/**
 * A write-capable session was asked to start somewhere the Team layout forbids
 * (a canonical or linked base repository).
 */
export class TeamLaunchRefusalError extends TeamLaunchError {
	override name = "TeamLaunchRefusalError";
	readonly kind?: string;

	constructor(message: string, kind?: string) {
		super(message);
		this.kind = kind;
	}
}

/** Another live session already owns this Team engineer/task worktree. */
export class TeamWorktreeSessionConflictError extends TeamLaunchError {
	override name = "TeamWorktreeSessionConflictError";
	readonly worktreeRoot: string;
	readonly holder: { pid: number; host: string; startedAt: number; label?: string } | undefined;

	constructor(
		worktreeRoot: string,
		holder?: { pid: number; host: string; startedAt: number; label?: string },
		detail?: string,
	) {
		const named = holder
			? `a live session (pid ${holder.pid} on ${holder.host}` +
				`${holder.label ? `, ${holder.label}` : ""}, started ${new Date(holder.startedAt).toISOString()})`
			: "another live session";
		super(
			`Team worktree ${worktreeRoot} is already owned by ${named}. ` +
				`One worktree admits one session; exit that session or open a different engineer/task worktree.` +
				(detail ? ` ${detail}` : ""),
		);
		this.worktreeRoot = worktreeRoot;
		this.holder = holder;
	}
}

/** Narrow an unknown thrown value into a message for the CLI. */
export function formatTeamError(error: unknown): string {
	if (error instanceof TeamError) return error.message;
	if (error instanceof Error) return error.message;
	return String(error);
}
