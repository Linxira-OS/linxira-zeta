/**
 * Dual-scope memory contract for IM runtimes (ADR-0114).
 *
 * `resolveImMemoryScopes` produces the logical keys. This module turns them
 * into the storage-independent read set and explicit write target every memory
 * backend consumes, while keeping a single namespace session (personal or
 * legacy) fully compatible:
 *
 * - legacy single-namespace session: read/write = [{ kind: "namespace", key }];
 * - scoped IM session: read = [persona, conversation] in that order, write =
 *   conversation, promotion = persona.
 *
 * Storage mapping is deliberately owned by the backends through
 * {@link memoryScopeStorageKey}. Scope keys are identifiers, not paths and not
 * `memoryNamespace` values. A scoped conversation that already carries a legacy
 * per-binding namespace (the pre-scope `memoryNamespace`) keeps using that
 * namespace as its conversation storage key, so existing data stays readable
 * and writable without a copy migration; a brand-new binding without a legacy
 * namespace uses the scope key itself. The persona scope always uses its own
 * `im-persona:...` key.
 */
import type { ImMemoryScopeKind, ImMemoryScopes } from "../agent-profile/scopes";

export type MemoryScopeKind = ImMemoryScopeKind | "namespace";

export interface MemoryScopeRef {
	readonly kind: MemoryScopeKind;
	readonly key: string;
}

/** Resolved read set and explicit write targets for one session or operation. */
export interface MemoryScopeBinding {
	/** Ordered read set: persona then current conversation, or one legacy namespace. */
	readonly read: readonly MemoryScopeRef[];
	/** Ordinary-turn write target: the current conversation (or legacy namespace). */
	readonly write: MemoryScopeRef;
	/** Explicit promotion target: the shared persona scope. Absent on legacy sessions. */
	readonly promotion?: MemoryScopeRef;
	/** The pre-scope per-binding namespace, when present; also the conversation storage alias. */
	readonly legacyNamespace?: string;
	/** True when the dual-scope contract is active. */
	readonly scoped: boolean;
}

/** The session-manager surface scope resolution reads. */
export interface MemoryScopeSessionLike {
	sessionManager?: {
		getMemoryNamespace?: () => string | undefined;
		getMemoryScopes?: () => ImMemoryScopes | undefined;
	};
}

/** Legacy single-namespace binding; an empty key means the historical project/cwd scope. */
export function legacyMemoryScopeBinding(namespace?: string): MemoryScopeBinding {
	const trimmed = namespace?.trim();
	const scope: MemoryScopeRef = { kind: "namespace", key: trimmed ?? "" };
	return {
		scoped: false,
		read: [scope],
		write: scope,
		...(trimmed ? { legacyNamespace: trimmed } : {}),
	};
}

export function memoryScopeRefEquals(a: MemoryScopeRef | undefined, b: MemoryScopeRef | undefined): boolean {
	return a !== undefined && b !== undefined && a.kind === b.kind && a.key === b.key;
}

/**
 * Reject read/write sets that would break the privacy boundary. In particular a
 * group turn may never read a private DM scope, and persona promotion may never
 * be mixed into the ordinary read set as another conversation.
 */
export function assertValidMemoryScopeBinding(binding: MemoryScopeBinding): void {
	if (!binding.scoped) {
		if (binding.read.length !== 1 || !memoryScopeRefEquals(binding.read[0]!, binding.write)) {
			throw new Error("Legacy memory scope binding must read and write exactly one namespace scope");
		}
		if (binding.write.kind !== "namespace") {
			throw new Error("Legacy memory scope binding must use a namespace scope");
		}
		return;
	}
	if (binding.read.length !== 2) {
		throw new Error("IM memory scope binding must read exactly two scopes: persona then conversation");
	}
	const [persona, conversation] = binding.read;
	if (persona.kind !== "persona") throw new Error("IM memory read set must start with the persona scope");
	if (conversation.kind !== "conversation" && conversation.kind !== "private-dm") {
		throw new Error("IM memory read set must end with the current conversation scope");
	}
	if (!memoryScopeRefEquals(conversation, binding.write)) {
		throw new Error("IM memory write target must be the current conversation scope");
	}
	if (!binding.promotion || !memoryScopeRefEquals(binding.promotion, persona)) {
		throw new Error("IM memory promotion target must be the persona scope");
	}
	if (conversation.kind === "private-dm") {
		if (!conversation.key.startsWith("im-dm:")) {
			throw new Error("Private DM scope key must start with im-dm:");
		}
		if (!persona.key.startsWith("im-persona:")) {
			throw new Error("Persona scope key must start with im-persona:");
		}
	} else {
		if (conversation.key.startsWith("im-dm:")) {
			throw new Error("A group/conversation scope cannot use an im-dm: key");
		}
		if (!conversation.key.startsWith("im-conversation:")) {
			throw new Error("Conversation scope key must start with im-conversation:");
		}
		if (persona.key.startsWith("im-dm:") || persona.key.startsWith("im-conversation:")) {
			throw new Error("Persona scope key cannot alias a conversation or DM scope");
		}
	}
	if (binding.read.some(scope => scope.kind === "private-dm") && conversation.kind !== "private-dm") {
		throw new Error("A group/conversation read set may never include a private DM scope");
	}
}

/** Build the dual-scope contract from resolved IM scopes and the preserved legacy namespace. */
export function memoryScopeBindingFromImScopes(scopes: ImMemoryScopes, legacyNamespace?: string): MemoryScopeBinding {
	const read: MemoryScopeRef[] = scopes.read.map(scope => ({ kind: scope.kind, key: scope.key }));
	const write: MemoryScopeRef = { kind: scopes.write.kind, key: scopes.write.key };
	const promotion: MemoryScopeRef = { kind: scopes.persona.kind, key: scopes.persona.key };
	const trimmed = legacyNamespace?.trim();
	const binding: MemoryScopeBinding = {
		scoped: true,
		read,
		write,
		promotion,
		...(trimmed ? { legacyNamespace: trimmed } : {}),
	};
	assertValidMemoryScopeBinding(binding);
	return binding;
}

/** Resolve the effective scope binding from a session's persisted header values. */
export function sessionMemoryScopeBinding(session: MemoryScopeSessionLike | undefined): MemoryScopeBinding {
	const manager = session?.sessionManager;
	const namespace = manager?.getMemoryNamespace?.();
	const scopes = manager?.getMemoryScopes?.();
	if (scopes) return memoryScopeBindingFromImScopes(scopes, namespace);
	return legacyMemoryScopeBinding(namespace);
}

export interface MemoryScopeOperationLike {
	readonly session?: MemoryScopeSessionLike;
	readonly memoryScopes?: MemoryScopeBinding;
}

/**
 * Binding for a backend operation: an explicit binding wins, otherwise it is
 * derived from the operation's session. Legacy sessions yield one namespace scope.
 */
export function memoryScopeBindingForOperation(context: MemoryScopeOperationLike | undefined): MemoryScopeBinding {
	if (context?.memoryScopes) {
		assertValidMemoryScopeBinding(context.memoryScopes);
		return context.memoryScopes;
	}
	return sessionMemoryScopeBinding(context?.session);
}

/**
 * Backend storage identifier for one scope. Returns `undefined` for the legacy
 * project/cwd scope (empty namespace key). This is the only place that maps a
 * logical scope to the key backends already know how to encode into paths and
 * banks.
 */
export function memoryScopeStorageKey(binding: MemoryScopeBinding, scope: MemoryScopeRef): string | undefined {
	if (scope.kind === "namespace") {
		const trimmed = scope.key.trim();
		return trimmed.length > 0 ? trimmed : undefined;
	}
	if (binding.scoped && scope.kind !== "persona") {
		const legacy = binding.legacyNamespace?.trim();
		if (legacy) return legacy;
	}
	return scope.key;
}

/** Ordered, de-duplicated storage keys for a list of scopes. */
export function memoryScopeStorageKeys(
	binding: MemoryScopeBinding,
	scopes: readonly MemoryScopeRef[],
): Array<string | undefined> {
	const seen = new Set<string>();
	const keys: Array<string | undefined> = [];
	for (const scope of scopes) {
		const key = memoryScopeStorageKey(binding, scope);
		const dedupe = key ?? "\u0000project";
		if (seen.has(dedupe)) continue;
		seen.add(dedupe);
		keys.push(key);
	}
	return keys;
}

/**
 * Resolve the explicit write target for an operation.
 *
 * Ordinary writes always target the current conversation (or legacy namespace).
 * A persona write is only accepted when the caller names the binding's exact
 * promotion scope; this is what the explicit promotion surface passes.
 */
export function resolveWriteScope(binding: MemoryScopeBinding, writeTarget?: MemoryScopeRef): MemoryScopeRef {
	if (!writeTarget) return binding.write;
	if (writeTarget.kind === "persona") {
		if (!binding.promotion || !memoryScopeRefEquals(writeTarget, binding.promotion)) {
			throw new Error("Writing the persona scope requires an explicit promotion scope target");
		}
		return writeTarget;
	}
	if (!memoryScopeRefEquals(writeTarget, binding.write)) {
		throw new Error("Ordinary memory writes must target the current conversation scope");
	}
	return writeTarget;
}

/** Whether this binding has the dual-scope IM contract with a persona scope. */
export function hasPersonaScope(binding: MemoryScopeBinding | undefined): binding is MemoryScopeBinding & {
	readonly promotion: MemoryScopeRef;
} {
	return Boolean(binding?.scoped && binding.promotion?.kind === "persona");
}
