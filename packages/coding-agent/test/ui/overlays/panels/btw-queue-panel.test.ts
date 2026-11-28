import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { KeybindingsManager, setKeybindings } from "@linxiraos/zeta/config/keybindings/keybindings";
import type { BtwQueueItem } from "@linxiraos/zeta/session/btw-queue";
import { BtwQueuePanel } from "../../../../src/ui/overlays/panels/btw-queue-panel";
import { answerPreview, BtwQueueModel } from "../../../../src/ui/overlays/panels/btw-queue-panel-model";
import { printRows } from "@linxiraos/zeta/ui/print-rows";
import { keyEvent } from "../../../helpers/input-harness";

const NOW = 1_700_000_000_000;

function item(id: string, extra: Partial<BtwQueueItem> = {}): BtwQueueItem {
	return {
		id,
		recordId: id,
		question: `Question ${id}`,
		answer: `Answer ${id}`,
		status: "complete",
		createdAt: NOW,
		updatedAt: NOW,
		unread: false,
		dismissed: false,
		sessionId: "session-1",
		...extra,
	};
}

function makeModel(items: readonly BtwQueueItem[] = [item("alpha"), item("beta", { unread: true })]) {
	const calls = { opened: [] as string[], injected: [] as string[], dismissed: [] as string[], closed: 0 };
	const model = new BtwQueueModel({
		items,
		onClose: () => {
			calls.closed++;
		},
		onOpen: value => {
			calls.opened.push(value.id);
		},
		onInject: value => {
			calls.injected.push(value.id);
		},
		onDismiss: value => {
			calls.dismissed.push(value.id);
		},
		terminalRows: () => 10,
		now: () => NOW,
	});
	return { model, calls };
}

describe("BtwQueueModel", () => {
	beforeAll(() => setKeybindings(KeybindingsManager.inMemory()));
	afterAll(() => setKeybindings(KeybindingsManager.inMemory()));

	it("moves the selection and opens the selected question on Enter", () => {
		const { model, calls } = makeModel();
		expect(model.selected()?.id).toBe("alpha");
		expect(model.key(keyEvent("down"))).toBe(true);
		expect(model.selected()?.id).toBe("beta");
		expect(model.key(keyEvent("down"))).toBe(true);
		expect(model.selected()?.id).toBe("beta");
		expect(model.key(keyEvent("up"))).toBe(true);
		expect(model.selected()?.id).toBe("alpha");
		expect(model.key(keyEvent("enter"))).toBe(true);
		expect(calls.opened).toEqual(["alpha"]);
	});

	it("injects the selected context on i and dismisses it on x without closing", () => {
		const { model, calls } = makeModel();
		expect(model.key(keyEvent("i"))).toBe(true);
		expect(calls.injected).toEqual(["alpha"]);
		expect(model.key(keyEvent("x"))).toBe(true);
		expect(calls.dismissed).toEqual(["alpha"]);
		expect(calls.closed).toBe(0);
		expect(model.items).toHaveLength(2);
	});

	it("closes on Escape and through the native Close action", () => {
		const { model, calls } = makeModel();
		expect(model.key(keyEvent("escape"))).toBe(true);
		expect(calls.closed).toBe(1);
		model.action("close");
		expect(calls.closed).toBe(2);
		model.action("open");
		model.action("inject");
		model.action("dismiss");
		expect(calls.opened).toEqual(["alpha"]);
		expect(calls.injected).toEqual(["alpha"]);
		expect(calls.dismissed).toEqual(["alpha"]);
	});

	it("keeps the selection valid when the queue updates or empties", () => {
		const { model } = makeModel();
		model.update([item("beta", { unread: true })]);
		expect(model.selected()?.id).toBe("beta");
		model.update([]);
		expect(model.selected()).toBeUndefined();
		expect(model.key(keyEvent("enter"))).toBe(true);
	});

	it("previews the latest answer or the running state", () => {
		expect(answerPreview(item("alpha", { answer: "\nfirst line\nsecond" }), 40)).toBe("first line");
		expect(answerPreview(item("alpha", { answer: "x".repeat(100) }), 10)).toHaveLength(10);
		expect(answerPreview(item("alpha", { answer: "", status: "running" }))).toBe("Answering…");
		expect(answerPreview(item("alpha", { answer: "" }))).toBe("No answer yet");
	});

	it("renders unread markers and answer previews in the drawer", () => {
		const { model } = makeModel();
		const text = Bun.stripANSI(printRows(() => BtwQueuePanel({ model }), 100).join("\n"));
		expect(text).toContain("1 unread");
		expect(text).toContain("● Question beta");
		expect(text).toContain("Answer alpha");
		expect(text).toContain("add to draft");
	});
});
