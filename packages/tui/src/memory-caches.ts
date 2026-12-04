/**
 * Process-wide memoization caches that can be measured and dropped on memory
 * pressure.
 *
 * Rendering keeps derived, disposable state in bounded LRUs (Markdown blocks,
 * lexed blocks, mermaid art, highlighted code) and the coding agent keeps
 * normalized image payloads. A memory shed must release those bytes without
 * importing every renderer, so each cache registers itself here when its
 * module loads. A process that never loaded a renderer reports no caches and
 * sheds none — the log line never claims a cache it did not actually clear.
 */

/** Entries and bytes one cache retained. */
export interface MemoryCacheRelease {
	readonly name: string;
	readonly entries: number;
	readonly bytes: number;
}

/** A bounded cache's lifecycle hooks. */
export interface MemoryCacheRegistration {
	/** Stable name used in shed logs and stats. */
	readonly name: string;
	/** Current retained state, without clearing. */
	stats(): MemoryCacheRelease;
	/** Drop everything and report what was retained immediately before. */
	reset(): MemoryCacheRelease;
}

const registrations = new Map<string, MemoryCacheRegistration>();

/**
 * Register one cache. Returns an unregister function (useful when a module is
 * loaded more than once by a test runner); registering the same name again
 * replaces the previous hooks.
 */
export function registerMemoryCache(registration: MemoryCacheRegistration): () => void {
	registrations.set(registration.name, registration);
	return () => {
		if (registrations.get(registration.name) === registration) registrations.delete(registration.name);
	};
}

/** Retained state of every loaded cache. */
export function memoryCacheStats(): MemoryCacheRelease[] {
	const stats: MemoryCacheRelease[] = [];
	for (const registration of registrations.values()) {
		try {
			stats.push(registration.stats());
		} catch {
			// A cache that cannot report is not a reason to fail a report.
		}
	}
	return stats;
}

/**
 * Reset every loaded cache and return what each retained before clearing.
 * Callers log only entries with retained state; a loaded-but-empty cache is
 * not reported as released memory.
 */
export function resetMemoryCaches(): MemoryCacheRelease[] {
	const released: MemoryCacheRelease[] = [];
	for (const registration of registrations.values()) {
		try {
			released.push(registration.reset());
		} catch {
			// One cache's failure must not keep the others resident.
		}
	}
	return released;
}
