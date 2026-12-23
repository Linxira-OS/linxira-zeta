/**
 * Live session-scoped plugin activation overrides.
 *
 * A session may enable or disable an installed plugin independently of the
 * persisted all-sessions (user/project) registry state. The scope is supplied
 * through AsyncLocalStorage while discovery/loading runs and is also carried on
 * AgentSession/ToolSession so tools and UI can read and mutate it in place.
 */
import { AsyncLocalStorage } from "node:async_hooks";

/** Normalize and dedupe plugin identifiers used as override keys. */
export function sessionPluginKeys(...keys: ReadonlyArray<string | undefined>): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const raw of keys) {
		if (raw === undefined) continue;
		const key = raw.trim();
		if (key === "" || seen.has(key)) continue;
		seen.add(key);
		out.push(key);
	}
	return out;
}

export interface SessionPluginScope {
	/** Opaque identifier of the live session scope. */
	readonly id: string;
	/** Monotonic override revision; part of loader/discovery cache keys. */
	readonly revision: number;
	/** Session-only enablement override for the first matching key, if any. */
	getOverride(keys: readonly string[]): boolean | undefined;
	/** Set or clear (undefined) session-only enablement for every supplied key. */
	setOverride(keys: readonly string[], enabled: boolean | undefined): void;
	/** Effective state: session override when present, otherwise the persisted base state. */
	getEnabled(keys: readonly string[], baseEnabled: boolean): boolean;
	/** Snapshot for diagnostics/tests. */
	snapshot(): Readonly<Record<string, boolean>>;
	clear(): void;
}

class LiveSessionPluginScope implements SessionPluginScope {
	readonly id: string = crypto.randomUUID();
	readonly #overrides = new Map<string, boolean>();
	#revision = 0;

	get revision(): number {
		return this.#revision;
	}

	getOverride(keys: readonly string[]): boolean | undefined {
		for (const key of keys) {
			const value = this.#overrides.get(key);
			if (value !== undefined) return value;
		}
		return undefined;
	}

	setOverride(keys: readonly string[], enabled: boolean | undefined): void {
		for (const key of keys) {
			if (enabled === undefined) this.#overrides.delete(key);
			else this.#overrides.set(key, enabled);
		}
		this.#revision++;
	}

	getEnabled(keys: readonly string[], baseEnabled: boolean): boolean {
		return this.getOverride(keys) ?? baseEnabled;
	}

	snapshot(): Readonly<Record<string, boolean>> {
		return Object.fromEntries(this.#overrides);
	}

	clear(): void {
		this.#overrides.clear();
		this.#revision++;
	}
}

export function createSessionPluginScope(): SessionPluginScope {
	return new LiveSessionPluginScope();
}

/** Cache discriminator for results that depend on live session overrides. */
export function sessionPluginScopeCacheKey(scope?: SessionPluginScope | null): string {
	return scope ? `${scope.id}:${scope.revision}` : "";
}

const storage = new AsyncLocalStorage<SessionPluginScope>();

/** The active live-session plugin scope, when discovery/tools run inside one. */
export function activeSessionPluginScope(): SessionPluginScope | undefined {
	return storage.getStore();
}

/** Run `callback` with `scope` active for plugin discovery and nested async work. */
export function runWithSessionPluginScope<T>(scope: SessionPluginScope, callback: () => T): T {
	return storage.run(scope, callback);
}
