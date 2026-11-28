/**
 * The Team workspace overlay: one fullscreen Team view per shell. `/team`
 * opens it on the Teams section, `/team hub` opens the same workspace on the
 * active Team's rooms, and Escape returns to the conversation.
 */
import { signal } from "@linxiraos/pi-tui";
import type { OverlayHandle } from "../../ui/shell";
import { TeamWorkspacePanel, teamWorkspaceKey } from "../../ui/overlays/panels/team-workspace-panel";
import { createTeamWorkspaceSource } from "../../vibe/team-workspace-data";
import type { InteractiveModeContext } from "../types";
import { TeamWorkspaceModel, type TeamWorkspaceSource } from "../view-model/overlays/team-workspace";
import { fullscreenMenuView } from "./selector-views";

/** The host members the workspace needs (InteractiveMode passes itself). */
export type TeamWorkspaceHost = Pick<InteractiveModeContext, "shell">;

export interface PresentTeamWorkspaceOptions {
	/** Test seam; production reads the global Team database. */
	readonly source?: TeamWorkspaceSource;
	/** Which record to focus once the first snapshot lands. */
	readonly section?: "teams" | "rooms";
}

/** An open workspace: its overlay, model and the initial load. */
export interface TeamWorkspacePresentation {
	readonly handle: OverlayHandle;
	readonly model: TeamWorkspaceModel;
	/** Resolves after the first snapshot and the requested section focus settle. */
	readonly ready: Promise<void>;
}

const openByShell = new WeakMap<object, TeamWorkspacePresentation>();

/** Mount the workspace, or raise the one already open on this shell. */
export function presentTeamWorkspace(
	host: TeamWorkspaceHost,
	options: PresentTeamWorkspaceOptions = {},
): TeamWorkspacePresentation {
	const previous = openByShell.get(host.shell);
	if (previous && !previous.handle.closed) {
		host.shell.overlays.raise(previous.handle);
		host.shell.focus(previous.handle.node);
		if (options.section === "rooms") {
			void previous.ready.then(() => {
				const room = previous.model.entries.find(entry => entry.kind === "room");
				if (room) void previous.model.select(room.id);
			});
		}
		return previous;
	}
	const rev = signal(0);
	// Assigned once the overlay exists; the model callback closes it later.
	// oxlint-disable-next-line prefer-const
	let handle: OverlayHandle | undefined;
	const model = new TeamWorkspaceModel({
		source: options.source ?? createTeamWorkspaceSource(),
		requestRender: () => rev.set(rev() + 1),
		onDone: () => handle?.close(),
	});
	const close = (): void => handle?.close();
	handle = host.shell.overlays.show(
		() =>
			fullscreenMenuView("team-workspace", TeamWorkspacePanel({ model, rev, onClose: close }), key =>
				teamWorkspaceKey(model, key),
			),
		{
			mouse: "any",
			onClose: () => {
				model.dispose();
				openByShell.delete(host.shell);
				host.shell.focus(null);
			},
		},
	);
	const ready = (async () => {
		await model.ready;
		const target =
			options.section === "rooms"
				? (model.entries.find(entry => entry.kind === "room") ?? model.entries.find(entry => entry.kind === "team"))
				: undefined;
		if (target) await model.select(target.id);
	})();
	const presentation = { handle, model, ready };
	openByShell.set(host.shell, presentation);
	return presentation;
}
