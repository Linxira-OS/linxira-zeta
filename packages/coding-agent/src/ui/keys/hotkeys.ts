/**
 * The `/hotkeys` reference: the composer's fixed editing keys and every app
 * action with the keys the user's bindings give it, as markdown tables
 * (Navigation, Editing, Other). Unbound actions read `Disabled`.
 */
import type { Keybinding } from "../../config/keybindings/app-keybindings";
import { canonicalKeyId } from "../../config/keybindings/key-id";
import type { KeybindingsManager } from "../../config/keybindings/keybindings";
import { keyHintPlatform } from "@linxiraos/pi-tui/theme/keys";
import { M } from "../../i18n";
import { formatKeyHint, formatKeyHints } from "./hints";

/** One piece of a shortcut cell: key alternatives (ids like `ctrl+r`; none: unbound), a typed token (`#<number>`), or prose. */
export type HotkeyPart = { readonly keys: readonly string[] } | { readonly token: string } | { readonly text: string };

/** One shortcut: its cell parts and what it does (backticks mark code). */
export interface HotkeyRow {
	readonly keys: readonly HotkeyPart[];
	readonly action: string;
}

/** A titled group of shortcuts. */
export interface HotkeyGroup {
	readonly title: string;
	readonly rows: readonly HotkeyRow[];
}

function cell(part: HotkeyPart): string {
	if ("text" in part) return part.text;
	if ("token" in part) return `\`${part.token}\``;
	return `\`${part.keys.length > 0 ? formatKeyHints(part.keys) : M.hotkeyDisabled}\``;
}

/** The shortcut groups (Navigation, Editing, Other), built from the effective bindings. */
export function hotkeyGroups(keybindings: KeybindingsManager): HotkeyGroup[] {
	const isMac = keyHintPlatform() === "darwin";
	const act = (action: Keybinding): HotkeyPart => ({ keys: keybindings.keysFor(action) });
	const keys = (...ids: string[]): HotkeyPart => ({ keys: ids });
	// The composer tests the chord pressed: an exit key also bound to forward delete deletes while
	// the prompt holds a draft, any other exit key quits. Mixed bindings get one row per behavior.
	const deleteIds = new Set(keybindings.keysFor("tui.editor.deleteCharForward").map(canonicalKeyId));
	const exitKeys = keybindings.keysFor("app.exit");
	const deletingExitKeys = exitKeys.filter(key => deleteIds.has(canonicalKeyId(key)));
	const quittingExitKeys = exitKeys.filter(key => !deleteIds.has(canonicalKeyId(key)));
	const exitRows: HotkeyRow[] = [];
	if (deletingExitKeys.length > 0)
		exitRows.push({
			keys: [{ keys: deletingExitKeys }],
			action: M.hotkeyDeleteForwardOrExit,
		});
	if (quittingExitKeys.length > 0 || deletingExitKeys.length === 0)
		exitRows.push({ keys: [{ keys: quittingExitKeys }], action: M.hotkeyExit });
	const pushToTalk = keybindings.keysFor("app.stt.pushToTalk").length > 0;
	return [
		{
			title: M.hotkeyGroupNavigation,
			rows: [
				{
					keys: [keys("up", "down", "left", "right")],
					action: M.hotkeyMoveCursorFmt(formatKeyHint("up")),
				},
				{ keys: [keys("alt+left", "alt+right")], action: M.hotkeyMoveByWord },
				{
					keys: [isMac ? keys("ctrl+a", "home", "super+left") : keys("ctrl+a", "home")],
					action: M.hotkeyLineStart,
				},
				{ keys: [isMac ? keys("ctrl+e", "end", "super+right") : keys("ctrl+e", "end")], action: M.hotkeyLineEnd },
			],
		},
		{
			title: M.hotkeyGroupEditing,
			rows: [
				{ keys: [keys("enter")], action: M.hotkeySend },
				{ keys: [keys("shift+enter", "alt+enter")], action: M.hotkeyNewLine },
				{ keys: [keys("ctrl+w", "alt+backspace")], action: M.hotkeyDeleteWordBack },
				{ keys: [keys("ctrl+u")], action: M.hotkeyDeleteToStart },
				{ keys: [keys("ctrl+k")], action: M.hotkeyDeleteToEnd },
				{ keys: [act("app.clipboard.copyLine")], action: M.hotkeyCopyLine },
				{ keys: [act("app.clipboard.copyPrompt")], action: M.hotkeyCopyPrompt },
			],
		},
		{
			title: M.hotkeyGroupOther,
			rows: [
				{ keys: [keys("tab")], action: M.hotkeyTabComplete },
				{ keys: [act("app.interrupt")], action: M.hotkeyInterrupt },
				{ keys: [act("app.clear")], action: M.hotkeyClearOrExit },
				...exitRows,
				{ keys: [act("app.suspend")], action: M.hotkeySuspend },
				{ keys: [act("app.display.reset")], action: M.hotkeyResetDisplay },
				{
					keys: [act("app.transcript.pageUp"), { text: " / " }, act("app.transcript.pageDown")],
					action: M.hotkeyTranscriptPage,
				},
				{
					keys: [act("app.transcript.top"), { text: " / " }, act("app.transcript.bottom")],
					action: M.hotkeyTranscriptStartEnd,
				},
				{ keys: [act("app.transcript.search")], action: M.hotkeyTranscriptSearch },
				{ keys: [act("app.transcript.copySelection")], action: M.hotkeyTranscriptCopy },
				{ keys: [act("app.thinking.cycle")], action: M.hotkeyThinkingCycle },
				{ keys: [act("app.model.cycleForward")], action: M.hotkeyModelCycle },
				{ keys: [act("app.model.cycleBackward")], action: M.hotkeyModelCycleBack },
				{ keys: [act("app.model.selectTemporary")], action: M.hotkeyModelTemporary },
				{ keys: [act("app.model.select")], action: M.hotkeyModelRoles },
				{ keys: [act("app.plan.toggle")], action: M.hotkeyPlanToggle },
				{ keys: [act("app.history.search")], action: M.hotkeyHistorySearch },
				{ keys: [act("app.tools.expand")], action: M.hotkeyToolsExpand },
				{ keys: [act("app.tools.toggleVisibility")], action: M.hotkeyToolsActivity },
				{
					keys: [act("app.links.hint")],
					action: M.hotkeyLinksHint,
				},
				{ keys: [act("app.ask.hide")], action: M.hotkeyAskHide },
				{ keys: [act("app.ask.note")], action: M.hotkeyAskNote },
				{ keys: [act("app.approval.approve")], action: M.hotkeyApprovalApprove },
				{ keys: [act("app.thinking.toggle")], action: M.hotkeyThinkingToggle },
				{ keys: [act("app.editor.external")], action: M.hotkeyExternalEditor },
				{ keys: [act("app.local.open")], action: M.hotkeyLocalOpen },
				{ keys: [act("app.retry")], action: M.hotkeyRetry },
				{ keys: [act("app.clipboard.pasteImage")], action: M.hotkeyPasteImage },
				{
					keys: pushToTalk ? [{ text: "Hold " }, act("app.stt.pushToTalk")] : [act("app.stt.pushToTalk")],
					action: pushToTalk ? M.hotkeySpeechPushToTalk : M.hotkeySpeechDisabled,
				},
				{ keys: [act("app.live.toggle")], action: M.hotkeyLiveVoice },
				{
					keys: [
						act("app.agents.hub"),
						{ text: " / " },
						act("app.session.observe"),
						{ text: " / double-tap " },
						keys("left"),
						{ text: " (empty editor)" },
					],
					action: M.hotkeyAgentHub,
				},
				{ keys: [{ token: "#<number>" }], action: M.hotkeyIssueRef },
				{
					keys: [{ token: "#" }, { text: " / " }, { token: "#<text>" }],
					action: M.hotkeyPromptActions,
				},
				{ keys: [{ token: "/" }], action: M.hotkeySlashCommands },
				{ keys: [{ token: "!" }], action: M.hotkeyBash },
				{ keys: [{ token: "!!" }], action: M.hotkeyBashExcluded },
				{ keys: [{ token: "$" }], action: M.hotkeyPython },
				{ keys: [{ token: "$$" }], action: M.hotkeyPythonExcluded },
			],
		},
	];
}

/** The hotkey reference as markdown tables, platform- and binding-aware. */
export function buildHotkeysMarkdown(keybindings: KeybindingsManager): string {
	const lines: string[] = [];
	for (const [index, group] of hotkeyGroups(keybindings).entries()) {
		if (index > 0) lines.push("");
		lines.push(`**${group.title}**`, `| ${M.hotkeyColKey} | ${M.hotkeyColAction} |`, "|-----|--------|");
		for (const row of group.rows) lines.push(`| ${row.keys.map(cell).join("")} | ${row.action} |`);
	}
	return lines.join("\n");
}
