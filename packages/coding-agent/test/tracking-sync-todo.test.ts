import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { getAgentDir, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { readTrackingTemporalSnapshot, TrackingTool, todoTrackingMirror } from "../src/tools/tracking";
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

	describe("temporal window", () => {
		let tempDir: TempDir;
		let originalAgentDir: string;

		beforeEach(() => {
			tempDir = TempDir.createSync("@pi-tracking-temporal-");
			originalAgentDir = getAgentDir();
			setAgentDir(path.join(tempDir.path(), "agent"));
		});

		afterEach(async () => {
			setAgentDir(originalAgentDir);
			await tempDir.remove().catch(() => {});
		});

		it("persists now/next and reads them with recent past actions", async () => {
			const cwd = tempDir.path();
			const session = {
				cwd,
				getSessionId: () => "test-session",
			} as unknown as ToolSession;
			const tool = new TrackingTool(session);

			const update = await tool.execute("call", {
				op: "update_status",
				now: "Wiring the temporal ledger",
				next: ["Write regression tests", "Update docs"],
			} as never);
			expect(update.isError).not.toBe(true);
			expect(update.details?.status?.now).toBe("Wiring the temporal ledger");
			expect(update.details?.status?.next).toEqual(["Write regression tests", "Update docs"]);
			const logged = await tool.execute("call2", {
				op: "log_action",
				action: "read tracking files",
				detail: "checked the baseline documents",
			} as never);
			expect(logged.isError).not.toBe(true);
			expect(logged.details?.action).toMatchObject({
				action: "read tracking files",
				detail: "checked the baseline documents",
			});

			const snapshot = await readTrackingTemporalSnapshot(cwd);
			expect(snapshot.now).toBe("Wiring the temporal ledger");
			expect(snapshot.next).toEqual(["Write regression tests", "Update docs"]);
			expect(snapshot.past.join("\n")).toContain("read tracking files");
			expect(snapshot.past.join("\n")).toContain("checked the baseline documents");

			const parsedStatus: unknown = await Bun.file(path.join(cwd, ".zeta", "tracking", "status.json")).json();
			if (!parsedStatus || typeof parsedStatus !== "object") throw new Error("status.json must be an object");
			expect("now" in parsedStatus ? parsedStatus.now : undefined).toBe("Wiring the temporal ledger");
			expect("next" in parsedStatus ? parsedStatus.next : undefined).toEqual([
				"Write regression tests",
				"Update docs",
			]);
		});
	});
});
