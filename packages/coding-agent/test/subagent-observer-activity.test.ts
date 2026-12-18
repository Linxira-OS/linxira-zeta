import { describe, expect, test } from "bun:test";
import { SessionObserverRegistry, type SubagentLifecyclePayload } from "../src/task/session-observer-registry";
import { subagentEntries } from "../src/ui/dock/subagents";

function fakeBus(): {
	readonly on: (channel: string, listener: (data: unknown) => void) => () => void;
	readonly emit: (channel: string, data: unknown) => void;
} {
	const listeners = new Map<string, Set<(data: unknown) => void>>();
	return {
		on(channel, listener) {
			let set = listeners.get(channel);
			if (!set) {
				set = new Set();
				listeners.set(channel, set);
			}
			set.add(listener);
			return () => set.delete(listener);
		},
		emit(channel, data) {
			for (const listener of listeners.get(channel) ?? []) listener(data);
		},
	};
}

function started(activity?: SubagentLifecyclePayload["activity"]): SubagentLifecyclePayload {
	return {
		id: "WorkerA",
		agent: "sonic",
		agentSource: "bundled",
		description: "assignment",
		status: "started",
		index: 0,
		detached: true,
		...(activity ? { activity } : {}),
	};
}

describe("subagent observer activity", () => {
	test("a new started frame resets a stale idle activity to running", () => {
		const bus = fakeBus();
		const registry = new SessionObserverRegistry();
		registry.subscribeToEventBus(bus, bus);
		bus.emit("task:subagent:lifecycle", started("idle"));
		expect(registry.getSession("WorkerA")?.activity).toBe("idle");
		expect(subagentEntries(registry.getSessions())).toHaveLength(0);

		bus.emit("task:subagent:lifecycle", started());
		expect(registry.getSession("WorkerA")?.activity).toBe("running");
		expect(subagentEntries(registry.getSessions()).map(entry => entry.id)).toEqual(["WorkerA"]);
	});
});
