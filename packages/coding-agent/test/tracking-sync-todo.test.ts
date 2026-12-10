import { describe, expect, it } from "bun:test";
import { TrackingTool, todoTrackingMirror } from "../src/tools/tracking";
import type { ToolSession } from "../src/tools/registry";

const phases = [
	{ name: "investigate", tasks: [{ content: "read", status: "completed" as const }] },
	{
		name: "implement",
		tasks: [
			{ content: "patch", status: "in_progress" as const },
			{ content: "test", status: "pending" as const },
		],
	},
	{ name: "verify", tasks: [{ content: "run", status: "pending" as const }] },
];

describe("tracking sync_todo", () => {
	it("derives stage and statuses from the session todo", () => {
		const mirror = todoTrackingMirror(phases);
		expect(mirror.currentPhase).toBe("implement");
		expect(mirror.phases).toEqual([
			{ name: "investigate", status: "completed" },
			{ name: "implement", status: "in_progress" },
			{ name: "verify", status: "pending" },
		]);
	});

	it("refuses to invent phases when no todo exists", () => {
		expect(() => todoTrackingMirror([])).toThrow(/active todo list/);
	});

	it("returns an error result for sync_todo without a todo list", async () => {
		const session = {
			cwd: process.cwd(),
			getSessionId: () => "test-session",
			getTodoPhases: () => [],
		} as unknown as ToolSession;
		const result = await new TrackingTool(session).execute("call", { op: "sync_todo" } as never);
		expect(result.isError).toBe(true);
		expect(result.content[0]).toMatchObject({ type: "text" });
		expect((result.content[0] as { text: string }).text).toContain("requires an active todo list");
	});
});
