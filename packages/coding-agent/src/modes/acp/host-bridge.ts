/**
 * ACP host bridge: serve ACP sessions from the Zeta host instead of a second
 * agent loop (ADR-0126).
 *
 * The bridge owns no transcript and constructs no AgentSession. Sessions are
 * created/loaded on the host, prompts are forwarded over the gateway, and the
 * host's event stream is translated with the same mapper the local ACP path
 * uses, so terminal clients see identical session updates.
 */
import type {
	CreateElicitationRequest,
	CreateElicitationResponse,
	RequestPermissionRequest,
	RequestPermissionResponse,
	SessionNotification,
} from "@linxiraos/pi-utils/acp";
import { BackendClient, type BackendSessionInfo } from "../../backend/client";
import { ensureHost } from "../../backend/ensure-host";
import type { AgentSessionEvent } from "../../session/agent-session";
import { workspaceBranch } from "../../session/workspace-branch";
import { mapAgentSessionEventToAcpSessionUpdates } from "./acp-event-mapper";

export interface AcpUpdateSink {
	sessionUpdate(notification: SessionNotification): Promise<unknown> | unknown;
	requestPermission?(request: RequestPermissionRequest): Promise<RequestPermissionResponse>;
	createElicitation?(request: CreateElicitationRequest): Promise<CreateElicitationResponse>;
	/** Whether the client accepts form elicitation. */
	elicitationForm?: boolean;
}

export interface HostPromptOptions {
	images?: Array<{ data: string; mimeType: string }>;
	signal?: AbortSignal;
}

/**
 * The host transcript `session/load` replays: `GET /api/sessions/:id` projects
 * the active branch with `entryToUiMessage` — the same UI messages the web
 * conversation renders — so the ACP adapter can replay it to a terminal client.
 */
export interface HostSessionTranscript {
	/** Gateway UI messages (`BackendSessionDetail.context.messages`). */
	messages: unknown[];
	/** Session cwd; replay resolves relative tool-call paths against it. */
	cwd: string;
}

export class HostAcpBridge {
	readonly #client: BackendClient;
	readonly #sink: AcpUpdateSink;
	readonly #cwd: string;

	private constructor(client: BackendClient, sink: AcpUpdateSink, cwd: string) {
		this.#client = client;
		this.#sink = sink;
		this.#cwd = cwd;
	}

	/** Test seam: drive the bridge with an injected gateway client. */
	static fromClient(client: BackendClient, sink: AcpUpdateSink, cwd: string): HostAcpBridge {
		return new HostAcpBridge(client, sink, cwd);
	}

	/** Reuse or start the host, then attach the ACP adapter to its gateway. */
	static async connect(cwd: string, sink: AcpUpdateSink): Promise<HostAcpBridge> {
		// Idle old-version hosts hand off/restart on their own ports like the
		// interactive launch (main.ts); busy hosts still fail closed with the
		// version-conflict error instead of being killed mid-turn.
		const host = await ensureHost({ cwd, channels: false, recover: true });
		const base = host.gatewayUrl ?? host.webUrl;
		if (!base) throw new Error("Zeta host did not report a gateway URL");
		return new HostAcpBridge(new BackendClient(base, undefined, { enableDevPlugins: true }), sink, cwd);
	}

	async newSession(cwd: string): Promise<string> {
		return await this.#client.createSession(cwd, workspaceBranch(cwd));
	}

	/**
	 * ACP `session/resume` semantics: reconnect to an existing host session.
	 * Resume never replays history (the client already holds it), so only the
	 * liveness check of `GET /api/sessions/:id` is needed here.
	 */
	async resumeSession(sessionId: string): Promise<string> {
		await this.#client.getSession(sessionId);
		return sessionId;
	}

	/**
	 * ACP `session/load` semantics: resolve the host session and hand its
	 * transcript back so the adapter can replay it. `session/load` must replay
	 * history; returning the messages here is what makes a host-owned session
	 * open with a populated transcript instead of an empty one. The caller's
	 * abort signal (the ACP connection's) cancels a fetch for a closed client.
	 */
	async loadSession(sessionId: string, signal?: AbortSignal): Promise<HostSessionTranscript> {
		const detail = await this.#client.getSession(sessionId, signal);
		return {
			messages: detail.context?.messages ?? [],
			cwd: detail.info?.cwd || this.#cwd,
		};
	}

	async listSessions(): Promise<BackendSessionInfo[]> {
		return (await this.#client.listSessions()).sessions;
	}

	/** Forward one prompt and stream the host turn as ACP session updates. */
	async prompt(sessionId: string, text: string, options: HostPromptOptions = {}): Promise<void> {
		const images = options.images ?? [];
		const messageIds = new WeakMap<object, string>();
		const progress = new WeakMap<object, { textEmitted: boolean; thoughtEmitted: boolean }>();
		const toolArgs = new Map<string, unknown>();
		const stream = this.#client.events(sessionId, { signal: options.signal });
		await this.#client.send(sessionId, {
			type: "prompt",
			message: text,
			...(images.length > 0 ? { images } : {}),
		});
		for await (const event of stream) {
			if (event.type === "extension_ui_request") {
				await this.#answerUiRequest(sessionId, event);
				continue;
			}
			const agentEvent = event as unknown as AgentSessionEvent;
			if (agentEvent.type === "tool_execution_start" && typeof agentEvent.toolCallId === "string") {
				toolArgs.set(agentEvent.toolCallId, agentEvent.args);
			}
			const notifications = mapAgentSessionEventToAcpSessionUpdates(agentEvent, sessionId, {
				getMessageId: message => {
					if (typeof message !== "object" || message === null) return undefined;
					let id = messageIds.get(message);
					if (!id) {
						id = crypto.randomUUID();
						messageIds.set(message, id);
					}
					return id;
				},
				getMessageProgress: message => {
					if (typeof message !== "object" || message === null) return undefined;
					let state = progress.get(message);
					if (!state) {
						state = { textEmitted: false, thoughtEmitted: false };
						progress.set(message, state);
					}
					return state;
				},
				getToolArgs: toolCallId => toolArgs.get(toolCallId),
				cwd: this.#cwd,
				resolveImageData: data => data,
			});
			for (const notification of notifications) {
				await this.#sink.sessionUpdate(notification);
			}
			if (agentEvent.type === "tool_execution_end" && typeof agentEvent.toolCallId === "string") {
				toolArgs.delete(agentEvent.toolCallId);
			}
			if (agentEvent.type === "agent_end") break;
		}
	}

	/**
	 * Host dialogs have no ACP permission mapping yet. Display-only requests are
	 * ignored; anything that waits for an answer fails closed so a turn cannot
	 * hang on a dialog no surface showed.
	 */
	async #answerUiRequest(sessionId: string, event: Record<string, unknown>): Promise<void> {
		const id = typeof event.id === "string" ? event.id : undefined;
		const method = typeof event.method === "string" ? event.method : undefined;
		if (!id || !method) return;
		const respond = async (body: Record<string, unknown>) => {
			await this.#client.send(sessionId, { type: "extension_ui_response", id, ...body });
		};
		if (
			method === "notify" ||
			method === "setStatus" ||
			method === "setWidget" ||
			method === "setTitle" ||
			method === "cancel" ||
			method === "custom" ||
			method === "open_url"
		) {
			return;
		}
		const title = String(event.title ?? "");
		if (method === "select") {
			const options = Array.isArray(event.options) ? event.options.map(String) : [];
			if (!this.#sink.requestPermission || options.length === 0) {
				await respond({ cancelled: true });
				return;
			}
			const optionKind = (option: string): "allow_once" | "allow_always" | "reject_once" | "reject_always" => {
				const lower = option.trim().toLowerCase();
				if (/^(no|cancel|deny|reject|decline|dismiss)\b/.test(lower)) return "reject_once";
				if (/never|always\s+(no|deny|reject)/.test(lower)) return "reject_always";
				if (/always|all\b|for this session/.test(lower)) return "allow_always";
				return "allow_once";
			};
			const response = await this.#sink.requestPermission({
				sessionId,
				toolCall: { toolCallId: id, title },
				options: options.map((option, index) => ({
					optionId: String(index),
					name: option,
					kind: optionKind(option),
				})),
			});
			if (response.outcome.outcome !== "selected") {
				await respond({ cancelled: true });
				return;
			}
			const selected = Number(response.outcome.optionId);
			await respond({
				value:
					Number.isInteger(selected) && selected >= 0 && selected < options.length ? options[selected] : undefined,
			});
			return;
		}
		if (method === "confirm") {
			if (!this.#sink.requestPermission) {
				await respond({ cancelled: true });
				return;
			}
			const response = await this.#sink.requestPermission({
				sessionId,
				toolCall: { toolCallId: id, title: `${title}\n${String(event.message ?? "")}` },
				options: [
					{ optionId: "allow", name: "Allow", kind: "allow_once" },
					{ optionId: "reject", name: "Reject", kind: "reject_once" },
				],
			});
			await respond({
				confirmed: response.outcome.outcome === "selected" && response.outcome.optionId === "allow",
			});
			return;
		}
		if ((method === "input" || method === "editor") && this.#sink.elicitationForm && this.#sink.createElicitation) {
			const response = await this.#sink.createElicitation({
				mode: "form",
				sessionId,
				message: title,
				requestedSchema: {
					type: "object",
					properties: {
						value: {
							type: "string",
							title,
							...(typeof event.placeholder === "string" ? { description: event.placeholder } : {}),
						},
					},
					required: ["value"],
				},
			});
			const value = response.action === "accept" ? response.content?.value : undefined;
			await respond(typeof value === "string" ? { value } : { cancelled: true });
			return;
		}
		// `ask` (multi-question forms) and anything else have no ACP mapping yet:
		// fail closed so the turn cannot hang on a dialog no client showed.
		await respond({ cancelled: true });
	}

	/** Fork the host session at its current leaf; the source keeps running. */
	async forkSession(sessionId: string): Promise<string> {
		const detail = await this.#client.getSession(sessionId);
		const entryId = detail.context?.entryIds?.at(-1) ?? detail.leafId;
		if (!entryId) throw new Error("Host session has no entry to fork from");
		const result = (await this.#client.send(sessionId, { type: "fork", entryId })) as {
			cancelled?: boolean;
			newSessionId?: string;
		};
		if (result.cancelled || !result.newSessionId) throw new Error("Host refused to fork this session");
		return result.newSessionId;
	}

	/** Map the host-supported ACP config options (model, thinking) to gateway commands. */
	async setConfigOption(sessionId: string, configId: string, value: string): Promise<void> {
		if (configId === "thinking") {
			await this.#client.send(sessionId, { type: "set_thinking_level", level: value });
			return;
		}
		if (configId === "model") {
			const slash = value.indexOf("/");
			if (slash <= 0 || slash === value.length - 1) {
				throw new Error(`Invalid model config value: ${value}`);
			}
			await this.#client.send(sessionId, {
				type: "set_model",
				provider: value.slice(0, slash),
				modelId: value.slice(slash + 1),
			});
			return;
		}
		throw new Error(`ACP config option ${configId} is not supported on a host-owned session`);
	}

	async cancel(sessionId: string): Promise<void> {
		await this.#client.send(sessionId, { type: "abort" });
	}
}
