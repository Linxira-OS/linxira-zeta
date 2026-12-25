/**
 * The OpenCode-style start screen shown for an empty/new session: centered
 * logo and composer card, shortcut hints, the clickable bottom-left working
 * directory, and a centered version/update line below the logo.
 *
 * The model owns the displayed workspace, transient status line and action
 * wiring; the component/terminal look owns the layout.
 */
import * as os from "node:os";
import * as path from "node:path";
import * as vcs from "@linxiraos/pi-natives/vcs";
import { type Accessor, signal, tuiText } from "@linxiraos/pi-tui";
import { getProjectDir } from "@linxiraos/pi-utils";
import type { ChatStyle } from "../../config/chat-style";
import type { Keybinding } from "../../config/keybindings/app-keybindings";
import { getKeybindings } from "../../config/keybindings/keybindings";
import type { StatusFacts } from "../../ui/status/facts";
import type { VersionUpdate } from "./prompt/welcome";

export const START_PATH_ACTION = "start.path";
export const START_VERSION_ACTION = "start.version";
export const START_MODEL_ACTION = "start.model";
export const START_EFFORT_ACTION = "start.effort";
export const START_GIT_ACTION = "start.git";

export type StartScreenTone = "muted" | "accent" | "success" | "warning" | "error";

export interface StartScreenStatus {
	readonly text: string;
	readonly tone?: StartScreenTone;
}

/** The start screen's compact update notice (`What's New`), from the startup changelog selection. */
export interface StartScreenChangelog {
	/** Released version the notes describe; the version line already shows it, so the card repeats it in the title. */
	readonly version?: string;
	/** Preformatted summary lines (`formatStartupChangelogSummary`), newest first. */
	readonly lines: readonly string[];
}

export interface StartScreenHint {
	/** Raw key id (formatted through the active symbol preset when drawn). */
	readonly keys: string;
	readonly label: string;
}

export interface StartScreenMeta {
	readonly model?: string;
	readonly effort?: string;
	/** Present only while a real non-default mode is active (no leftover "Code"). */
	readonly mode?: string;
}

export interface StartScreenGit {
	readonly branch?: string;
	readonly counts?: string;
	/** Single-line label, e.g. `main *3 ?2`. */
	readonly label: string;
}

export type StartScreenLook = {
	readonly version: string;
	readonly update: VersionUpdate | null;
	/** How the first screen lays out (`display.chatStyle`). */
	readonly chatStyle: ChatStyle;
	/** Terminal-clock ms the logo intro started; null at rest. */
	readonly introStart: number | null;
	readonly cwd: string;
	readonly repoName: string;
	readonly home: string;
	/** The path is a host path this process does not run on (remote attach). */
	readonly remotePath?: boolean;
	/** Terminal rows available for the full first-screen layout. */
	readonly rows: number;
	readonly hints: readonly StartScreenHint[];
	readonly status: StartScreenStatus | null;
	/** The launch's compact update notice, when one is shown. */
	readonly changelog?: StartScreenChangelog;
	/** Context-window occupancy drawn above the composer (`◫ ▰▱… 2%`, right-aligned window). */
	readonly context?: {
		readonly label: string;
		readonly window?: string;
	};
	/** Whether the terminal look should wrap the composer in its own card. */
	readonly framed: boolean;
	readonly model?: string;
	readonly effort?: string;
	readonly mode?: string;
	readonly git?: StartScreenGit;
};

function repoNameFor(directory: string): string {
	try {
		const root = vcs.repo(directory)?.root();
		if (root) return path.basename(root) || root;
	} catch {
		// Not a repository (or git metadata unreadable): fall back to the directory name.
	}
	return path.basename(directory) || directory;
}

/** The start screen's mutable state and action hooks, published by AppFrame. */
export class StartScreenModel {
	readonly cwd = signal(getProjectDir());
	readonly home = signal(os.homedir());
	readonly repoName = signal(repoNameFor(getProjectDir()));
	readonly status = signal<StartScreenStatus | null>(null);
	/** The launch's compact update notice; absent while nothing new is shown. */
	readonly changelog = signal<StartScreenChangelog | null>(null);
	/** Whether the first screen currently owns the dock (reactive). */
	readonly active: Accessor<boolean>;
	/** Clicking the working directory at the bottom-left. */
	onOpenWorkdir: (() => void) | undefined;
	/** Clicking the version/update line below the logo. */
	onActivateVersion: (() => void) | undefined;

	constructor(active: Accessor<boolean>) {
		this.active = active;
	}

	setCwd(directory: string): void {
		const resolved = path.resolve(directory);
		if (resolved === this.cwd.peek()) return;
		this.cwd.set(resolved);
		this.repoName.set(repoNameFor(resolved));
	}

	setStatus(status: StartScreenStatus | null): void {
		this.status.set(status);
	}

	/** Show or clear the launch's update notice card. */
	setChangelog(changelog: StartScreenChangelog | null): void {
		this.changelog.set(changelog);
	}

	clearStatus(): void {
		if (this.status.peek() !== null) this.status.set(null);
	}
}

/** The model/mode row shown under the start screen composer. */
export function startScreenMeta(facts: StatusFacts | undefined): StartScreenMeta {
	const model = facts?.model?.name ?? facts?.model?.id;
	const effort = facts?.model?.thinking
		? facts.autoThinking
			? (facts.autoResolvedLevel ?? "auto")
			: (facts.thinkingLevel ?? "off")
		: undefined;
	let mode: string | undefined;
	if (facts?.plan?.enabled || facts?.plan?.paused) mode = facts.plan.paused ? "Plan (paused)" : "Plan";
	else if (facts?.prewalk) mode = "Prewalk";
	else if (facts?.goal?.enabled || facts?.goal?.paused) mode = "Goal";
	else if (facts?.team) mode = "Team";
	else if (facts?.vibe) mode = "Vibe";
	else if (facts?.loop) mode = "Loop";
	return {
		...(model ? { model } : {}),
		...(effort ? { effort } : {}),
		...(mode ? { mode } : {}),
	};
}

/** Branch and working-tree counts for the start screen footer's Git chip. */
export function startScreenGit(facts: StatusFacts | undefined): StartScreenGit | undefined {
	const git = facts?.git;
	if (!git) return undefined;
	const counts: string[] = [];
	if (git.status) {
		if (git.status.unstaged > 0) counts.push(`*${git.status.unstaged}`);
		if (git.status.staged > 0) counts.push(`+${git.status.staged}`);
		if (git.status.untracked > 0) counts.push(`?${git.status.untracked}`);
	}
	const branch = git.branch ?? undefined;
	if (!branch && counts.length === 0) return undefined;
	const countText = counts.join(" ");
	return {
		...(branch ? { branch } : {}),
		...(countText ? { counts: countText } : {}),
		label: [branch, countText].filter(Boolean).join(" "),
	};
}

/** Common Zeta shortcuts shown beneath the start screen composer. */
export function startScreenHints(keybindings = getKeybindings()): StartScreenHint[] {
	const key = (action: Keybinding, fallback: string): string => keybindings.keysFor(action)[0] ?? fallback;
	return [
		{ keys: key("tui.input.submit", "enter"), label: tuiText("startHintSend", "send") },
		{ keys: "/", label: tuiText("startHintCommands", "commands") },
		{ keys: "@", label: tuiText("startHintFiles", "files") },
		{ keys: key("app.thinking.cycle", "shift+tab"), label: tuiText("startHintEffort", "effort") },
		{ keys: key("app.tools.expand", "ctrl+o"), label: tuiText("startHintTools", "tools") },
	];
}
