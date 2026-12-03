/**
 * The hidden conversation-state node Tern's ambient tank reads.
 *
 * Terminal may draw a host-owned aquarium behind a TSP session, but only
 * while the conversation is pristine: no history, no active error and no tool
 * activity. It learns that from one reserved node per chat surface, a hidden
 * `status` whose flat props are always all four:
 *
 * ```json
 * { "blank": true, "messages": 0, "error": false, "tools": false }
 * ```
 *
 * The node takes no rows, no focus and no surface id of its own. The chat
 * surface enables it; non-chat standalone apps never do, so their surfaces
 * cannot accidentally qualify for the tank. It is reset when the transcript
 * is reset (`/clear`, `/new`, a session switch) and otherwise follows the
 * viewed session's message, error and tool state.
 *
 * Only zetacode publishes it. Upstream OMP's own TUI is a different guest and
 * stays on Terminal's conservative structural scan until it adds the same
 * emitter; Terminal must not synthesize the node on its behalf.
 */
import { type Accessor, computed, signal, UiNode } from "@linxiraos/pi-tui";

/** Reserved role of the conversation-state node. */
export const AMBIENT_STATE_ROLE = "zeta.session.ambient";

/** What the guest reports about the viewed conversation. */
export interface AmbientConversationSnapshot {
	/** History messages, including an in-flight prompt or reply not committed yet. */
	readonly messages: number;
	/** An error is active in the conversation. */
	readonly error: boolean;
	/** A tool or other background activity is live. */
	readonly tools: boolean;
}

/**
 * The per-surface ambient state. One hidden node is built inside the shell's
 * surface root; updates only touch its reactive props.
 */
export class AmbientStateSignal {
	readonly #enabled = signal(false);
	readonly #messages = signal(0);
	readonly #error = signal(false);
	readonly #tools = signal(false);
	/** False once anything has happened; only {@link reset} makes a conversation pristine again. */
	readonly #viewport = signal(0);
	readonly #accent = signal<string | undefined>(undefined);
	readonly #toolCards = signal<"grouped" | "full">("grouped");
	#conversation: string | undefined;
	readonly #pristine = signal(true);

	/** True only before the first message/tool/error of a new or cleared conversation. */
	readonly blank: Accessor<boolean> = computed(
		() => this.#pristine() && this.#messages() === 0 && !this.#error() && !this.#tools(),
	);

	/** Whether a chat surface publishes the node. */
	readonly enabled: Accessor<boolean> = () => this.#enabled();

	/** Publish the node (a chat surface); idempotent. */
	enable(): void {
		this.#enabled.set(true);
	}

	/** Change the viewport identity only when a conversation commits or is cleared. */
	setConversation(id: string, clear = false): void {
		if (!clear && id === this.#conversation) return;
		this.#conversation = id;
		this.#viewport.update(value => value + 1);
	}

	setAccent(accent: string | undefined): void {
		this.#accent.set(accent);
	}

	setToolCards(mode: "grouped" | "full"): void {
		this.#toolCards.set(mode);
	}

	/** Report the viewed conversation's current totals. */
	update(snapshot: AmbientConversationSnapshot): void {
		const messages = Number.isFinite(snapshot.messages) ? Math.max(0, Math.trunc(snapshot.messages)) : 0;
		this.#messages.set(messages);
		this.#error.set(snapshot.error);
		this.#tools.set(snapshot.tools);
		if (messages > 0 || snapshot.error || snapshot.tools) this.#pristine.set(false);
	}

	/**
	 * Mark the conversation non-pristine even when it has no committed message
	 * yet (a fallback, an accepted prompt). {@link update} alone cannot clear
	 * this: only {@link reset} restores `blank`.
	 */
	touch(): void {
		this.#pristine.set(false);
	}

	/** A brand-new or cleared conversation: blank with no history, error or activity. */
	reset(): void {
		this.#messages.set(0);
		this.#error.set(false);
		this.#tools.set(false);
		this.#pristine.set(true);
	}

	/**
	 * Build the hidden node. Call inside the surface's reactive root so it is
	 * disposed with the surface; the key gives it the stable wire id
	 * `dock/ambient`.
	 */
	createNode(): UiNode {
		return new UiNode(
			"status",
			{
				role: AMBIENT_STATE_ROLE,
				hidden: true,
				blank: this.blank,
				messages: this.#messages,
				error: this.#error,
				tools: this.#tools,
				viewport: this.#viewport,
				accent: this.#accent,
				toolCards: this.#toolCards,
			},
			"ambient",
		);
	}
}
