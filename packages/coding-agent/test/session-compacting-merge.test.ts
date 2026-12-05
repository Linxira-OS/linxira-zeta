/**
 * Every `session.compacting` handler contributes to the compaction request:
 * context lines accumulate in delivery order, and a later handler only
 * overrides a prompt it explicitly sets. Both extension and hook runners share
 * the merge, so both are exercised here.
 */

import { describe, expect, it, vi } from "bun:test";
import type { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { ExtensionRuntime } from "@linxiraos/zeta/extensibility/extensions/loader";
import { ExtensionRunner } from "@linxiraos/zeta/extensibility/extensions/runner";
import type {
	Extension,
	ExtensionContext,
	SessionCompactingEvent,
	SessionCompactingResult,
} from "@linxiraos/zeta/extensibility/extensions/types";
import type { LoadedHook } from "@linxiraos/zeta/extensibility/hooks/loader";
import { HookRunner } from "@linxiraos/zeta/extensibility/hooks/runner";
import type { SessionManager } from "@linxiraos/zeta/session/session-manager";

const EVENT: SessionCompactingEvent = { type: "session.compacting", sessionId: "test-session", messages: [] };

function extensionWith(results: SessionCompactingResult[]): Extension {
	return {
		path: "test-extension.ts",
		resolvedPath: "/test/test-extension.ts",
		handlers: new Map([["session.compacting", results.map(result => async () => result)]]),
		tools: new Map(),
		assistantThinkingRenderers: [],
		assistantTextRenderers: [],
		transcriptPresenters: [],
		linkSchemes: [],
		fileWriteFallbackHandlers: [],
		fileDeleteFallbackHandlers: [],
		messageRenderers: new Map(),
		composerShapes: new Map(),
		commands: new Map(),
		flags: new Map(),
		shortcuts: new Map(),
	};
}

function hookWith(results: SessionCompactingResult[]): LoadedHook {
	return {
		path: "test-hook.ts",
		resolvedPath: "/test/test-hook.ts",
		handlers: new Map([["session.compacting", results.map(result => async () => result)]]),
		messageRenderers: new Map(),
		commands: new Map(),
		setSendMessageHandler: () => {},
		setAppendEntryHandler: () => {},
	};
}

async function runExtensions(results: SessionCompactingResult[]): Promise<SessionCompactingResult | undefined> {
	const runner = new ExtensionRunner(
		[extensionWith(results)],
		new ExtensionRuntime(),
		"/test",
		{} as SessionManager,
		{} as ModelRegistry,
	);
	// The merge needs no session context; skip building the full ExtensionContext.
	// `ui` must be an object: the runner reads one property before replacing it.
	vi.spyOn(runner, "createContext").mockReturnValue({ ui: {} } as ExtensionContext);
	return runner.emit(EVENT);
}

async function runHooks(results: SessionCompactingResult[]): Promise<SessionCompactingResult | undefined> {
	const runner = new HookRunner([hookWith(results)], "/test", {} as SessionManager, {} as ModelRegistry);
	return (await runner.emit(EVENT)) as SessionCompactingResult | undefined;
}

const runners = [
	["ExtensionRunner", runExtensions],
	["HookRunner", runHooks],
] as const;

describe.each(runners)("%s session.compacting results", (_name, run) => {
	it("concatenates context, merges preserveData, and keeps the last explicit prompt", async () => {
		const result = await run([
			{ context: ["a"], preserveData: { a: 1, shared: "first" }, prompt: "first" },
			{ context: ["b"], preserveData: { b: 2, shared: "second" }, prompt: "second" },
		]);

		expect(result).toEqual({
			context: ["a", "b"],
			preserveData: { a: 1, shared: "second", b: 2 },
			prompt: "second",
		});
	});

	it("does not let a later handler erase an earlier prompt or preserved data by omission", async () => {
		const result = await run([
			{ context: ["a"], preserveData: { a: 1 }, prompt: "first" },
			{ context: ["b"], preserveData: undefined, prompt: undefined },
		]);

		expect(result).toEqual({ context: ["a", "b"], preserveData: { a: 1 }, prompt: "first" });
	});
});
