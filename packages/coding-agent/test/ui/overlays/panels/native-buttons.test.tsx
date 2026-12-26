/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The shared button-like controls as Tern receives them: `button` nodes and
 * segmented `tabs`, whose clicks run the same action the row/icon did.
 */
import { describe, expect, it } from "bun:test";
import { signal } from "@linxiraos/pi-tui";
import { memoryTerminal } from "@linxiraos/pi-tui/testing/memory-terminal";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import {
	ActionButton,
	ActionRow,
	EscCloseButton,
	IconButton,
	QuietButton,
	segmentedVariant,
} from "../../../../src/ui/overlays/panels/common";
import { PauseScreen } from "../../../../src/ui/overlays/panels/pause-screen";
import { ReportPanel } from "../../../../src/ui/overlays/panels/report-panel";
import { Shell } from "../../../../src/ui/shell/shell";
import { nativeShell } from "../../../helpers/native-shell";

/** Every control once, under one node recording the actions it receives. */
function controls(acts: string[], tab: { set(value: string): void; (): string }) {
	return (
		<col key="controls" onAction={act => void acts.push(act)}>
			<ActionButton id="plain" label="Plain" />
			<ActionButton id="save" label="Save" title="Save  ⏎" keys={["enter"]} tone="accent" />
			<ActionButton id="kill" label="Kill" tone="error" keys={["ctrl", "c"]} title="Kill  ⌃C" />
			<ActionButton
				id="commit"
				label="Commit"
				title="Commit the staged changes"
				tone="accent"
				disabled="Nothing to commit"
			/>
			<ActionButton id="generate" label="Generating…" busy disabled="" />
			<ActionButton
				nodeKey="openLink"
				id="open"
				label="Open"
				href="https://example.com"
				icon="open"
				title="Open example.com"
			/>
			<EscCloseButton />
			<IconButton nodeKey="wrap" name="corner-down-right" act="wrap" title="Wrap lines (W)" on />
			<IconButton nodeKey="quit" name="x" act="quit" title="Quit  q" aria="Quit" />
			<QuietButton label="Stage all" act="stage-all" title="Stage every change" />
			<tabs
				key="views"
				role="zeta.app.seg"
				variant={segmentedVariant}
				items={[
					{ id: "a", label: "A" },
					{ id: "b", label: "B" },
				]}
				active={tab}
				onSelect={item => tab.set(item)}
			/>
		</col>
	);
}

describe("button-like controls in Tern", () => {
	it("sends button nodes with the released props and routes their clicks", async () => {
		await using ui = await nativeShell();
		const acts: string[] = [];
		const tab = signal("a");
		ui.shell.dock.slot("ask").set(() => controls(acts, tab));

		expect(ui.node("button", "plain").p).toEqual({
			role: "zeta.ui.button",
			text: "Plain",
			title: "Plain",
			actions: { click: "plain" },
		});
		expect(ui.node("button", "save").p).toEqual({
			role: "zeta.ui.button",
			text: "Save",
			title: "Save  ⏎",
			keys: ["enter"],
			variant: "primary",
			tone: "accent",
			actions: { click: "save" },
		});
		expect(ui.node("button", "kill").p).toMatchObject({ variant: "danger", tone: "error", keys: ["ctrl", "c"] });
		// A disabled button is muted, loses its variant and says why; the reason is the tooltip Tern shows.
		expect(ui.node("button", "commit").p).toEqual({
			role: "zeta.ui.button",
			text: "Commit",
			title: "Nothing to commit",
			tone: "muted",
			disabled: "Nothing to commit",
			actions: { click: "commit" },
		});
		expect(ui.node("button", "generate").p).toMatchObject({ busy: true, disabled: true, tone: "muted" });
		expect(ui.node("button", "openLink").p).toEqual({
			role: "zeta.ui.button",
			text: "Open",
			title: "Open example.com",
			icon: "open",
			href: "https://example.com",
			actions: { click: "open" },
		});
		expect(ui.node("button", "esc-close").p).toEqual({
			role: "zeta.ui.close",
			variant: "quiet",
			icon: "x",
			title: "Close  esc",
			aria: "Close",
			actions: { click: "close" },
		});
		expect(ui.node("button", "wrap").p).toEqual({
			role: "zeta.ui.icon.set",
			variant: "quiet",
			icon: "corner-down-right",
			title: "Wrap lines (W)",
			aria: "Wrap lines (W)",
			on: true,
			actions: { click: "wrap" },
		});
		expect(ui.node("button", "quit").p).toEqual({
			role: "zeta.ui.icon",
			variant: "quiet",
			icon: "x",
			title: "Quit  q",
			aria: "Quit",
			actions: { click: "quit" },
		});
		expect(ui.node("button", "stage-all").p).toEqual({
			role: "zeta.ui.button",
			variant: "quiet",
			size: "sm",
			text: "Stage all",
			title: "Stage every change",
			actions: { click: "stage-all" },
		});
		expect(ui.node("tabs", "views").p).toMatchObject({ role: "zeta.app.seg", variant: "segmented", active: "a" });

		for (const key of ["plain", "save", "openLink", "esc-close", "wrap", "quit", "stage-all"])
			ui.click("button", key);
		expect(acts).toEqual(["plain", "save", "open", "close", "wrap", "quit", "stage-all"]);
		ui.send({ ev: "select", sf: ui.sf, id: ui.node("tabs", "views").id, item: "b" });
		expect(ui.node("tabs", "views").p.active).toBe("b");
	});

	it("draws the shared actions as buttons even where no terminal advertises them", async () => {
		const term = memoryTerminal({ columns: 100, rows: 30 });
		const shell = new Shell();
		await shell.start({ theme: currentTheme, driver: term.options, role: "omp.session" });
		try {
			const tab = signal("a");
			const root = controls([], tab);
			shell.dock.slot("ask").set(() => root);
			if (typeof root !== "object" || root === null || !("children" in root)) throw new Error("no controls");
			const kinds = root.children().map(child => `${child.kind}:${String(child.props().role ?? "")}`);
			expect(kinds).toEqual([
				"button:zeta.ui.button",
				"button:zeta.ui.button",
				"button:zeta.ui.button",
				"button:zeta.ui.button",
				"button:zeta.ui.button",
				"button:zeta.ui.button",
				"button:zeta.ui.close",
				"button:zeta.ui.icon.set",
				"button:zeta.ui.icon",
				"button:zeta.ui.button",
				"tabs:zeta.app.seg",
			]);
			const commit = root.children()[3]!;
			// A disabled button keeps its reason and tone but still names its action.
			const commitProps = commit.props();
			expect("disabled" in commitProps ? commitProps.disabled : undefined).toBe("Nothing to commit");
			expect(commitProps.tone).toBe("muted");
			const generateProps = root.children()[4]!.props();
			expect("busy" in generateProps ? generateProps.busy : undefined).toBe(true);
			const tabs = root.children().at(-1)!.props();
			expect("variant" in tabs ? tabs.variant : undefined).toBeUndefined();
		} finally {
			await shell.stop();
			shell.surface.dispose();
		}
	});

	it("groups actions in an ActionRow with the contract role", async () => {
		await using ui = await nativeShell();
		ui.shell.dock.slot("ask").set(() => (
			<col key="rows" onAction={() => {}}>
				<ActionRow variant="joined" label="Choices">
					<ActionButton id="alpha" label="Alpha" />
					<ActionButton id="beta" label="Beta" />
				</ActionRow>
			</col>
		));
		expect(ui.node("buttons", "actions").p).toEqual({
			role: "zeta.ui.actions",
			variant: "joined",
			label: "Choices",
		});
		expect(ui.node("button", "alpha").p).toMatchObject({ role: "zeta.ui.button", text: "Alpha" });
		expect(ui.node("button", "beta").p).toMatchObject({ role: "zeta.ui.button", text: "Beta" });
	});

	it("closes a report from its Close button", async () => {
		await using ui = await nativeShell();
		let closed = 0;
		ui.shell.dock
			.slot("ask")
			.set(() =>
				ReportPanel({ title: "Tools", body: <text text="body" />, closeKey: "Esc", onClose: () => closed++ }),
			);
		expect(ui.node("button", "close").p).toEqual({
			role: "zeta.ui.button",
			text: "Close",
			title: "Close  esc",
			keys: ["escape"],
			actions: { click: "close" },
		});
		ui.click("button", "close");
		expect(closed).toBe(1);
	});

	it("resumes from the pause screen's primary button", async () => {
		await using ui = await nativeShell();
		let resumed = 0;
		ui.shell.dock.slot("ask").set(() =>
			PauseScreen({
				since: () => 0,
				work: () => ({ unsettledTurns: 0, unfinishedJobs: 0 }),
				onResume: () => resumed++,
			}),
		);
		expect(ui.node("button", "resume").p).toMatchObject({
			role: "zeta.ui.button",
			text: "Resume",
			variant: "primary",
			tone: "accent",
		});
		ui.click("button", "resume");
		expect(resumed).toBe(1);
	});
});
