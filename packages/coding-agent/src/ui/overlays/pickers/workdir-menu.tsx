/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The start screen's working-directory menu: a centered overlay showing the
 * current path, path actions (copy, reveal, switch) and recent/quick
 * workspaces. Up/down (or j/k) move, Enter activates, Escape closes; a row
 * click activates it too.
 */
import { type JSXNode, type KeyEvent, signal, tuiText } from "@linxiraos/pi-tui";
import { matchesSelectCancel, selectKeyId } from "../../../config/keybindings/matchers";
import {
	WorkdirMenuModel,
	type WorkdirMenuData,
	type WorkdirMenuRow,
} from "../../../modes/view-model/overlays/workdir-menu";
import { ActionButton } from "../panels/common";
import { cancelKbd, confirmKbd, formatKeyHint } from "../../keys/hints";

const MAX_VISIBLE_ROWS = 14;

export interface WorkdirMenuOverlayProps {
	readonly data: WorkdirMenuData;
	readonly platform?: NodeJS.Platform;
	onCopyPath(): void;
	onReveal(): void;
	onSwitch(): void;
	onSelectDirectory(directory: string): void;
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
	const activateId = (id: string): void => {
		const index = rows().findIndex(row => row.id === id);
		if (index >= 0) model.activate(index);
	};
	const onKey = (key: KeyEvent): boolean => {
		if (key.kind === "release") return false;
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
	const onAction = (act: string): void => {
		if (act === "copy") model.activate(rows().findIndex(row => row.id === "copy"));
		else if (act === "reveal") model.activate(rows().findIndex(row => row.id === "reveal"));
		else if (act === "switch") model.activate(rows().findIndex(row => row.id === "switch"));
		else if (act === "cancel") model.cancel();
	};
	return (
		<overlay
			role="zeta.overlay.workdir"
			head={tuiText("workdirMenuTitle", "Working directory")}
			anchor="center"
			size="md"
			closeAction="cancel"
			onKey={onKey}
			onAction={onAction}
		>
			<text
				key="current"
				spans={[
					{ t: `${tuiText("workdirCurrentLabel", "Current")}: `, s: "dim" },
					{ t: props.data.cwd, s: "accent" },
				]}
				wrap="word"
			/>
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
			<row key="actions" role="zeta.actions" align="center" gap="sm">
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
				<spacer grow={1} />
				<ActionButton
					id="cancel"
					label={tuiText("workdirCancelAction", "Cancel")}
					title={`${tuiText("workdirCancelAction", "Cancel")}  ${formatKeyHint("escape")}`}
					keys={cancelKbd()}
				/>
			</row>
		</overlay>
	);
}
