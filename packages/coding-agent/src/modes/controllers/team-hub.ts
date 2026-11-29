/**
 * The Team Hub overlay: one fullscreen Hub per shell, backed by the real Team
 * database. `/team` keeps the multi-Team workspace; `/team hub` opens this
 * Hub on the active Team's shared/PM rooms, its event history and its durable
 * task queue. Escape closes it back onto whatever held focus before.
 */
import { signal } from "@linxiraos/pi-tui";
import { resolveTeamEntry } from "../../team/entry";
import { createTeamHubDataSource, type TeamHubSource } from "../../team/hub-data";
import { TeamHubPanel } from "../../ui/overlays/panels/team-hub-panel";
import type { OverlayHandle } from "../../ui/shell";
import type { InteractiveModeContext } from "../types";
import { TeamHubModel } from "../view-model/overlays/team-hub";
import { fullscreenMenuView } from "./selector-views";

/** The host members the Hub needs (InteractiveMode passes itself). */
export type TeamHubHost = Pick<InteractiveModeContext, "shell">;

export interface PresentTeamHubOptions {
	/** Test seam; production reads the global Team database. */
	readonly source?: TeamHubSource;
	/** Team root from the `TeamEntry`; required without `source`. */
	readonly teamRoot?: string;
	/** Team id from the `TeamEntry`; required without `source`. */
	readonly teamId?: string;
	/** Marker display name; the database row stays authoritative. */
	readonly teamName?: string;
	/** Open with this PM's room focused (a PM-root launch). */
	readonly initialPmId?: string;
	/** Test seam for the global Team database path. */
	readonly dbPath?: string;
	/** Hand focus to the Agent Hub; omitted in a standalone mount. */
	readonly openAgentHub?: () => void;
}

/** An open Hub: its overlay, model and the initial load. */
export interface TeamHubPresentation {
	readonly handle: OverlayHandle;
	readonly model: TeamHubModel;
	/** Resolves after the first snapshot settles. */
	readonly ready: Promise<void>;
}

const openByShell = new WeakMap<object, TeamHubPresentation>();

/** Mount the Hub, or raise the one already open on this shell. */
export function presentTeamHub(host: TeamHubHost, options: PresentTeamHubOptions = {}): TeamHubPresentation {
	const previous = openByShell.get(host.shell);
	if (previous && !previous.handle.closed) {
		host.shell.overlays.raise(previous.handle);
		host.shell.focus(previous.handle.node.children()[0] ?? previous.handle.node);
		return previous;
	}
	const source =
		options.source ??
		createTeamHubDataSource({
			teamRoot: requiredOption(options.teamRoot, "teamRoot"),
			teamId: requiredOption(options.teamId, "teamId"),
			teamName: options.teamName,
			dbPath: options.dbPath,
		});
	const rev = signal(0);
	// Assigned once the overlay exists; the model callback closes it later.
	// oxlint-disable-next-line prefer-const
	let handle: OverlayHandle | undefined;
	const model = new TeamHubModel({
		source,
		initialPmId: options.initialPmId,
		requestRender: () => rev.set(rev() + 1),
		onDone: () => handle?.close(),
		openAgentHub: options.openAgentHub,
	});
	const close = (): void => handle?.close();
	handle = host.shell.overlays.show(
		() => fullscreenMenuView("team-hub", TeamHubPanel({ model, rev, size: host.shell.size, onClose: close })),
		{
			mouse: "any",
			focus: root => root.children()[0] ?? root,
			onClose: () => {
				model.dispose();
				openByShell.delete(host.shell);
			},
		},
	);
	const ready = model.ready;
	const presentation = { handle, model, ready };
	openByShell.set(host.shell, presentation);
	return presentation;
}

/** Resolve the Team that `cwd` belongs to and open its Hub; undefined outside a Team. */
export async function presentTeamHubFromCwd(
	host: TeamHubHost,
	cwd: string,
	options: Omit<PresentTeamHubOptions, "teamRoot" | "teamId" | "teamName" | "initialPmId"> = {},
): Promise<TeamHubPresentation | undefined> {
	const entry = await resolveTeamEntry(cwd);
	if (!entry.teamRoot || !entry.teamId) return undefined;
	return presentTeamHub(host, {
		...options,
		teamRoot: entry.teamRoot,
		teamId: entry.teamId,
		teamName: entry.teamName,
		initialPmId: entry.pmId,
	});
}

function requiredOption(value: string | undefined, name: string): string {
	if (!value) throw new Error(`Team Hub needs a ${name}; open /team hub from inside a Team.`);
	return value;
}
