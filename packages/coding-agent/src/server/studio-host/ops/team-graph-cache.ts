/**
 * Versioned cache for `team.graph.get`.
 *
 * Polling the graph every couple of seconds must not rebuild snapshots, session
 * cwds and the node/edge projection when nothing changed. The Host derives a
 * cheap version from room sequences and registry facts, then reuses the last
 * projected model for the same version. A caller that echoes the previous
 * version receives an `unchanged` stub instead of the full payload.
 */
export type TeamGraphCacheLookup<T> = T | "unchanged" | undefined;

export class TeamGraphVersionCache<T> {
	readonly #entries = new Map<string, { version: string; model: T }>();

	constructor(private readonly maxEntries = 32) {}

	lookup(key: string, version: string, sinceVersion: string | undefined): TeamGraphCacheLookup<T> {
		const entry = this.#entries.get(key);
		if (entry === undefined || entry.version !== version) return undefined;
		if (sinceVersion !== undefined && sinceVersion === version) return "unchanged";
		return entry.model;
	}

	store(key: string, version: string, model: T): void {
		// Refresh insertion order so the oldest query key is the eviction target.
		this.#entries.delete(key);
		this.#entries.set(key, { version, model });
		while (this.#entries.size > this.maxEntries) {
			const oldest = this.#entries.keys().next().value;
			if (oldest === undefined) break;
			this.#entries.delete(oldest);
		}
	}

	clear(): void {
		this.#entries.clear();
	}

	get size(): number {
		return this.#entries.size;
	}
}
