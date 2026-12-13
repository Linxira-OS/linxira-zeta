import type { ImageContent } from "@linxiraos/pi-ai";
import type { AgentSession } from "../../../session/agent-session.js";
import { cfgBtwInject } from "../../../modes/settings.js";
import type { BtwHistoryTurn, BtwTopicSummary } from "../protocol/contracts/runtime-upgrade.js";
import { PagesBtwService, PagesBtwError, type PagesBtwSnapshot } from "./btw-service.js";

export interface PagesMainBtwOptions {
	/** Test seam; production reads the native `btw.inject` feature setting. */
	injectEnabled?: () => boolean;
	/** Test seam; production admits the text to the native main-session prompt queue. */
	sendInjection?: (text: string, sessionId: string) => Promise<void>;
}

/**
 * Resolve on admission, not at the end of the model turn; later provider errors
 * never resend the prompt. A stale session identity refuses before prompting.
 */
async function sendPagesBtwInjection(session: AgentSession, text: string, sessionId: string): Promise<void> {
	if (session.hasPendingDeferredExtensions) await session.loadDeferredExtensions();
	if (session.sessionManager.getSessionId() !== sessionId)
		throw new PagesBtwError("INTERACTION_STALE", "The main session changed before injection");
	const admission = Promise.withResolvers<void>();
	let admitted = false;
	void session
		.prompt(text, {
			expandPromptTemplates: false,
			runCommands: false,
			streamingBehavior: "steer",
			throwOnDrop: true,
			onPromptAdmitted: () => {
				admitted = true;
				admission.resolve();
			},
		})
		.then(
			() => {
				if (!admitted)
					admission.reject(new PagesBtwError("COMMAND_BLOCKED", "The main session did not admit the injection"));
			},
			error => {
				if (!admitted) admission.reject(error);
			},
		);
	await admission.promise;
}

export type PagesBtwBranchResult =
	| { branched: true; newSessionId: string; newLeafId: string | null }
	| { branched: false; reason: "cancelled" };

/**
 * One presentation-neutral main BTW runtime per native `AgentSession`.
 *
 * The reviewed {@link PagesBtwService} owns the single BTW slot, native
 * history persistence, branch authorization and coalesced snapshots. This
 * wrapper adds the main-session injection admission, native image-path
 * resolution and the operation-authority hooks the pages host needs before a
 * provider turn or a session branch. It never attaches, revives or starts a
 * session.
 */
export class PagesMainBtwRuntime {
	readonly service: PagesBtwService;
	#injectTail: Promise<unknown> = Promise.resolve();
	#injectGuard: (() => void) | undefined;
	readonly #injectEnabled: () => boolean;
	readonly #sendInjection: (text: string, sessionId: string) => Promise<void>;

	constructor(
		readonly session: AgentSession,
		options: PagesMainBtwOptions = {},
	) {
		this.#sendInjection =
			options.sendInjection ?? ((text, sessionId) => sendPagesBtwInjection(session, text, sessionId));
		this.#injectEnabled = options.injectEnabled ?? (() => cfgBtwInject.get(session.settings));
		this.service = new PagesBtwService(session, {
			injectEnabled: this.#injectEnabled,
			sendInjection: (text, sessionId) => {
				this.#injectGuard?.();
				return this.#sendInjection(text, sessionId);
			},
		});
	}

	ask(
		question: string,
		images?: ImageContent[],
		assertActive?: () => void,
	): { ephemeralId: string; branchToken: string; status: "running" } {
		return this.service.ask(question, images, undefined, assertActive);
	}

	followUp(
		topicId: string,
		question: string,
		images?: ImageContent[],
		assertActive?: () => void,
	): Promise<{ ephemeralId: string; status: "running" }> {
		return this.service.followUp(topicId, question, images, assertActive);
	}

	historyList(): Promise<{ sessionId: string; topics: BtwTopicSummary[] }> {
		return this.service.historyList();
	}

	historyRead(topicId: string): Promise<{ sessionId: string; topicId: string; turns: BtwHistoryTurn[] }> {
		return this.service.historyRead(topicId);
	}

	abort(ephemeralId: string): { aborted: true } {
		return this.service.abort(ephemeralId);
	}

	/**
	 * Native branch promotion. `flush` settles history first so the completed
	 * assistant message and leaf are durable; the caller's authority is checked
	 * immediately before handing the branch to the native session.
	 */
	async branch(branchToken: string, assertActive?: () => void): Promise<PagesBtwBranchResult> {
		await this.service.flush();
		assertActive?.();
		return this.service.branchCurrent(branchToken);
	}

	/** Adopt a completed answer into the main conversation via native prompt admission. */
	inject(injectId: string, assertActive?: () => void): Promise<{ sent: true }> {
		return this.#queueInjection(assertActive, () => this.service.inject(injectId));
	}

	/**
	 * Inject an arbitrary Pages-authored prompt into the main conversation.
	 * This is the same native admission path as a completed BTW answer, but it
	 * does not require the answer to carry an `<inject>` block.
	 */
	injectText(text: string, assertActive?: () => void): Promise<{ sent: true }> {
		if (!this.#injectEnabled()) {
			return Promise.reject(new PagesBtwError("COMMAND_BLOCKED", "BTW injection is disabled in settings"));
		}
		return this.#queueInjection(assertActive, async () => {
			assertActive?.();
			const sessionId = this.session.sessionManager.getSessionId();
			await this.#sendInjection(text, sessionId);
			return { sent: true as const };
		});
	}

	#queueInjection<T>(assertActive: (() => void) | undefined, work: () => Promise<T>): Promise<T> {
		const run = this.#injectTail.then(async () => {
			this.#injectGuard = assertActive;
			try {
				return await work();
			} finally {
				this.#injectGuard = undefined;
			}
		});
		this.#injectTail = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}

	get(ephemeralId: string): PagesBtwSnapshot {
		return this.service.get(ephemeralId);
	}

	onChange(listener: (snapshot: PagesBtwSnapshot) => void): () => void {
		return this.service.onChange(listener);
	}

	dispose(): void {
		this.service.dispose();
	}
}

const runtimes = new WeakMap<AgentSession, PagesMainBtwRuntime>();

/** The main BTW slot for this exact native session; never starts one. */
export function mainBtwRuntime(session: AgentSession): PagesMainBtwRuntime {
	const existing = runtimes.get(session);
	if (existing) return existing;
	const runtime = new PagesMainBtwRuntime(session);
	runtimes.set(session, runtime);
	const dispose = () => {
		if (runtimes.get(session) !== runtime) return;
		runtimes.delete(session);
		runtime.dispose();
	};
	const unregister = session.registerSessionChangeCallback(dispose);
	session.addDisposer(() => {
		unregister();
		dispose();
	});
	return runtime;
}
