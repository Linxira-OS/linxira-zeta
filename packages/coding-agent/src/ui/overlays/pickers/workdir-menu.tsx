/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The start screen's working-directory menu: a centered overlay showing the
 * current path, path actions (copy, reveal, switch) and recent/quick
 * workspaces. Up/down (or j/k) move, Enter activates, Escape closes; a row
 * click activates it too.
 */
import { type JSXNode, type KeyEvent, type PasteEvent, signal, type TextEdit, tuiText } from "@linxiraos/pi-tui";
import { matchesSelectCancel, selectKeyId } from "../../../config/keybindings/matchers";
import {
	WorkdirMenuModel,
	type WorkdirMenuData,
	type WorkdirMenuRow,
} from "../../../modes/view-model/overlays/workdir-menu";
import { ActionButton, ActionRow, applyEdit, type LineValue } from "../panels/common";
import { OVERLAY_CLOSE_ACTION } from "../../components/actions";
import { cancelKbd, confirmKbd, formatKeyHint } from "../../keys/hints";

const MAX_VISIBLE_ROWS = 14;

export interface WorkdirMenuOverlayProps {
	readonly data: WorkdirMenuData;
	readonly platform?: NodeJS.Platform;
	onCopyPath(): void;
	onReveal(): void;
	onSwitch(): void;
	onSelectDirectory(directory: string): void;
	/** Enter a typed target path directly (the controller resolves/validates it via /cd). */
	onSubmitPath?(directory: string): void;
	onCancel(): void;
}

export function WorkdirMenuOverlay(props: WorkdirMenuOverlayProps): JSXNode {
	const revision = signal(0);
	const bump = (): void => revision.set(revision.peek() + 1);
	const model = new WorkdirMenuModel({
		data: props.data,
		...(props.platform ? { platform: props.platform } : {}),
		onCopyPath: props.onCopyPath,
		onReveal: props.onReveal,
		onSwitch: props.onSwitch,
		onSelectDirectory: props.onSelectDirectory,
		onCancel: props.onCancel,
		onChange: bump,
	});
	const state = (): WorkdirMenuModel => {
		revision();
		return model;
	};
	const rows = (): readonly WorkdirMenuRow[] => state().rows;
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
	const activateId = (id: string): void => {
		const index = rows().findIndex(row => row.id === id);
		if (index >= 0) {
			pathFocused.set(false);
			model.activate(index);
		}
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
			const target = line.text.trim();
			if (target) props.onSubmitPath?.(target);
			else pathFocused.set(false);
			return true;
		}
		if (key.id === "tab") {
			pathFocused.set(false);
			return true;
		}
		if (key.id === "left") {
			const before = Array.from(line.text.slice(0, line.cursor)).at(-1);
			replace(0, 0, "", line.cursor - (before?.length ?? 0));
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
		if (key.id === "backspace") {
			const before = Array.from(line.text.slice(0, line.cursor)).pop();
			if (before !== undefined) replace(line.cursor - before.length, line.cursor, "", line.cursor - before.length);
			return true;
		}
		if (key.id === "delete") {
			const after = Array.from(line.text.slice(line.cursor))[0];
			if (after !== undefined) replace(line.cursor, line.cursor + after.length, "", line.cursor);
			return true;
		}
		const typed =
			key.text !== undefined &&
			key.text.length > 0 &&
			!key.id
				.split("+")
				.slice(0, -1)
				.some(part => part !== "shift")
				? key.text
				: undefined;
		if (typed !== undefined) {
			replace(line.cursor, line.cursor, typed, line.cursor + typed.length);
			return true;
		}
		return false;
	};
	const onKey = (key: KeyEvent): boolean => {
		if (key.kind === "release") return false;
		if (pathFocused()) return handlePathKey(key);
		if (key.id === "tab") {
			pathFocused.set(true);
			return true;
		}
		if (matchesSelectCancel(key)) {
			model.cancel();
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
		if (key.id === "j") {
			model.move(1);
			return true;
		}
		if (key.id === "k") {
			model.move(-1);
			return true;
		}
		return false;
	};
	const onPaste = (paste: PasteEvent): boolean => {
		if (!pathFocused()) return false;
		const text = paste.text.replace(/[\r\n]+/g, " ").trim();
		if (!text) return true;
		const line = { text: pathText(), cursor: pathCursor() };
		applyPathEdit({
			from: line.cursor,
			to: line.cursor,
			text,
			cursor: line.cursor + text.length,
			len: line.text.length,
		});
		return true;
	};
	const onAction = (act: string): void => {
		if (act === "focus-path") {
			pathFocused.set(true);
			return;
		}
		if (act === "copy") model.activate(rows().findIndex(row => row.id === "copy"));
		else if (act === "reveal") model.activate(rows().findIndex(row => row.id === "reveal"));
		else if (act === "switch") model.activate(rows().findIndex(row => row.id === "switch"));
		else if (act === "cancel" || act === OVERLAY_CLOSE_ACTION) model.cancel();
	};
	return (
		<overlay
			role="zeta.overlay.workdir"
			head={tuiText("workdirMenuTitle", "Working directory")}
			anchor="center"
			size="md"
			closeAction={OVERLAY_CLOSE_ACTION}
			onKey={onKey}
			onPaste={onPaste}
			onAction={onAction}
		>
			<text
				key="current"
				spans={[
					{ t: `${tuiText("workdirCurrentLabel", "Current")}: `, s: "dim" },
					{ t: props.data.cwd, s: "accent" },
					...(props.data.remote
						? [{ t: ` ${tuiText("workdirRemoteMarker", "(remote)")}`, s: "warning" } as const]
						: []),
				]}
				wrap="word"
			/>
			<row
				key="path-row"
				role="zeta.workdir.path-row"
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
					role="zeta.workdir.path-input"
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
			<spacer key="gap" size="xs" />
			<list
				key="rows"
				selected={() => state().selectedRow?.id ?? ""}
				max={{ lines: MAX_VISIBLE_ROWS }}
				empty={tuiText("workdirNoLocations", "No locations")}
				onSelect={activateId}
				onActivate={activateId}
			>
				{() =>
					rows().map(row => (
						<item key={row.id} label={row.label} detail={row.detail} icon={row.icon} disabled={row.disabled} />
					))
				}
			</list>
			<spacer key="gap2" size="xs" />
			<row key="hint" gap="sm" align="center">
				<text
					spans={[
						{
							t: tuiText("workdirMenuHint", "↑/↓ move · Enter select · Esc cancel"),
							s: "dim",
						},
					]}
					wrap="none"
				/>
			</row>
			<ActionRow nodeKey="actions" variant="split">
				<ActionButton
					id="copy"
					label={tuiText("workdirCopyAction", "Copy")}
					title={`${tuiText("workdirCopyPath", "Copy path")}`}
				/>
				<ActionButton
					id="switch"
					label={tuiText("workdirSwitchAction", "Switch")}
					title={`${tuiText("workdirSwitch", "Switch working directory…")}  ${formatKeyHint("enter")}`}
					keys={confirmKbd()}
					tone="accent"
				/>
				<ActionButton
					id="cancel"
					label={tuiText("workdirCancelAction", "Cancel")}
					title={`${tuiText("workdirCancelAction", "Cancel")}  ${formatKeyHint("escape")}`}
					keys={cancelKbd()}
				/>
			</ActionRow>
		</overlay>
	);
}
