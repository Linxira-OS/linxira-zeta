/**
 * `/team attach` scope binding (ADR 0123):
 *
 * - a bound session resolves the stored Team owner scope, not its own id/file;
 * - unbinding restores the session-derived scope;
 * - workspace takeover visibility follows the registry's Team admission set.
 */
import { describe, expect, test } from "bun:test";
import * as path from "node:path";
import { VibeSessionRegistry, type VibeOwnerScope, type VibeParentSession } from "../src/vibe/runtime";

function fakeSession(id: string, file: string | null): VibeParentSession {
	return {
		getAgentId: () => "Main",
		getSessionId: () => id,
		getSessionFile: () => file,
		settings: {} as never,
	};
}

describe("Team attach owner scope", () => {
	test("a bound session resolves the stored Team scope until unbound", () => {
		const registry = VibeSessionRegistry.global();
		const current = fakeSession("attach-session-a", "/tmp/a.jsonl");
		const stored: VibeOwnerScope = {
			ownerId: "Main",
			parentSessionId: "crashed-lead",
			parentSessionFile: "/tmp/crashed.jsonl",
		};
		registry.bindOwnerScope(current, stored);
		expect(registry.ownerScope(current)).toEqual(stored);
		registry.unbindOwnerScope(current);
		expect(registry.ownerScope(current)).toEqual({
			ownerId: "Main",
			parentSessionId: "attach-session-a",
			parentSessionFile: path.resolve("/tmp/a.jsonl"),
		});
	});

	test("takeover visibility follows registry activation", () => {
		const registry = VibeSessionRegistry.global();
		const scope: VibeOwnerScope = { ownerId: "Main", parentSessionId: "attach-hold", parentSessionFile: null };
		expect(registry.isTeamScopeActive(scope)).toBe(false);
		registry.activateScope(scope, true);
		expect(registry.isTeamScopeActive(scope)).toBe(true);
		registry.deactivateTeamScope(scope);
		expect(registry.isTeamScopeActive(scope)).toBe(false);
	});
});
