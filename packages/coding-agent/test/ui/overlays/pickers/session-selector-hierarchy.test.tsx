/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Resume hierarchy: the all-projects page groups conversations by workspace
 * (folder, branch, count) and shows at most five per project, with a More row
 * that expands that project's full list. The same view feeds ANSI and TSP.
 */
import { expect, test, vi } from "bun:test";
import type { TspPickerGroup, TspPickerItem, TspPickerProps } from "@linxiraos/pi-wire";
import { fullscreenMenuView, layerContent } from "../../../../src/modes/controllers/selector-views";
import { nativeShell } from "../../../helpers/native-shell";
import type { SessionSelectorEntry } from "../../../../src/modes/view-model/overlays/session-selector";
import { PROJECT_CONVERSATION_LIMIT, SessionSelector } from "../../../../src/ui/overlays/pickers/session-selector";

const NOW = Date.parse("2026-11-28T12:00:00Z");

function entry(
	path: string,
	cwd: string,
	index: number,
	extra: Partial<SessionSelectorEntry> = {},
): SessionSelectorEntry {
	return {
		path: `${path}/session-${index}.jsonl`,
		id: `s-${cwd}-${index}`,
		cwd,
		title: `Conversation ${index}`,
		modified: new Date(NOW - index * 60_000),
		size: 1000 + index,
		firstMessage: `prompt ${index}`,
		allMessagesText: `prompt ${index} body`,
		...extra,
	};
}

const ALPHA = "/workspace/alpha";
const BETA = "/workspace/beta";
const LOOSE = "/tmp/loose";
const DETACHED = "/workspace/detached";

function sessions(): SessionSelectorEntry[] {
	return [
		...Array.from({ length: 7 }, (_, index) => entry(ALPHA, ALPHA, index, { branch: "main" })),
		...Array.from({ length: 2 }, (_, index) => entry(BETA, BETA, index, { branch: "release/1.5" })),
		entry(LOOSE, LOOSE, 0),
		entry(DETACHED, DETACHED, 0, { branch: "" }),
	];
}

const tick = (): Promise<void> => Bun.sleep(5);
const noop = (): void => {};

function groupLabel(group: TspPickerGroup): string {
	if (typeof group.label === "string") return group.label;
	return group.label.map(span => span.t).join("");
}

test("all projects groups by workspace, caps at five, and More expands one project", async () => {
	await using ui = await nativeShell();
	ui.shell.overlays.show(
		() =>
			fullscreenMenuView(
				"sessions",
				<SessionSelector
					sessions={sessions().filter(session => session.cwd === ALPHA)}
					loadAllSessions={async () => ({ sessions: sessions() })}
					onSelect={noop}
					onCancel={noop}
					now={() => NOW}
				/>,
			),
		{ focus: layerContent },
	);
	const picker = (): TspPickerProps => ui.node("picker").p;
	const scope = picker().actions!.find(action => action.id === "scope")!;
	ui.send({ ev: "action", sf: ui.sf, id: ui.node("picker").id, act: scope.id });
	await tick();

	const items = (): readonly TspPickerItem[] => picker().items!;
	// 5 alpha + More, 2 beta, 1 loose, 1 detached: every project is capped.
	expect(items()).toHaveLength(PROJECT_CONVERSATION_LIMIT + 1 + 2 + 1 + 1);
	const more = items().find(item => typeof item.label !== "string" && item.label[0]?.t.includes("more conversations"));
	expect(more).toBeDefined();
	expect(typeof more!.label === "string" ? more!.label : more!.label[0]!.t).toContain("+ 2 more conversations");

	// The first level names the project path, branch and its full conversation count.
	const groups = picker().order!.filter((row): row is TspPickerGroup => typeof row !== "string");
	const alpha = groups.find(group => groupLabel(group).includes("/workspace/alpha"))!;
	expect(groupLabel(alpha)).toContain("main");
	expect(groupLabel(alpha)).toContain("7");
	const beta = groups.find(group => groupLabel(group).includes("/workspace/beta"))!;
	expect(groupLabel(beta)).toContain("release/1.5");
	expect(groupLabel(beta)).toContain("2");
	// No repository: the folder still shows, without inventing a branch.
	const loose = groups.find(group => groupLabel(group).includes("/tmp/loose"))!;
	expect(groupLabel(loose)).not.toContain("main");
	// Detached HEAD is labelled as such rather than dropped.
	expect(groups.map(groupLabel).join("\n")).toContain("detached HEAD");

	ui.send({ ev: "activate", sf: ui.sf, id: ui.node("picker").id, item: more!.id });
	await tick();
	// The project now lists all seven conversations; the other projects keep their caps.
	expect(items().filter(item => item.id.includes(ALPHA))).toHaveLength(7);
	expect(items()).toHaveLength(7 + 2 + 1 + 1);
	expect(items().some(item => typeof item.label !== "string" && item.label[0]?.t.includes("more conversations"))).toBe(
		false,
	);
});

test("a folder-scoped picker stays flat and needs no More row", async () => {
	await using ui = await nativeShell();
	const picked = vi.fn();
	ui.shell.overlays.show(
		() =>
			fullscreenMenuView(
				"sessions",
				<SessionSelector
					sessions={sessions().filter(session => session.cwd === ALPHA)}
					onSelect={picked}
					onCancel={noop}
					now={() => NOW}
				/>,
			),
		{ focus: layerContent },
	);
	const picker = (): TspPickerProps => ui.node("picker").p;
	expect(picker().items).toHaveLength(7);
	const first = picker().items![0]!;
	ui.send({ ev: "activate", sf: ui.sf, id: ui.node("picker").id, item: first.id });
	expect(picked).toHaveBeenCalledWith(expect.objectContaining({ path: first.id }));
});
