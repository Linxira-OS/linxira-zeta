/** @jsxImportSource @linxiraos/pi-tui */
/**
 * `/cd` directory picker: a folder-only browser for the session workspace.
 *
 * The view model owns the listing, the visible rows, the filter and the
 * refresh state. This overlay owns the keyboard and pointer routing:
 *
 * - ↑/↓ and j/k move outside filtering; typing (or `/`) starts a filter.
 * - Enter opens the highlighted folder, or switches to the "use this folder"
 *   and pin rows; a click on a row does the same.
 * - Backspace goes to the parent, Esc clears a filter and then cancels.
 * - Ctrl+P pins/unpins the highlighted folder, Ctrl+R resumes that folder's
 *   conversations, r refreshes, and the action bar mirrors the same actions.
 */
import { type JSXNode, type KeyEvent, type PasteEvent, signal, type TextEdit, tuiText } from "@linxiraos/pi-tui";
import { matchesSelectCancel, selectKeyId } from "../../../config/keybindings/matchers";
import type { DirectoryPickerSource } from "../../../modes/view-model/overlays/directory-picker";
import { DirectoryPickerModel } from "../../../modes/view-model/overlays/directory-picker";
import { cancelKbd, confirmKbd, formatKeyHint, kbdOf } from "../../keys/hints";
import { ActionButton, applyEdit, type LineValue } from "../panels/common";

/** How many rows the list keeps before its `… N more` row. */
const MAX_VISIBLE_ROWS = 12;

export interface DirectoryPickerOverlayProps {
	/** Filesystem access for the current level and the pins. */
	readonly source: DirectoryPickerSource;
	/** Directory that is currently the session workspace. */
	readonly initialPath: string;
	/** Home directory, abbreviated to `~` in the breadcrumb. */
	readonly home?: string;
	/** The user chose a folder to switch the session to. */
	onSelect(directory: string): void;
	/** The user asked to resume a session in that folder instead. */
	onResume(directory: string): void;
	onCancel(): void;
}

/** A key that produces text without control/alt/super modifiers (Shift is layout). */
function isTypedText(key: KeyEvent): string | undefined {
	if (key.kind === "release" || key.text === undefined || key.text.length === 0) return undefined;
	const parts = key.id.split("+");
	if (parts.length > 1 && parts.slice(0, -1).some(part => part !== "shift")) return undefined;
	return key.text;
}

/** The `/cd` folder picker (see the module docs). */
export function DirectoryPickerOverlay(props: DirectoryPickerOverlayProps): JSXNode {
	const revision = signal(0);
	const bump = (): void => revision.set(revision.peek() + 1);
	const model = new DirectoryPickerModel({
		source: props.source,
		initialPath: props.initialPath,
		home: props.home,
		onSelect: props.onSelect,
		onResume: props.onResume,
		onCancel: props.onCancel,
		onChange: bump,
	});
	/** The model after subscribing the current paint to its change signal. */
	const state = (): DirectoryPickerModel => {
		revision();
		return model;
	};
	const pathText = signal("");
	const pathCursor = signal(0);
	const pathFocused = signal(false);
	const setPathLine = (line: LineValue): void => {
		pathText.set(line.text);
		pathCursor.set(line.cursor);
	};
	const applyPathEdit = (edit: TextEdit): void => {
		const next = applyEdit({ text: pathText(), cursor: pathCursor() }, edit);
		if (next) setPathLine(next);
	};
	const handlePathKey = (key: KeyEvent): boolean => {
		const line = { text: pathText(), cursor: pathCursor() };
		const replace = (from: number, to: number, text: string, cursor: number): void =>
			applyPathEdit({ from, to, text, cursor, len: line.text.length });
		if (matchesSelectCancel(key)) {
			pathFocused.set(false);
			return true;
		}
		if (selectKeyId(key) === "enter") {
			if (line.text.trim()) {
				model.submitPath(line.text);
				if (!model.closed) pathFocused.set(true);
			} else pathFocused.set(false);
			return true;
		}
		if (key.id === "tab") {
			pathFocused.set(false);
			return true;
		}
		if (key.id === "left") {
			const before = Array.from(line.text.slice(0, line.cursor));
			const g = before.at(-1);
			replace(0, 0, "", line.cursor - (g?.length ?? 0));
			return true;
		}
		if (key.id === "right") {
			const after = Array.from(line.text.slice(line.cursor))[0];
			replace(0, 0, "", line.cursor + (after?.length ?? 0));
			return true;
		}
		if (key.id === "home" || key.id === "ctrl+a") {
			replace(0, 0, "", 0);
			return true;
		}
		if (key.id === "end" || key.id === "ctrl+e") {
			replace(0, 0, "", line.text.length);
			return true;
		}
		if (key.id === "backspace" || key.id === "ctrl+h") {
			const before = Array.from(line.text.slice(0, line.cursor));
			const g = before.pop();
			if (g !== undefined) replace(line.cursor - g.length, line.cursor, "", line.cursor - g.length);
			return true;
		}
		if (key.id === "delete" || key.id === "ctrl+d") {
			const after = Array.from(line.text.slice(line.cursor))[0];
			if (after !== undefined) replace(line.cursor, line.cursor + after.length, "", line.cursor);
			return true;
		}
		if (key.id === "ctrl+u") {
			replace(0, line.cursor, "", 0);
			return true;
		}
		if (key.id === "ctrl+k") {
			replace(line.cursor, line.text.length, "", line.cursor);
			return true;
		}
		const typed = isTypedText(key);
		if (typed !== undefined) {
			replace(line.cursor, line.cursor, typed, line.cursor + typed.length);
			return true;
		}
		return false;
	};
	const activate = (index: number): void => {
		if (!Number.isInteger(index) || index < 0) return;
		pathFocused.set(false);
		model.activate(index);
	};
	const resumeHighlighted = (): void => {
		const directory = model.selectedRow?.entry.path;
		if (directory) model.resume(directory);
	};
	const hint = (): string =>
		pathFocused()
			? tuiText("cdPickerPathEditingHint", "Editing path · Enter move · Esc back to list")
			: state().filtering
				? tuiText("cdPickerFilterHint", "type to filter · Enter open · Esc clear filter")
				: tuiText(
						"cdPickerNavHint",
						"j/k move · type or / to filter · Tab/click path to type a target · Enter open · ⌫ up · r refresh · Ctrl+P pin · Ctrl+R resume",
					);
	const onKey = (key: KeyEvent): boolean => {
		if (key.kind === "release") return false;
		if (pathFocused()) return handlePathKey(key);
		if (key.id === "tab") {
			pathFocused.set(true);
			return true;
		}
		if (matchesSelectCancel(key)) {
			// Esc first removes a typed filter, then closes the picker on the next press.
			if (model.filtering && model.filter.length > 0) model.cancelFiltering();
			else model.cancel();
			return true;
		}
		if (key.id === "ctrl+p") {
			void model.togglePin();
			return true;
		}
		if (key.id === "ctrl+r") {
			resumeHighlighted();
			return true;
		}
		if (model.filtering) {
			if (key.id === "backspace") {
				const characters = [...model.filter];
				if (characters.length === 0) {
					model.cancelFiltering();
					model.goUp();
				} else {
					model.setFilter(characters.slice(0, -1).join(""));
				}
				return true;
			}
			switch (selectKeyId(key)) {
				case "up":
					model.move(-1);
					return true;
				case "down":
					model.move(1);
					return true;
				case "enter":
					model.activate();
					return true;
			}
			const typed = isTypedText(key);
			if (typed !== undefined) {
				model.setFilter(model.filter + typed);
				return true;
			}
			return false;
		}
		switch (selectKeyId(key)) {
			case "up":
				model.move(-1);
				return true;
			case "down":
				model.move(1);
				return true;
			case "enter":
				model.activate();
				return true;
		}
		if (key.id === "backspace") {
			model.goUp();
			return true;
		}
		if (key.id === "j") {
			model.move(1);
			return true;
		}
		if (key.id === "k") {
			model.move(-1);
			return true;
		}
		if (key.id === "r") {
			void model.refresh(false);
			return true;
		}
		if (key.id === "/") {
			model.startFiltering("");
			return true;
		}
		const typed = isTypedText(key);
		if (typed !== undefined) {
			model.startFiltering(typed);
			return true;
		}
		return false;
	};
	const onPaste = (paste: PasteEvent): boolean => {
		const text = paste.text.replace(/[\r\n]+/g, " ").trim();
		if (!text) return true;
		if (pathFocused()) {
			const line = { text: pathText(), cursor: pathCursor() };
			applyPathEdit({
				from: line.cursor,
				to: line.cursor,
				text,
				cursor: line.cursor + text.length,
				len: line.text.length,
			});
			return true;
		}
		if (!model.filtering) model.startFiltering("");
		model.setFilter(model.filter + text);
		return true;
	};
	const onAction = (act: string): void => {
		switch (act) {
			case "focus-path":
				pathFocused.set(true);
				return;
			case "open":
				model.activate();
				return;
			case "pin":
				void model.togglePin();
				return;
			case "resume":
				resumeHighlighted();
				return;
			case "refresh":
				void model.refresh(false);
				return;
			case "cancel":
				model.cancel();
				return;
		}
	};
	return (
		<overlay
			role="zeta.overlay.cd"
			head={tuiText("cdPickerTitle", "Change directory")}
			anchor="center"
			size="md"
			closeAction="cancel"
			onKey={onKey}
			onPaste={onPaste}
			onAction={onAction}
		>
			{() => <text key="breadcrumb" spans={[{ t: state().title, s: "accent" }]} wrap="none" />}
			<row
				key="path-row"
				role="zeta.cd.path-row"
				align="center"
				gap="xs"
				actions={{ click: "focus-path" }}
				title={tuiText("cdPickerPathHint", "Click the path field or press Tab to type a target path")}
			>
				<text
					key="path-label"
					spans={() => [
						{
							t: `${pathFocused() ? "▸ " : "  "}${tuiText("cdPickerPathLabel", "Path")}: `,
							s: pathFocused() ? "accent" : "dim",
						},
					]}
					wrap="none"
				/>
				<input
					key="path-input"
					role="zeta.cd.path-input"
					grow={1}
					text={() => pathText()}
					cursor={() => pathCursor()}
					placeholder={tuiText(
						"cdPickerPathPlaceholder",
						"Type a target path and press Enter (e.g. ~/project or C:\\path)",
					)}
					sendable={false}
					onEdit={edit => applyPathEdit(edit)}
				/>
			</row>
			{() => {
				const message = state().statusText;
				return message ? <text key="status" spans={[{ t: message, s: "dim" }]} wrap="word" /> : null;
			}}
			<list
				key="rows"
				selected={() => String(state().selectedIndex)}
				max={{ lines: MAX_VISIBLE_ROWS }}
				empty={tuiText("cdPickerNoMatches", "No matching folders")}
				onSelect={id => activate(Number(id))}
				onActivate={id => activate(Number(id))}
			>
				{() =>
					state().visibleRows.map((row, index) => (
						<item
							key={String(index)}
							label={row.label}
							detail={row.description}
							icon={row.entry.icon}
							value={row.state}
							disabled={row.disabled}
						/>
					))
				}
			</list>
			{() =>
				state().filtering ? (
					<text
						key="filter"
						spans={[
							{ t: `${tuiText("cdPickerFilterLabel", "Filter")}: `, s: "dim" },
							{ t: state().filter, s: "accent" },
						]}
						wrap="none"
					/>
				) : null
			}
			{() => <text key="hint" spans={[{ t: hint(), s: "dim" }]} wrap="word" />}
			<row key="actions" role="zeta.actions" align="center" gap="sm">
				<ActionButton
					id="open"
					label={tuiText("cdPickerOpenAction", "Open")}
					title={`${tuiText("cdPickerOpenAction", "Open")}  ${formatKeyHint("enter")}`}
					keys={confirmKbd()}
					tone="accent"
				/>
				<ActionButton
					id="pin"
					label={tuiText("cdPickerPinAction", "Pin")}
					title={`${tuiText("cdPickerPinAction", "Pin")}  ${formatKeyHint("ctrl+p")}`}
					keys={kbdOf("ctrl+p")}
				/>
				<ActionButton
					id="resume"
					label={tuiText("cdPickerResumeAction", "Resume")}
					title={`${tuiText("cdPickerResumeAction", "Resume")}  ${formatKeyHint("ctrl+r")}`}
					keys={kbdOf("ctrl+r")}
				/>
				<ActionButton
					id="refresh"
					label={tuiText("cdPickerRefreshAction", "Refresh")}
					title={`${tuiText("cdPickerRefreshAction", "Refresh")}  ${formatKeyHint("r")}`}
					keys={kbdOf("r")}
				/>
				<spacer grow={1} />
				<ActionButton
					id="cancel"
					label={tuiText("cdPickerCancelAction", "Cancel")}
					title={`${tuiText("cdPickerCancelAction", "Cancel")}  ${formatKeyHint("escape")}`}
					keys={cancelKbd()}
				/>
			</row>
		</overlay>
	);
}
