/**
 * A turn's long-press menu (`actions.hold`): only the actions that are not
 * already visible on the turn. Copy lives on the prompt's tools row and on the
 * completed answer's footer; Edit lives on the prompt's tools row; the
 * answer's Fork lives in its footer. The hold menu adds Retry/Rewind, plus
 * Fork for a prompt (whose fork has no footer affordance).
 */
import type { TspMenuEntry } from "@linxiraos/pi-wire";

export function turnHoldEntries(role: "user" | "assistant"): TspMenuEntry[] {
	const entries: TspMenuEntry[] = [
		{ id: "retry-turn", label: "Retry turn", icon: "refresh" },
		{ id: "rewind-turn", label: "Rewind to here…", icon: "rewind" },
	];
	if (role === "user") {
		entries.push({
			id: "fork-turn",
			label: "Fork from here",
			icon: "branch",
			detail: "New session",
		});
	}
	return entries;
}
