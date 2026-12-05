/**
 * A wait card's job console: a command or eval tile opens its run under the tiles, live while the
 * job runs and as the wait saw it once the job is gone; a task tile or agent row opens its chat.
 */
import { describe, expect, it } from "bun:test";
import { createRoot, isUiNode, type JSXNode, signal, type UiNode } from "@linxiraos/pi-tui";
import type { AgentActivitySnapshot, CoordinationDetails, JobSnapshot } from "../../src/tools/details/wait";
import type { FleetView, JobRun } from "../../src/ui/fleet/types";
import "../../src/ui/tools/wait";
import { ToolCall } from "../../src/ui/transcript/tool-block";

/** Every node under `value` (accessors read, lists flattened), depth first. */
function nodes(value: JSXNode): UiNode[] {
	if (value === undefined || value === null || typeof value === "boolean" || value === "") return [];
	if (Array.isArray(value)) return value.flatMap(item => nodes(item as JSXNode));
	if (typeof value === "function") return nodes(value());
	if (!isUiNode(value)) return [];
	return [value, ...value.children().flatMap(child => nodes(child))];
}

function propsOf(node: UiNode): Readonly<Record<string, unknown>> {
	return node.props();
}

function byRole(value: JSXNode, role: string): UiNode[] {
	return nodes(value).filter(node => propsOf(node).role === role);
}

function texts(value: JSXNode, role: string): string[] {
	return byRole(value, role).map(node => {
		const props = propsOf(node);
		if (typeof props.text === "string") return props.text;
		const spans = props.spans;
		return Array.isArray(spans)
			? spans.map(span => (typeof span === "object" && span !== null && "t" in span ? String(span.t) : "")).join("")
			: "";
	});
}

/** The click act of a node. */
function act(node: UiNode | undefined): string | undefined {
	const actions = node && propsOf(node).actions;
	if (typeof actions !== "object" || actions === null || !("click" in actions)) return undefined;
	return typeof actions.click === "string" ? actions.click : undefined;
}

/** The job a tile node draws (its terminal look's `tile`). */
function tileId(node: UiNode): string | undefined {
	const term = propsOf(node).term;
	if (typeof term !== "object" || term === null || !("tile" in term)) return undefined;
	const tile = term.tile;
	return typeof tile === "object" && tile !== null && "id" in tile && typeof tile.id === "string"
		? tile.id
		: undefined;
}

/** Click `node` as Tern does: its action event goes to the node's own handler. */
function click(node: UiNode): void {
	const name = act(node)!;
	node.handlers.onAction?.(name, { type: "action", key: "", act: name, mods: [] });
}

function snapshot(
	id: string,
	type: JobSnapshot["type"],
	status: JobSnapshot["status"],
	extra: Partial<JobSnapshot> = {},
): JobSnapshot {
	return { id, type, status, label: id, durationMs: 5_000, ...extra };
}

function waitCall(jobs: JobSnapshot[], agents: AgentActivitySnapshot[] = []): ToolCall {
	const call = new ToolCall({ id: "wait-1", name: "wait", args: {} });
	const details: CoordinationDetails = { op: "wait", jobs, agents };
	call.updateResult({ content: [{ type: "text", text: "" }], details }, false);
	return call;
}

describe("wait card console", () => {
	it("opens a settled job's output under its tile, closes it again, and falls back to the wait snapshot", () => {
		const call = waitCall([
			snapshot("bg_1", "bash", "completed", {
				label: "cargo test",
				resultText: "test result: ok",
				exitCode: 0,
			}),
			snapshot("bg_2", "bash", "running", { label: "cargo build" }),
		]);
		createRoot(dispose => {
			const tile = (id: string) => byRole(call.view()?.body, "zeta.job.tile").find(node => tileId(node) === id)!;
			const output = () => texts(call.view()?.body, "zeta.wait.output");

			expect(output()).toEqual([]);
			click(tile("bg_1"));
			expect(output()).toEqual(["test result: ok"]);
			expect(propsOf(tile("bg_1")).mark).toBe("pick");
			expect(texts(call.view()?.body, "zeta.wait.command")).toEqual(["cargo test"]);

			// Any tile's console shows; a task never gets a shell console.
			click(tile("bg_1"));
			expect(output()).toEqual([]);
			dispose();
		});
	});

	it("follows a running job's tail and shows a failure's error with its exit code", () => {
		const run = signal<JobRun>({ status: "running", output: "compiling 3/9", durationMs: 5_000 });
		const fleet: FleetView = {
			job: id => (id === "bg_2" ? run() : undefined),
			status: () => undefined,
			thread: () => undefined,
			marks: () => undefined,
			openMention: () => {},
		};
		const call = waitCall([
			snapshot("bg_2", "bash", "running", { label: "cargo build" }),
			snapshot("bg_3", "bash", "failed", {
				label: "cargo test",
				errorText: "error[E0425]: cannot find value",
				exitCode: 7,
				durationMs: 9_000,
			}),
		]);
		call.setRenderContext({ fleet });
		createRoot(dispose => {
			const tile = (id: string) => byRole(call.view()?.body, "zeta.job.tile").find(node => tileId(node) === id)!;
			const output = () => texts(call.view()?.body, "zeta.wait.output");
			const states = () => texts(call.view()?.body, "zeta.run.state");

			click(tile("bg_2"));
			expect(output()).toEqual(["compiling 3/9"]);
			expect(states()).toEqual(["Running"]);
			run.set({ status: "running", output: "compiling 3/9\ncompiling 9/9", durationMs: 8_000 });
			expect(output()).toEqual(["compiling 3/9\ncompiling 9/9"]);

			click(tile("bg_3"));
			expect(output()).toEqual(["error[E0425]: cannot find value"]);
			expect(states()).toEqual(["exit 7"]);
			dispose();
		});
	});

	it("opens a task tile's chat and an agent row's chat, not a console", () => {
		const call = waitCall(
			[
				snapshot("Charts-2", "task", "running", { agentUrlId: "Charts" }),
				snapshot("bg_1", "bash", "completed"),
			],
			[{ id: "Scout", ageMs: 1_000, live: true }],
		);
		createRoot(dispose => {
			const tile = (id: string) => byRole(call.view()?.body, "zeta.job.tile").find(node => tileId(node) === id)!;
			expect(act(tile("Charts-2"))).toBe("fleet.open=Charts");
			expect(tile("Charts-2").handlers.onAction).toBeUndefined();
			expect(byRole(call.view()?.body, "zeta.wait.agent").map(act)).toEqual(["fleet.open=Scout"]);
			expect(texts(call.view()?.body, "zeta.wait.output")).toEqual([]);
			dispose();
		});
	});
});
