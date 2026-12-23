/** @jsxImportSource @linxiraos/pi-tui */
/** Representative terminal overlays route their painted hint strips to the same actions. */
import { describe, expect, it } from "bun:test";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { createTestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import type { ContextViewData } from "../../../../src/session/context-view-model";
import { ApprovalDialog } from "../../../../src/ui/overlays/panels/approval-dialog";
import { BtwPanel, BtwPanelState } from "../../../../src/ui/overlays/panels/btw-panel";
import { ContextViewer, ContextViewerModel } from "../../../../src/ui/overlays/panels/context-viewer";
import { PlanSave } from "../../../../src/ui/overlays/panels/plan-save";
import { ReportPanel } from "../../../../src/ui/overlays/panels/report-panel";
import { SessionInfo } from "../../../../src/ui/overlays/panels/session-info";
import "../../../../src/ui/styles/pickers/sessions";
import { RewindSelector } from "../../../../src/ui/overlays/pickers/rewind-selector";
import { SelectSheet } from "../../../../src/ui/overlays/pickers/select-sheet";

const DARK = loadThemeSync("dark");

function clickText(term: ReturnType<typeof createTestTerminal>, label: string): void {
	term.render();
	const rows = term.screen();
	const row = rows.findIndex(line => line.includes(label));
	if (row < 0) throw new Error(`No row contains ${JSON.stringify(label)}:\n${rows.join("\n")}`);
	const at = rows[row]!.indexOf(label);
	const col = visibleWidth(rows[row]!.slice(0, at));
	term.mouse({ row, col, button: "left", action: "press", mods: [] });
	term.render();
}

function mount(view: () => ReturnType<typeof BtwPanel>, columns = 100, rows = 24) {
	const term = createTestTerminal(() => ({ layer: view() }), { columns, rows, theme: DARK });
	term.render();
	return term;
}

describe("terminal hint clicks", () => {
	it("clicks the btw footer to copy, follow up and close", () => {
		const state = new BtwPanelState();
		state.setAnswer("The answer.");
		state.markComplete();
		const calls: string[] = [];
		const term = mount(() => (
			<BtwPanel
				question="Why?"
				state={state}
				canFollowUp={() => true}
				onCopy={() => calls.push("copy")}
				onFollowUp={() => calls.push("follow-up")}
				onClose={() => calls.push("close")}
			/>
		));
		try {
			clickText(term, "to copy");
			clickText(term, "to follow up");
			clickText(term, "to close");
			expect(calls).toEqual(["copy", "follow-up", "close"]);
		} finally {
			term.dispose();
		}
	});

	it("clicks the report panel's close hint", () => {
		let closed = 0;
		const term = mount(() => (
			<ReportPanel title="Tools" body={<text text="body" />} closeKey="Esc" onClose={() => closed++} />
		));
		try {
			clickText(term, "to close");
			expect(closed).toBe(1);
		} finally {
			term.dispose();
		}
	});

	it("clicks the session picker's terminal hint strip", () => {
		const acts: string[] = [];
		const term = mount(
			() => (
				<picker
					key="sessions"
					title="Sessions"
					items={[]}
					selected={null}
					term={{
						look: "zeta.sessions",
						title: "Sessions",
						field: { text: "", cursor: 0 },
						sessions: [],
						empty: "No sessions",
						hints: "[Enter select · Esc close]",
						hintSegments: [
							{ text: "Enter select", act: "resume" },
							{ text: "Esc close", act: "close" },
						],
						budget: 4,
					}}
					onAction={act => acts.push(act)}
				/>
			),
			100,
			20,
		);
		try {
			clickText(term, "Enter select");
			clickText(term, "Esc close");
			expect(acts).toEqual(["resume", "close"]);
		} finally {
			term.dispose();
		}
	});

	it("clicks a default picker footer's action hints", () => {
		let picked = "";
		let cancelled = 0;
		const term = mount(
			() => (
				<SelectSheet
					title="Pick"
					items={[{ id: "a", label: "A" }]}
					onPick={id => (picked = id)}
					onCancel={() => cancelled++}
				/>
			),
			80,
			20,
		);
		try {
			clickText(term, "select");
			expect(picked).toBe("a");
			clickText(term, "close");
			expect(cancelled).toBe(1);
		} finally {
			term.dispose();
		}
	});

	it("clicks the prefs footer keys the same way the keys run", () => {
		const acts: string[] = [];
		const changes: string[] = [];
		const term = mount(
			() => (
				<prefs
					title="Settings"
					page="a"
					pages={[
						{ id: "a", label: "A" },
						{ id: "b", label: "B" },
					]}
					sections={[
						{
							id: "s1",
							title: "S1",
							rows: [{ id: "x", label: "X", control: { k: "switch", on: true } }],
						},
					]}
					term={{
						hint: "Enter/Space change · Tab switch tabs · Type to search · Esc to close",
						footerKeys: ["enter", "tab", undefined, "escape"],
					}}
					onAction={act => acts.push(act)}
					onChange={event => changes.push("item" in event ? String(event.item) : "")}
				/>
			),
			100,
			20,
		);
		try {
			clickText(term, "Enter/Space change");
			expect(changes).toEqual(["x"]);
			clickText(term, "Esc to close");
			expect(acts).toEqual(["close"]);
		} finally {
			term.dispose();
		}
	});

	it("clicks the approval dialog's approve and deny hints", () => {
		let clock = 0;
		const calls: string[] = [];
		const term = mount(
			() => (
				<ApprovalDialog
					prompt="Allow tool: bash\nCommand: ls"
					options={{ now: () => clock }}
					onApprove={choice => calls.push(`approve:${choice.kind}`)}
					onDeny={() => calls.push("deny")}
				/>
			),
			100,
			20,
		);
		try {
			clickText(term, "deny");
			expect(calls).toEqual(["deny"]);
			clock = 600;
			clickText(term, "approve");
			expect(calls).toEqual(["deny", "approve:once"]);
		} finally {
			term.dispose();
		}
	});

	it("clicks the rewind bar's rewind hint", () => {
		const picked: string[] = [];
		const entries = [
			{
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: "2024-01-01T00:00:00Z",
				message: { role: "user", content: "first", timestamp: 1 },
			},
		] as never;
		const term = mount(
			() => (
				<RewindSelector
					entries={entries}
					terminalRows={() => 30}
					onSelect={id => picked.push(id)}
					onCancel={() => {}}
				/>
			),
			100,
			30,
		);
		try {
			clickText(term, "rewind");
			expect(picked).toEqual(["u1"]);
		} finally {
			term.dispose();
		}
	});

	it("clicks session-info close and plan-save save/cancel hints", () => {
		let closed = 0;
		const term = mount(
			() => (
				<col gap="sm">
					<SessionInfo report="ID: abc" theme={DARK} rows={() => 12} onClose={() => closed++} />
					<PlanSave suggestedPath={() => "/tmp/plan.md"} onDone={() => {}} />
				</col>
			),
			100,
			24,
		);
		try {
			clickText(term, "close");
			expect(closed).toBe(1);
		} finally {
			term.dispose();
		}
		const done: unknown[] = [];
		const term2 = mount(
			() => <PlanSave suggestedPath={() => "/tmp/plan.md"} onDone={result => done.push(result)} />,
			100,
			16,
		);
		try {
			clickText(term2, "save");
			clickText(term2, "cancel");
			expect(done).toEqual([{ path: "/tmp/plan.md" }, undefined]);
		} finally {
			term2.dispose();
		}
	});

	it("clicks context viewer open, back and close hints", () => {
		const data = {
			breakdown: {
				model: { name: "Claude" },
				contextWindow: 100_000,
				usedTokens: 10_000,
				freeTokens: 90_000,
				autoCompactBufferTokens: 0,
			},
			notices: [],
			categories: [
				{
					id: "system-prompt",
					label: "System Prompt",
					tokens: 10_000,
					entries: [{ id: "entry", label: "entry", tokens: 10_000, text: "body" }],
				},
			],
		} as unknown as ContextViewData;
		let closed = 0;
		const model = new ContextViewerModel(
			data,
			() => 24,
			() => closed++,
		);
		const term = mount(() => <ContextViewer model={model} />, 100, 24);
		try {
			clickText(term, "open");
			expect(model.state).toBe("entry");
			clickText(term, "back");
			expect(model.state).toBe("overview");
			clickText(term, "close");
			expect(closed).toBe(1);
		} finally {
			term.dispose();
		}
	});
});
