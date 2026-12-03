/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The git app's keyboard-shortcuts sheet (`?`): one `section` per group with
 * a two-column hotkeys `table` (key cells carry the `key` span token so a Tern
 * terminal draws keycaps), then a `Close esc` action. The terminal draws it
 * as a titled list of `keys  description` rows (`zeta.app.git.help` look).
 */
import type { Accessor, JSXNode, KeyEvent } from "@linxiraos/pi-tui";
import type { TspSpan } from "@linxiraos/pi-wire";
import { M } from "../../../i18n";
import "../../styles/apps/git/help";
import "../../styles/overlays/bare-sheet";
import { ActionButton } from "../../overlays/panels/common";
import { formatKeyHint } from "../../keys/hints";
import type { SheetAttributes } from "../../overlays/sheet";

/** One shortcut: its keys (`alt+down`) and what it does. */
export interface GitShortcut {
	readonly keys: readonly string[];
	readonly label: string;
}

/** A titled group of shortcuts. */
export interface GitShortcutGroup {
	readonly title: string;
	readonly rows: readonly GitShortcut[];
}

/** Every shortcut of the git app, grouped as the sheet lists them. */
export function gitShortcuts(): readonly GitShortcutGroup[] {
	return [
		{
			title: M.gitHelpGroupMove,
			rows: [
				{ keys: ["up", "down"], label: M.gitHelpMoveSelection },
				{ keys: ["left", "right"], label: M.gitHelpFold },
				{ keys: ["enter"], label: M.gitHelpOpenFile },
				{ keys: ["tab"], label: M.gitHelpSwitchPane },
				{ keys: ["]", "["], label: M.gitHelpNextFile },
				{ keys: ["alt+down", "alt+up"], label: M.gitHelpNextChange },
				{ keys: ["g", "shift+g"], label: M.gitHelpFirstLast },
			],
		},
		{
			title: M.gitHelpGroupStage,
			rows: [
				{ keys: ["space"], label: M.gitHelpStageRow },
				{ keys: ["s", "u"], label: M.gitHelpStageHunk },
				{ keys: ["shift+up", "shift+down"], label: M.gitHelpSelectLines },
				{ keys: ["x"], label: M.gitHelpDiscardHunk },
				{ keys: ["delete"], label: M.gitHelpDiscardFile },
			],
		},
		{
			title: M.gitHelpGroupView,
			rows: [
				{ keys: ["v"], label: M.gitHelpCycleView },
				{ keys: ["1", "2", "3", "4"], label: M.gitHelpViewModes },
				{ keys: ["w"], label: M.gitHelpWrap },
				{ keys: ["b"], label: M.gitHelpWhitespace },
				{ keys: ["t"], label: M.gitHelpPaths },
				{ keys: ["r"], label: M.gitHelpRefresh },
			],
		},
		{
			title: M.gitHelpGroupCommit,
			rows: [
				{ keys: ["c"], label: M.gitHelpCommitMessage },
				{ keys: ["escape"], label: M.gitHelpLeaveField },
				{ keys: ["q"], label: M.gitHelpQuit },
			],
		},
	];
}

/** Keys that close the sheet. */
const CLOSE_KEYS: Readonly<Record<string, true>> = { "?": true, "shift+/": true, escape: true, q: true };

/** Whether `key` closes the help sheet (`?`, escape, `q`). */
export function closesGitHelp(key: KeyEvent): boolean {
	return key.kind !== "release" && (CLOSE_KEYS[key.id] === true || key.text === "?");
}

/**
 * The sheet's `overlay` attributes: Tern's large titled sheet, or in terminal
 * rows the bare help text over four fifths of the `columns`.
 */
export function gitHelpSheet(native: boolean, columns: Accessor<number>): SheetAttributes {
	return native
		? { anchor: "center", size: "lg", modal: true, role: "zeta.overlay.hotkeys", head: M.hotkeysSheetTitle }
		: {
				anchor: "center",
				modal: true,
				role: "zeta.sheet.bare",
				term: () => ({ width: Math.floor(columns() * 0.8) }),
			};
}

/** Props of {@link GitHelp}. */
export interface GitHelpProps {
	onClose(): void;
}

/** The shortcut's keycaps for the native help table. */
const keySpans = (keys: readonly string[]): TspSpan[] => keys.map(key => ({ s: "key", t: formatKeyHint(key) }));

/** The shortcuts sheet (see the module docs). */
export function GitHelp(props: GitHelpProps): JSXNode {
	const groups = gitShortcuts();
	return (
		<col
			role="zeta.app.git.help"
			gap="lg"
			term={{ groups }}
			onAction={act => {
				if (act === "close") props.onClose();
			}}
			onKey={key => {
				if (!closesGitHelp(key)) return false;
				props.onClose();
				return true;
			}}
		>
			{groups.map(group => (
				<section key={group.title} head={group.title} role="zeta.hotkeys.group">
					<table
						role="zeta.hotkeys.table"
						cols={[
							{ id: "keys", head: M.gitHelpColKeys },
							{ id: "does", head: M.hotkeyColAction, grow: 1 },
						]}
						rows={group.rows.map((row, index) => ({
							id: String(index),
							cells: { keys: keySpans(row.keys), does: row.label },
						}))}
					/>
				</section>
			))}
			<row key="actions" role="zeta.actions" align="center" gap="sm">
				<spacer grow={1} />
				<ActionButton id="close" label={M.hotkeyClose} title={`${M.hotkeyClose}  esc`} keys={["escape"]} />
			</row>
		</col>
	);
}
