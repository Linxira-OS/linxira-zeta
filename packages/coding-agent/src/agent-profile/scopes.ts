import { agentProfileSegment } from "./segment";

/**
 * Memory scope labels for one IM agent runtime.
 *
 * These are logical identifiers, not storage paths and not `memoryNamespace`
 * values. ADR-0114 makes them the backend read/write contract: memory backends
 * consume the ordered read set (persona then current conversation) and the
 * explicit write target, while `memoryNamespace` remains the compatible
 * single-namespace alias for existing data.
 */
export type ImMemoryScopeKind = "persona" | "conversation" | "private-dm";

export interface ImMemoryScope {
	readonly kind: ImMemoryScopeKind;
	readonly key: string;
}

export interface ResolveImMemoryScopesInput {
	readonly instanceId: string;
	readonly profileId: string;
	/**
	 * Stable conversation key. Use the runtime's transcript/binding id: two
	 * entrances that share one conversation must pass the same value.
	 */
	readonly conversationId: string;
	/**
	 * Entrance privacy. Absent means the entrance is not classified yet; the
	 * conversation is then non-private and never claims to be a direct message.
	 */
	readonly kind?: "group" | "dm";
	/** Thread inside a group/channel entrance; part of the conversation key. */
	readonly threadId?: string;
}

export interface ImMemoryScopes {
	/** One shared scope per instance and profile: durable persona/relationship facts. */
	readonly persona: ImMemoryScope;
	/** The current conversation. A direct message resolves to a `private-dm` scope. */
	readonly conversation: ImMemoryScope;
	/** Read set, ordered: persona first, then the current conversation. */
	readonly read: readonly [ImMemoryScope, ImMemoryScope];
	/** Default write target; an explicitly promoted fact goes to `persona` instead. */
	readonly write: ImMemoryScope;
}

function requiredSegment(value: string, field: string): string {
	if (value.trim().length === 0) throw new Error(`IM memory scope requires a non-empty ${field}`);
	return agentProfileSegment(value);
}

/**
 * Resolve the stable scope keys for one runtime.
 *
 * Pure: no filesystem, settings, backend, or clock access. Every component
 * passes through {@link agentProfileSegment}, so two distinct
 * instance/profile/conversation/thread tuples never share a key. A thread is a
 * qualifier on the conversation, not a third read scope.
 */
export function resolveImMemoryScopes(input: ResolveImMemoryScopesInput): ImMemoryScopes {
	const instance = requiredSegment(input.instanceId, "instanceId");
	const profile = requiredSegment(input.profileId, "profileId");
	const conversation = requiredSegment(input.conversationId, "conversationId");
	const thread = input.threadId === undefined ? undefined : requiredSegment(input.threadId, "threadId");
	if (input.kind === "dm" && thread !== undefined) {
		throw new Error("IM memory scope cannot put a thread on a direct message");
	}
	const persona: ImMemoryScope = { kind: "persona", key: `im-persona:${instance}:${profile}` };
	const current: ImMemoryScope =
		input.kind === "dm"
			? { kind: "private-dm", key: `im-dm:${instance}:${profile}:${conversation}` }
			: {
					kind: "conversation",
					key:
						thread === undefined
							? `im-conversation:${instance}:${profile}:${conversation}`
							: `im-conversation:${instance}:${profile}:${conversation}:thread:${thread}`,
				};
	return { persona, conversation: current, read: [persona, current], write: current };
}
