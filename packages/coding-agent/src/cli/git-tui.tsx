/** @jsxImportSource @linxiraos/pi-tui */
import * as vcs from "@linxiraos/pi-natives/vcs";
import { createRoot, effect, runWithOwner } from "@linxiraos/pi-tui";
import { generateGitCommit } from "../commit/conventional/service";
import type { ModelUsageLedger } from "../session/model-usage-journal";
import {
	chooseGitTarget,
	formatGitTargetRow,
	type GitTarget,
	type GitTargetRow,
	loadGitTargetRows,
	resolveGitTargets,
} from "../team/git-catalog";
import { type FullscreenShell, presentFullscreen, withStandaloneShell } from "../ui/apps/fullscreen";
import { GitApp, GitAppModel, GitHelp, gitHelpSheet } from "../ui/apps/git";
import {
	type StandaloneItem,
	StandaloneSelect,
	StandaloneSelectModel,
	selectStandaloneItem,
} from "../ui/apps/standalone-picker";
import type { OverlayHandle } from "../ui/shell/overlays";
import { findNode } from "../ui/styles/panels/common";
import { aiStage } from "./git-tui/ai-stage";
import { AvatarLoader } from "./git-tui/avatar";
import type { GitTuiHost } from "./git-tui/model/git-tui";
import { GitModel, READ_ONLY_BASE_REPOSITORY_MESSAGE } from "./git-tui/state";

/** Repository selection for the git command and overlay. */
export interface GitTuiOptions {
	cwd?: string;
	/** Pin the view to one commit (any rev-parse-able revision). */
	revision?: string;
	/** Session the overlay opened on; generated commit messages are journaled there. */
	usageLedger?: Partial<ModelUsageLedger>;
	/** Team database used by the multi-repository resolver (tests and embedded hosts). */
	teamDbPath?: string;
}

async function createHost(options: GitTuiOptions, target: Pick<GitTarget, "path" | "readOnly">): Promise<GitTuiHost> {
	const cwd = target.path;
	const repo = vcs.git(cwd);
	const root = repo?.info().repoRoot ?? null;
	if (!root) throw new Error(`Not a git repository: ${cwd}`);
	let pinnedSha: string | undefined;
	if (options.revision) {
		pinnedSha = (await repo?.resolveRef(options.revision)) ?? undefined;
		if (!pinnedSha) throw new Error(`Cannot resolve revision: ${options.revision}`);
	}
	const denyReadOnly = async (): Promise<never> => {
		throw new Error(READ_ONLY_BASE_REPOSITORY_MESSAGE);
	};
	return {
		model: new GitModel(root, { pinnedSha, readOnly: target.readOnly }),
		createAvatarSource: onReady => new AvatarLoader(onReady),
		aiStage: target.readOnly ? denyReadOnly : aiStage,
		generateCommitMessage: target.readOnly
			? denyReadOnly
			: request => generateGitCommit({ ...request, usageLedger: options.usageLedger }),
	};
}

function pickerItems(rows: readonly GitTargetRow[]): StandaloneItem[] {
	return rows.map(row => {
		const text = formatGitTargetRow(row);
		return { value: row.path, label: text.label, description: text.description };
	});
}

/** Repository picker inside the caller's shell (interactive `/git`). */
function presentGitTargetPicker(shell: FullscreenShell, rows: readonly GitTargetRow[]): Promise<GitTargetRow | null> {
	const { promise, resolve } = Promise.withResolvers<GitTargetRow | null>();
	const byPath = new Map(rows.map(row => [row.path, row]));
	const model = new StandaloneSelectModel(pickerItems(rows), {
		noun: "repositories",
		maxVisible: Math.max(3, Math.min(rows.length, 12)),
		onPick: value => resolve(byPath.get(value) ?? null),
		onCancel: () => resolve(null),
	});
	return presentFullscreen(shell, () => ({
		view: () => <StandaloneSelect title="Select a Git repository" model={model} />,
		focus: root => findNode(root, node => node.kind === "picker") ?? root,
		done: promise,
		page: { role: "zeta.git.picker" },
		onClose: () => resolve(null),
	}));
}

/** Repository picker before the standalone shell starts (`zetacode git`). */
async function pickGitTargetStandalone(rows: readonly GitTargetRow[]): Promise<GitTargetRow | null> {
	const byPath = new Map(rows.map(row => [row.path, row]));
	const value = await selectStandaloneItem("Select a Git repository", pickerItems(rows), {
		noun: "repositories",
		maxVisible: Math.max(3, Math.min(rows.length, 12)),
	});
	return value === null ? null : (byPath.get(value) ?? null);
}

/**
 * Resolve cwd to exactly one checkout before the Git TUI opens. A lone
 * candidate opens directly; several are summarized and shown in the picker.
 */
async function resolveGitTarget(
	options: GitTuiOptions,
	pick: (rows: readonly GitTargetRow[]) => Promise<GitTargetRow | null>,
): Promise<GitTarget | null> {
	const discovery = await resolveGitTargets({ cwd: options.cwd, teamDbPath: options.teamDbPath });
	if (discovery.targets.length === 0) {
		const where = discovery.team ? `Team "${discovery.team.teamName}" at ${discovery.team.teamRoot}` : discovery.cwd;
		throw new Error(`No git repository found in ${where}`);
	}
	if (discovery.targets.length === 1) return discovery.targets[0] ?? null;
	const rows = await loadGitTargetRows(discovery.targets);
	return chooseGitTarget(rows, pick);
}

/** The git app on `shell` until the user closes it, with the `?` sheet over it while open. */
export function presentGitApp(shell: FullscreenShell, host: GitTuiHost): Promise<void> {
	return presentFullscreen(shell, screen => {
		const app = new GitAppModel(host, { columns: screen.columns });
		let help: OverlayHandle | undefined;
		const openHelp = (): OverlayHandle =>
			shell.overlays.show(
				() => (
					<overlay key="git-help" {...gitHelpSheet(shell.native(), screen.columns)}>
						<GitHelp onClose={() => app.toggleHelp()} />
					</overlay>
				),
				{
					focus: root => root.children()[0] ?? root,
					mouse: "off",
					onClose: () => {
						help = undefined;
						if (app.helpOpen.peek()) app.toggleHelp();
					},
				},
			);
		// The sheet's root must outlive this effect's reruns: mount it unowned.
		const stopHelp = createRoot(dispose => {
			effect(() => {
				const open = app.helpOpen();
				runWithOwner(null, () => {
					if (open) help ??= openHelp();
					else help?.close();
				});
			});
			return dispose;
		});
		return {
			view: () => <GitApp app={app} media={() => shell.native()} />,
			focus: root => findNode(root, node => node.key() === "main") ?? root,
			done: app.run(),
			page: { role: "zeta.git" },
			onClose: () => {
				app.runAction("close");
			},
			mouse: "drag",
			dispose: () => {
				stopHelp();
				help?.close();
				app.dispose();
			},
		};
	});
}

/** Open repository review on an interactive session's shell; resolves when the user closes it. */
export async function showGitOverlay(shell: FullscreenShell, options: GitTuiOptions = {}): Promise<void> {
	const target = await resolveGitTarget(options, rows => presentGitTargetPicker(shell, rows));
	if (!target) return;
	await presentGitApp(shell, await createHost(options, target));
}

/** Run standalone repository review (`zetacode git`) until the user quits. */
export async function runGitTui(options: GitTuiOptions = {}): Promise<void> {
	const target = await resolveGitTarget(options, pickGitTargetStandalone);
	if (!target) return;
	const host = await createHost(options, target);
	await withStandaloneShell({ title: "zetacode git" }, shell => presentGitApp(shell, host));
}
