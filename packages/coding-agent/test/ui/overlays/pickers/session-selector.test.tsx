/** @jsxImportSource @linxiraos/pi-tui */
import { expect, test, vi } from "bun:test";
import type { TspPickerProps } from "@linxiraos/pi-wire";
import { fullscreenMenuView } from "../../../../src/modes/controllers/selector-views";
import { nativeShell } from "../../../helpers/native-shell";
import { signal, type UiEvent } from "@linxiraos/pi-tui";
import { memoryTerminal } from "@linxiraos/pi-tui/testing/memory-terminal";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import type { SessionSelectorEntry } from "../../../../src/modes/view-model/overlays/session-selector";
import { SessionSelector, sessionSelectorFocus } from "../../../../src/ui/overlays/pickers/session-selector";
import { Shell } from "../../../../src/ui/shell/shell";
import { type Driver, pickerSuite } from "./harness";

/** The capture's clock: sessions are aged from it. */
const NOW = Date.parse("2026-11-23T12:00:00Z");
/**
 * The capture grouped by the pinned calendar day of its harness
 * (2023-11-14), so every session fell in "Today"; the day groups follow it.
 */
const DAY_START = Date.UTC(2023, 10, 14);

const mk = (
	i: number,
	title: string | undefined,
	first: string,
	dir = "/w/a",
	extra: Partial<SessionSelectorEntry> = {},
): SessionSelectorEntry => ({
	path: `${dir}/s${i}.jsonl`,
	id: `id${i}`,
	cwd: dir,
	title,
	modified: new Date(NOW - i * 3_600_000 * 7),
	size: 1000 * i + 5,
	firstMessage: first,
	allMessagesText: `${first} body text ${i}`,
	...extra,
});
const sessions = (): SessionSelectorEntry[] => [
	mk(1, "Alpha session", "fix the build"),
	mk(2, undefined, "日本語のプロンプト\twith tab", "/w/a", { status: "error" }),
	mk(3, "Beta", "a long long long long long long long long long long long long first message", "/w/a", {
		status: "interrupted",
		parentSessionPath: "/w/a/s1.jsonl",
	}),
	mk(4, "Gamma", "gamma", "/w/b", { status: "complete" }),
	...Array.from({ length: 30 }, (_, k) => mk(10 + k, `Filler ${k}`, `filler ${k}`)),
];
const tick = (): Promise<void> => Bun.sleep(5);
const noop = (): void => {};

test("terminal rename preserves the query on cancel and updates search matches on save", async () => {
	const term = memoryTerminal({ columns: 100, rows: 30 });
	const shell = new Shell();
	const selected = mk(1, "Quartz", "first message");
	const picked = vi.fn();
	const renamed = vi.fn(async (_session: SessionSelectorEntry, title: string) => title);
	await shell.start({ theme: currentTheme, driver: term.options, role: "omp.session" });
	try {
		shell.overlays.show(
			() =>
				fullscreenMenuView(
					"sessions",
					<SessionSelector sessions={[selected]} onRename={renamed} onSelect={picked} onCancel={noop} />,
				),
			{ focus: sessionSelectorFocus },
		);
		term.feed("Quartz");
		term.feed("\x1bOQ Draft\x03");
		term.feed("\x1bOQ\x15Zebra\x1b[13u");
		await Promise.resolve();
		expect(renamed.mock.calls).toEqual([[selected, "Zebra"]]);
		term.feed("\x1b[13u");
		expect(picked).not.toHaveBeenCalled();
		term.feed("\x15Zebra\x1b[13u");
		expect(picked).toHaveBeenCalledWith(expect.objectContaining({ path: selected.path, title: "Zebra" }));
	} finally {
		shell.overlays.closeAll();
		await shell.stop();
		shell.surface.dispose();
	}
});

test("native session selection, rename/edit, and Resume address the same session", async () => {
	await using ui = await nativeShell();
	const picked = vi.fn();
	const renamed = vi.fn(async (_session: SessionSelectorEntry, title: string) => title);
	ui.shell.overlays.show(
		() =>
			fullscreenMenuView(
				"sessions",
				<SessionSelector sessions={sessions()} onRename={renamed} onSelect={picked} onCancel={noop} />,
			),
		{ focus: sessionSelectorFocus },
	);
	const shown = (): TspPickerProps => ui.node("picker").p;
	const target = shown().items!.find(item => item.label === "Beta")!;
	const action = (label: string): void => {
		const wanted = label.toLowerCase();
		const button = shown().actions!.find(action => action.label.toLowerCase() === wanted)!;
		ui.send({ ev: "action", sf: ui.sf, id: ui.node("picker").id, act: button.id });
	};
	ui.send({ ev: "select", sf: ui.sf, id: ui.node("picker").id, item: target.id });
	expect(picked).not.toHaveBeenCalled();
	action("Rename");
	const input = ui.node("input");
	expect(input.p.text).toBe("Beta");
	expect(ui.surface().focus).toBe(input.id);
	ui.send({ ev: "edit", sf: ui.sf, id: input.id, len: 4, from: 0, to: 4, text: "Renamed", cursor: 7 });
	expect(ui.node("input").p.text).toBe("Renamed");
	ui.type("\r");
	await Promise.resolve();
	expect(renamed).toHaveBeenCalledWith(expect.objectContaining({ path: target.id }), "Renamed");
	expect(shown().items!.find(item => item.id === target.id)?.label).toBe("Renamed");
	action("Resume");
	expect(picked).toHaveBeenCalledWith(expect.objectContaining({ path: target.id }));
});

test("native Resume keeps project groups in path order, searches hidden rows and opens a single group's older sessions", async () => {
	await using ui = await nativeShell();
	const current = mk(100, "Old current", "old", "/w/old");
	const recent = Array.from({ length: 7 }, (_, index) =>
		mk(index + 1, `Recent title ${index + 1}`, "recent", "/w/recent"),
	);
	const picked = vi.fn();
	ui.shell.overlays.show(
		() =>
			fullscreenMenuView(
				"sessions",
				<SessionSelector
					sessions={[current]}
					currentSessionPath={current.path}
					pinnedIds={new Set([current.id, recent[6]!.id])}
					loadAllSessions={async () => ({ sessions: [current, ...recent.toReversed()] })}
					onSelect={picked}
					onCancel={noop}
				/>,
			),
		{ focus: sessionSelectorFocus },
	);
	const shown = (): TspPickerProps => ui.node("picker").p;
	const send = (
		event:
			| { ev: "action"; act: string }
			| { ev: "change"; item: string; value: string }
			| { ev: "select" | "activate"; item: string },
	) => {
		ui.send({ ...event, sf: ui.sf, id: ui.node("picker").id });
	};
	send({ ev: "action", act: "scope" });
	await Promise.resolve();
	// Alphabetical project order: /w/old precedes /w/recent even though
	// /w/recent has newer activity.
	expect(shown().selected).toBe(current.path);
	expect(shown().order?.[0]).toMatchObject({ label: "/w/old", count: 1 });
	expect(shown().order?.[1]).toBe(current.path);
	expect(shown().order?.[2]).toMatchObject({ label: "/w/recent", count: 7 });
	const more = shown().items?.find(item => item.role === "zeta.resume.more");
	expect(more?.label).toBe("Show more (2)");
	expect(shown().order?.slice(3, 9)).toEqual([...recent.slice(0, 5).map(session => session.path), more!.id]);
	send({ ev: "change", item: "query", value: "Recent title 7" });
	expect(shown().order?.[0]).toBe(recent[6]!.path);
	send({ ev: "change", item: "query", value: "" });
	send({ ev: "select", item: more!.id });
	ui.type("\r");
	expect(picked).not.toHaveBeenCalled();
	expect(shown().selected).toBe(recent[5]!.path);
	expect(shown().order?.slice(3, 10)).toEqual(recent.map(session => session.path));
	send({ ev: "activate", item: recent[5]!.path });
	expect(picked).toHaveBeenCalledWith(recent[5]);
});

pickerSuite({
	dir: "overlays/session-selector",
	mount(caseName) {
		const locked = signal(false);
		const press = (raw: string) => async (d: Driver) => {
			d.press(raw);
			await tick();
		};
		const view =
			caseName === "empty"
				? () => (
						<SessionSelector
							sessions={[]}
							onSelect={noop}
							onCancel={noop}
							projectName="ui"
							now={() => NOW}
							dayStart={() => DAY_START}
						/>
					)
				: () => (
						<SessionSelector
							sessions={sessions()}
							onSelect={noop}
							onCancel={noop}
							onDelete={async () => true}
							onRename={async (_s, title) => title}
							onSetPinned={async () => {}}
							loadAllSessions={
								caseName === "load-error"
									? async () => {
											throw new Error("boom   here");
										}
									: async () => ({ sessions: [...sessions(), mk(99, "Other project", "other", "/w/z")] })
							}
							terminalRows={30}
							currentSessionPath="/w/a/s1.jsonl"
							projectName="ui"
							scopeLabel={caseName === "fill" ? "here" : undefined}
							fillHeight={caseName === "fill"}
							locked={locked}
							now={() => NOW}
							dayStart={() => DAY_START}
						/>
					);
		const action = (act: string) => async (d: Driver) => {
			d.emit({ type: "action", key: "", act, mods: [] } as UiEvent);
			await tick();
		};
		return {
			view,
			focus: d => d.root,
			steps: {
				"tab scope": press("\t"),
				"tab back": press("\t"),
				tab: press("\t"),
				"native pin": action("pin"),
				"native delete": action("delete"),
				"native delete confirm": action("delete-confirm"),
				"f2 rename": d => d.press("\x1bOQ"),
				type: d => {
					d.press("Z");
					d.press("!");
				},
				submit: press("\r"),
				"select native": d => void d.emit({ type: "select", key: "picker", item: "/w/a/s3.jsonl" }),
				lock: d => {
					locked.set(true);
					d.press("\x1b[B");
					locked.set(false);
				},
			},
		};
	},
});
