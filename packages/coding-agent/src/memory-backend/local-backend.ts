import {
	buildMemoryToolDeveloperInstructions,
	clearMemoryData,
	clearMemoryToolDeveloperInstructionsCache,
	enqueueLocalMemory,
	learnMemoryWindow,
	saveLearnedLesson,
	startMemoryStartupTask,
} from "../memories";
import {
	memoryScopeBindingForOperation,
	memoryScopeStorageKey,
	memoryScopeStorageKeys,
	resolveWriteScope,
} from "./scopes";
import type { MemoryBackend } from "./types";

/**
 * Wraps the existing `memories/` module as a `MemoryBackend`.
 *
 * The rollout-summarisation pipeline (rollouts → SQLite → memory_summary.md) is
 * delegated unchanged. On top of it, `save()` persists `learn`-tool lessons to
 * `learned.md` (so `status()` reports `writable: true`); structured search is
 * still unavailable.
 */
export const localBackend: MemoryBackend = {
	id: "local",
	start(options) {
		startMemoryStartupTask(options);
	},
	learnWindow: learnMemoryWindow,
	async buildDeveloperInstructions(agentDir, cwd, settings, session) {
		return buildMemoryToolDeveloperInstructions(agentDir, cwd, settings, session);
	},
	async clear(agentDir, cwd, session) {
		clearMemoryToolDeveloperInstructionsCache(session);
		const binding = memoryScopeBindingForOperation(session ? { session } : undefined);
		for (const key of memoryScopeStorageKeys(binding, binding.read)) {
			await clearMemoryData(agentDir, cwd, key);
		}
	},
	async enqueue(agentDir, cwd, session) {
		await enqueueLocalMemory(agentDir, cwd, session);
	},
	async save(context, input) {
		const binding = memoryScopeBindingForOperation(context);
		const target = resolveWriteScope(binding, context.writeTarget);
		return saveLearnedLesson(context.agentDir, context.cwd, input, memoryScopeStorageKey(binding, target));
	},
	async status() {
		return {
			backend: "local" as const,
			active: true,
			writable: true,
			searchable: false,
			message:
				"Local rollout-summary memory is active; lessons from the `learn` tool are saved to learned.md. Structured search is not available.",
		};
	},
};
