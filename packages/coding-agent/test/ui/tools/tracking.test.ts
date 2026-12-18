import { afterEach, describe, expect, it } from "bun:test";
import { createRoot, isUiNode, resolveChildren, type UiNode } from "@linxiraos/pi-tui";
import { setLanguage } from "../../../src/i18n";
import type { ToolResult, ToolViewState } from "../../../src/ui/tools/contract";
import { trackingPresenter } from "../../../src/ui/tools/tracking";

const STATE: ToolViewState = {
	expanded: true,
	isPartial: false,
	argsComplete: true,
	executionStarted: true,
};

interface RenderedBody {
	readonly kinds: string[];
	readonly texts: string[];
}

/** Resolve a presenter body into node kinds and visible text strings (no terminal paint needed). */
function renderBody(body: unknown): RenderedBody {
	return createRoot(dispose => {
		const kinds: string[] = [];
		const texts: string[] = [];
		const collectText = (value: unknown): void => {
			if (typeof value === "string") {
				texts.push(value);
				return;
			}
			if (Array.isArray(value)) {
				for (const part of value) {
					if (typeof part === "string") texts.push(part);
					else if (part && typeof part === "object") {
						const record = part as { t?: unknown; text?: unknown; label?: unknown };
						if (typeof record.t === "string") texts.push(record.t);
						if (typeof record.text === "string") texts.push(record.text);
						if (typeof record.label === "string") texts.push(record.label);
					}
				}
			}
		};
		const walk = (node: UiNode): void => {
			kinds.push(node.kind);
			const props = node.props() as Record<string, unknown>;
			for (const key of ["spans", "label", "detail", "head", "text", "empty"]) collectText(props[key]);
			for (const child of node.children()) walk(child);
		};
		const nodes = resolveChildren(body as never)();
		for (const node of nodes) if (isUiNode(node)) walk(node);
		dispose();
		return { kinds, texts };
	});
}

function result<T>(details: T, text = "ok"): ToolResult<T> {
	return { content: [{ type: "text", text }], details };
}

afterEach(() => setLanguage("en"));

describe("tracking presenter", () => {
	it("renders update_status as structured Now/Next/Blockers/Decisions sections", () => {
		const view = trackingPresenter.result!(
			result(
				{
					op: "update_status" as const,
					path: "/tmp/.zeta/tracking",
					message:
						'Status updated: now="Wiring", next=[Tests], phase="implementation", progress="half", blockers=[]',
					status: {
						phase: "implementation",
						progress: "half",
						now: "Wiring",
						next: ["Tests", "Docs"],
						blockers: ["waiting on review"],
						decisions: ["keep structured details"],
						lastUpdated: "2026-12-18T00:00:00.000Z",
					},
				},
				'Status updated: now="Wiring", next=[Tests], phase="implementation", progress="half", blockers=[]',
			),
			STATE,
			{ op: "update_status", now: "Wiring", next: ["Tests", "Docs"] },
		)!;
		expect(view.head).toMatchObject({ title: "Tracking Update", target: "status" });
		const body = renderBody(view.body);
		expect(body.kinds).toContain("section");
		expect(body.kinds).toContain("list");
		expect(body.texts).toEqual(
			expect.arrayContaining([
				"Phase: implementation · Progress: half",
				"Now",
				"Wiring",
				"Next",
				"Tests",
				"Docs",
				"Blockers",
				"waiting on review",
				"Decisions",
				"keep structured details",
				"Updated: 2026-12-18T00:00:00.000Z",
			]),
		);
		// The raw English tool message is not dumped into the card.
		expect(body.texts.join("\n")).not.toContain("Status updated:");
	});

	it("renders action, todo mirror, plan and index operation details structurally", () => {
		const action = trackingPresenter.result!(
			result({
				op: "log_action" as const,
				path: "/tmp/.zeta/tracking",
				message: "Action logged: read files",
				action: { timestamp: "2026-12-18T00:00:01.000Z", action: "read files", detail: "baseline" },
			}),
			STATE,
			{ op: "log_action", action: "read files", detail: "baseline" },
		)!;
		expect(renderBody(action.body).texts).toEqual(
			expect.arrayContaining(["read files", "baseline", "Updated: 2026-12-18T00:00:01.000Z"]),
		);

		const todo = trackingPresenter.result!(
			result({
				op: "sync_todo" as const,
				path: "/tmp/.zeta/tracking",
				message: 'Todo synced: stage="implement", phases=[investigate → implement]',
				stage: "implement",
				phases: [
					{ name: "investigate", status: "completed" as const },
					{ name: "implement", status: "in_progress" as const },
				],
			}),
			STATE,
			{ op: "sync_todo" },
		)!;
		expect(renderBody(todo.body).texts).toEqual(
			expect.arrayContaining(["Phase: implement", "investigate", "completed", "implement", "in progress"]),
		);

		const plan = trackingPresenter.result!(
			result({
				op: "sync_plan" as const,
				path: "/tmp/.zeta/tracking",
				message: "Plan synced: ship → /tmp/.zeta/tracking/sessions/ship.md",
				planName: "ship",
				planPath: "/tmp/.zeta/tracking/sessions/ship.md",
			}),
			STATE,
			{ op: "sync_plan", plan_path: "/tmp/ship.md" },
		)!;
		expect(renderBody(plan.body).texts).toEqual(
			expect.arrayContaining(["Plan", "ship", "/tmp/.zeta/tracking/sessions/ship.md"]),
		);

		const index = trackingPresenter.result!(
			result({
				op: "update_index" as const,
				path: "/tmp/.zeta/tracking",
				message: "INDEX.md updated",
				indexPath: "/tmp/.zeta/tracking/INDEX.md",
			}),
			STATE,
			{ op: "update_index", content: "# Index\n\n- Now" },
		)!;
		const indexBody = renderBody(index.body);
		expect(indexBody.kinds).toContain("md");
		expect(indexBody.texts).toEqual(
			expect.arrayContaining(["/tmp/.zeta/tracking/INDEX.md", "Index", "# Index\n\n- Now"]),
		);
	});

	it("localizes tracking labels under zh and clears the raw error text on failure", () => {
		setLanguage("zh");
		const view = trackingPresenter.result!(
			result(
				{
					op: "update_status" as const,
					path: "/tmp/.zeta/tracking",
					message: "Status updated",
					status: {
						phase: "实现",
						progress: "一半",
						now: "接线",
						next: ["测试"],
						blockers: [],
						decisions: [],
						lastUpdated: "2026-12-18T00:00:00.000Z",
					},
				},
				"Status updated",
			),
			STATE,
			{ op: "update_status" },
		)!;
		expect(view.head).toMatchObject({ title: "追踪更新", target: "状态" });
		const body = renderBody(view.body);
		expect(body.texts).toEqual(expect.arrayContaining(["阶段: 实现 · 进展: 一半", "当下", "接线", "将要", "测试"]));

		const error = trackingPresenter.result!(
			{ content: [{ type: "text", text: "tracking_update error: boom" }], isError: true },
			STATE,
			{ op: "update_status" },
		)!;
		expect(error.tone).toBe("error");
		expect(error.head).toMatchObject({ title: "追踪更新", target: "状态" });
		expect(renderBody(error.body).texts.join("\n")).toContain("tracking_update error: boom");
	});
});
