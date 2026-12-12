import { describe, expect, test } from "bun:test";
import { lifecycleFromRow } from "../src/backend/subagent-mirror";
import type { ObservableSession } from "../src/task/session-observer-registry";
import { subagentEntries } from "../src/ui/dock/subagents";

function row(status: "running" | "idle" | "parked" | "aborted") {
	return {
		id: "Worker",
		status,
		agent: "task",
		index: 0,
		detached: true,
	};
}

describe("backend subagent mirror", () => {
	test("keeps idle and parked agents listed but reports their activity", () => {
		expect(lifecycleFromRow(row("running"))).toMatchObject({ status: "started", activity: "running" });
		expect(lifecycleFromRow(row("idle"))).toMatchObject({ status: "started", activity: "idle" });
		expect(lifecycleFromRow(row("parked"))).toMatchObject({ status: "started", activity: "parked" });
		expect(lifecycleFromRow(row("aborted"))).not.toHaveProperty("activity");
	});

	test("carries activity into the subagent HUD entry", () => {
		const sessions: ObservableSession[] = [
			{ id: "running", kind: "subagent", label: "running", status: "active", activity: "running", lastUpdate: 1 },
			{ id: "idle", kind: "subagent", label: "idle", status: "active", activity: "idle", lastUpdate: 1 },
			{ id: "parked", kind: "subagent", label: "parked", status: "active", activity: "parked", lastUpdate: 1 },
		];
		expect(subagentEntries(sessions).map(entry => [entry.id, entry.activity])).toEqual([
			["running", "running"],
			["idle", "idle"],
			["parked", "parked"],
		]);
	});
});
