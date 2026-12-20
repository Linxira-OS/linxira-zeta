/**
 * Multi-root process: the badge, HUD count, and tray must only show the open
 * session's subagents even though the process-global registry keeps earlier
 * roots' refs. A collab guest's mirrored host roster stays unfiltered.
 */
import { describe, expect, it } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import {
	getInspectableSubagentCount,
	getRunningSubagentBadgeAgentIds,
	getRunningSubagentBadgeView,
	isSubagentRefInScope,
} from "@linxiraos/zeta/modes/view-model/overlays/running-subagent-badge";
import { buildTrayItems, collectTrayInput, TrayMemory } from "@linxiraos/zeta/modes/tray";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";

describe("running subagent badge/tray session scope", () => {
	it("filters multi-root refs by root transcript and observed file-less agents", () => {
		using tmp = TempDir.createSync("@omp-badge-scope-");
		const rootA = path.join(tmp.path(), "a", "main.jsonl");
		const rootB = path.join(tmp.path(), "b", "main.jsonl");
		const registry = new AgentRegistry();
		registry.registerRoot({
			displayName: "Main A",
			kind: "main",
			session: null,
			sessionFile: rootA,
			sessionId: "root-a",
		});
		registry.registerRoot({
			displayName: "Main B",
			kind: "main",
			session: null,
			sessionFile: rootB,
			sessionId: "root-b",
		});
		registry.register({
			id: "LocalRunning",
			displayName: "LocalRunning",
			kind: "sub",
			parentId: "Main",
			session: null,
			sessionFile: path.join(tmp.path(), "a", "main", "LocalRunning.jsonl"),
			status: "running",
		});
		registry.register({
			id: "LocalParked",
			displayName: "LocalParked",
			kind: "sub",
			parentId: "Main",
			session: null,
			sessionFile: path.join(tmp.path(), "a", "main", "LocalParked.jsonl"),
			status: "parked",
		});
		registry.register({
			id: "ForeignRunning",
			displayName: "ForeignRunning",
			kind: "sub",
			parentId: "root-b",
			session: null,
			sessionFile: path.join(tmp.path(), "b", "main", "ForeignRunning.jsonl"),
			status: "running",
		});
		registry.register({
			id: "ForeignParked",
			displayName: "ForeignParked",
			kind: "sub",
			parentId: "root-b",
			session: null,
			sessionFile: path.join(tmp.path(), "b", "main", "ForeignParked.jsonl"),
			status: "parked",
		});
		registry.register({
			id: "ObservedLocal",
			displayName: "ObservedLocal",
			kind: "sub",
			parentId: "OtherRoot",
			session: null,
			sessionFile: null,
			status: "running",
		});
		registry.register({
			id: "LocalFileless",
			displayName: "LocalFileless",
			kind: "sub",
			parentId: "Main",
			session: null,
			sessionFile: null,
			status: "running",
		});
		registry.register({
			id: "UnobservedFileless",
			displayName: "UnobservedFileless",
			kind: "sub",
			parentId: "root-b",
			session: null,
			sessionFile: null,
			status: "running",
		});
		const observers = {
			getSession: (id: string) =>
				id === "ObservedLocal" ? ({ id, kind: "subagent", label: id } as never) : undefined,
		};
		const scope = {
			rootSessionFile: rootA,
			rootAgentId: "Main",
			observers,
			getRef: (id: string) => registry.get(id),
		};

		expect(getRunningSubagentBadgeAgentIds(registry, scope)).toEqual([
			"LocalRunning",
			"ObservedLocal",
			"LocalFileless",
		]);
		expect(getInspectableSubagentCount(registry, scope)).toBe(4);
		expect(getRunningSubagentBadgeAgentIds(registry, rootA)).toEqual(["LocalRunning", "LocalFileless"]);
		expect(getRunningSubagentBadgeAgentIds(registry, rootA, observers)).toEqual([
			"LocalRunning",
			"ObservedLocal",
			"LocalFileless",
		]);
		expect(getInspectableSubagentCount(registry, rootA)).toBe(3);
		expect(isSubagentRefInScope(registry.get("ForeignRunning")!, scope)).toBe(false);
		expect(isSubagentRefInScope(registry.get("ForeignParked")!, scope)).toBe(false);
		expect(isSubagentRefInScope(registry.get("UnobservedFileless")!, scope)).toBe(false);
		expect(isSubagentRefInScope(registry.get("ObservedLocal")!, scope)).toBe(true);
		expect(isSubagentRefInScope(registry.get("LocalFileless")!, scope)).toBe(true);

		// A guest mirror (host transcript paths outside the local root) is unfiltered.
		const mirror = new AgentRegistry();
		mirror.register({
			id: "HostSub",
			displayName: "HostSub",
			kind: "sub",
			parentId: "Main",
			session: null,
			sessionFile: path.join(tmp.path(), "host-root", "HostSub.jsonl"),
			status: "running",
		});
		const view = getRunningSubagentBadgeView({ agentRegistry: mirror }, registry, scope);
		expect(view.registry).toBe(mirror);
		expect(view.scope).toEqual({});
		expect(getRunningSubagentBadgeAgentIds(view.registry, view.scope)).toEqual(["HostSub"]);

		const trayInput = collectTrayInput({
			observers: { getSessions: () => [] },
			refs: registry.list().filter(ref => isSubagentRefInScope(ref, scope)),
			manager: undefined,
			snapshot: () => null,
			irc: undefined,
			showAgents: true,
			canFocus: true,
			reviving: new Set(),
		});
		const build = buildTrayItems(trayInput, new TrayMemory());
		const refs = build.items.flatMap(item =>
			item.item === "agent" ? [item.ref] : item.item === "done" ? item.entries.map(entry => entry.id) : [],
		);
		expect(refs).toContain("LocalRunning");
		expect(refs).toContain("ObservedLocal");
		expect(refs).toContain("LocalFileless");
		expect(refs).not.toContain("ForeignRunning");
		expect(refs).not.toContain("ForeignParked");
		expect(refs).not.toContain("UnobservedFileless");
	});
});
