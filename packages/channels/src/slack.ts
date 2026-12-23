/**
 * Slack channel — official Slack Web API + Socket Mode (no public URL).
 *
 * Inbound: `apps.connections.open` (app-level `xapp-` token) yields a
 * single-use Socket Mode WebSocket URL. `events_api` envelopes are
 * acknowledged immediately by `envelope_id`, then normalized from `message` /
 * `app_mention` events. Duplicate deliveries (Socket Mode retries, or a
 * `message` + `app_mention` pair for one `ts`) are filtered per adapter run,
 * and messages authored by the bound bot itself are always ignored.
 *
 * Conversations: the peer is the Slack channel id. Channel type is explicit:
 * only `im` (or a `D…` channel id) is a DM; `mpim` is a group; public/private
 * channels are channels. Threads keep the channel peer and carry the thread
 * root `ts` as `threadId`/`rootMessageId`. Non-DM surfaces default to
 * @bot-only (`groupMode: "mention"`); a thread reply also passes when the
 * thread already contains the bot or `parent_user_id` names the bot.
 * `groupMode: "all"` answers every delivered channel/group message.
 *
 * History: a thread reply receives bounded thread context
 * (`conversations.replies`) before the prompt, with a failure kept as an
 * explicit `[thread context unavailable: …]` marker. The first delivered
 * message of a non-DM channel backfills bounded recent history
 * (`conversations.history`, 20 messages / 4 000 chars by default); DMs are
 * skipped unless `historyInDms` is enabled.
 *
 * Outbound: `chat.postMessage` with `thread_ts` when a thread/reply target is
 * known; images and files use Slack's external upload flow
 * (`files.getUploadURLExternal` → raw byte POST → `files.completeUploadExternal`,
 * the same three calls files.uploadV2 wraps).
 *
 * Identity: `auth.test`. Discovery: `conversations.list` for channels plus
 * `users.conversations` for DMs/group DMs, merged and paginated; one channel
 * via `conversations.info`. Membership: bot `member_joined_channel` /
 * `member_left_channel` events become self membership events.
 *
 * Attachments: Slack file downloads only attach the bot token to
 * `https://files.slack.com`, never to remote/external file origins, and
 * redirects are followed one hop at a time with the header re-evaluated.
 */

import { logger } from "@linxiraos/pi-utils";
import type { ChannelConversation, ChannelIdentity, ChannelMembershipEvent } from "./adapter";
import { storeAttachments, type AttachmentSource } from "./attachments";
import type {
	AttachmentKind,
	ChannelCapabilities,
	ChannelHealth,
	ChannelHealthState,
	ChannelSendOptions,
	ChatChannel,
	ChatImage,
	InboundAttachment,
	InboundMention,
	InboundMessage,
} from "./channel";
import { bunSocketFactory, socketOpen, type SocketFactory, type SocketLike } from "./socket";
import { splitText } from "./text";

export type SlackInboundHandler = (message: InboundMessage) => void;

/** Default channel/group policy: answer only when the bot is mentioned or replied to. */
export type SlackGroupMode = "mention" | "all";

export const SLACK_BOT_TOKEN_PREFIX = "xoxb-";
export const SLACK_APP_TOKEN_PREFIX = "xapp-";

/** Bot token shape: `xoxb-…` with a non-empty body. */
export function isSlackBotToken(value: unknown): value is string {
	if (typeof value !== "string") return false;
	const trimmed = value.trim();
	return trimmed.startsWith(SLACK_BOT_TOKEN_PREFIX) && trimmed.length > SLACK_BOT_TOKEN_PREFIX.length;
}

/** App-level token shape used by Socket Mode: `xapp-…` with a non-empty body. */
export function isSlackAppToken(value: unknown): value is string {
	if (typeof value !== "string") return false;
	const trimmed = value.trim();
	return trimmed.startsWith(SLACK_APP_TOKEN_PREFIX) && trimmed.length > SLACK_APP_TOKEN_PREFIX.length;
}

const SLACK_API_BASE = "https://slack.com/api";
const MAX_TEXT = 40_000;
const DEFAULT_CONTEXT_LIMIT = 20;
const MAX_CONTEXT_LIMIT = 50;
const MAX_CONTEXT_TEXT_CHARS = 2_000;
const DEFAULT_HISTORY_LIMIT = 20;
const MAX_HISTORY_LIMIT = 50;
const DEFAULT_HISTORY_MAX_CHARS = 4_000;
const MAX_CONVERSATIONS = 1_000;
const MAX_CONVERSATION_PAGES = 10;
const MAX_SEEN_EVENTS = 2_048;
const MAX_REDIRECTS = 3;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 10;
const SLACK_CONVERSATION_TYPES = "public_channel,private_channel,mpim,im";

/** Message subtypes with normal user text; everything else is a state change/noise. */
const ALLOWED_MESSAGE_SUBTYPES: Record<string, true> = {
	file_share: true,
	thread_broadcast: true,
	me_message: true,
};

/** Slack error codes that mean the credential itself is unusable. */
const AUTH_ERROR_CODES: Record<string, true> = {
	invalid_auth: true,
	not_authed: true,
	token_revoked: true,
	token_expired: true,
	account_inactive: true,
	not_allowed_token_type: true,
	missing_scope: true,
};

export class SlackApiError extends Error {
	readonly method: string;
	readonly errorCode?: string;
	readonly status?: number;

	constructor(method: string, message: string, options: { errorCode?: string; status?: number } = {}) {
		super(message);
		this.name = "SlackApiError";
		this.method = method;
		if (options.errorCode !== undefined) this.errorCode = options.errorCode;
		if (options.status !== undefined) this.status = options.status;
	}
}

function isSlackAuthFailure(error: unknown): error is SlackApiError {
	return (
		error instanceof SlackApiError &&
		error.errorCode !== undefined &&
		Object.hasOwn(AUTH_ERROR_CODES, error.errorCode)
	);
}

export interface SlackAuthTestResponse {
	ok?: boolean;
	url?: string;
	team?: string;
	user?: string;
	team_id?: string;
	user_id?: string;
	bot_id?: string;
	is_enterprise_install?: boolean;
	error?: string;
}

export interface SlackIdentity extends ChannelIdentity {
	id: string;
	idType: "user_id";
	isBot: true;
	platform: "slack";
	instanceId?: string;
	/** Bot user id (`U…`) used for @mention checks and own-message filtering. */
	userId: string;
	username?: string;
	/** Bot id (`B…`) when Slack reports it. */
	botId?: string;
	teamId?: string;
	teamName?: string;
	url?: string;
}

export interface SlackFilePayload {
	id?: string;
	name?: string;
	title?: string;
	mimetype?: string;
	size?: number;
	url_private?: string;
	url_private_download?: string;
	permalink?: string;
	/** `external` for remote files not hosted by Slack. */
	mode?: string;
	filetype?: string;
}

export interface SlackMessagePayload {
	type?: string;
	subtype?: string;
	channel?: string;
	channel_type?: string;
	user?: string;
	bot_id?: string;
	app_id?: string;
	username?: string;
	bot_profile?: { id?: string; name?: string; app_id?: string };
	text?: string;
	ts?: string;
	event_ts?: string;
	thread_ts?: string;
	parent_user_id?: string;
	hidden?: boolean;
	files?: SlackFilePayload[];
	team?: string;
	[key: string]: unknown;
}

export type SlackMessageEvent = SlackMessagePayload;

export interface SlackChannelPayload {
	id?: string;
	name?: string;
	user?: string;
	is_channel?: boolean;
	is_group?: boolean;
	is_im?: boolean;
	is_mpim?: boolean;
	is_private?: boolean;
	is_member?: boolean;
	is_archived?: boolean;
	is_ext_shared?: boolean;
	is_org_shared?: boolean;
	is_pending_ext_shared?: boolean;
	shared_team_ids?: string[];
	num_members?: number;
	context_team_id?: string;
	[key: string]: unknown;
}

export interface SlackConversationListResponse {
	channels?: SlackChannelPayload[];
	response_metadata?: { next_cursor?: string };
}

export interface SlackConversation extends ChannelConversation {
	id: string;
	kind: "dm" | "group" | "channel";
	title?: string;
	name?: string;
	external: boolean;
	isPrivate?: boolean;
	isMember?: boolean;
	teamId?: string;
}

export interface SlackChatMeta {
	name?: string;
	external?: boolean;
}

export interface SlackInboundOptions {
	onMessage: SlackInboundHandler;
	/** Bot token; needed only when attachments are downloaded from Slack. */
	botToken?: string;
	/** Bot user id for own-message filtering and @mention detection. */
	botUserId?: string;
	/** Bot id for own-message filtering. */
	botId?: string;
	attachmentDir?: string;
	maxAttachmentBytes?: number;
	maxAttachments?: number;
	/** See {@link SlackChannelOptions.groupMode}. */
	groupMode?: SlackGroupMode;
	/** Deliver messages authored by other bots. Default false. */
	respondToBots?: boolean;
	/** Backfill channel history for DMs too. Default false. */
	historyInDms?: boolean;
	/** Cached conversation metadata; absent entries keep the raw channel id. */
	chatMeta?: ReadonlyMap<string, SlackChatMeta>;
	fetchContext?: (ref: SlackContextRef) => Promise<SlackContextResult | undefined>;
	fetchHistory?: (ref: SlackContextRef) => Promise<SlackContextResult | undefined>;
	fetch?: typeof globalThis.fetch;
	teamId?: string;
	now?: () => number;
}

export interface SlackContextRef {
	channelId: string;
	messageId?: string;
	threadTs?: string;
}

export interface SlackContextMessage {
	messageId?: string;
	userId?: string;
	botId?: string;
	senderName?: string;
	senderType?: "user" | "bot";
	createdAt?: number;
	text: string;
}

export type SlackContextResult =
	| { kind: "thread" | "history"; messages: SlackContextMessage[] }
	| { kind: "unavailable"; reason: string };

export interface SlackHistoryApi {
	conversationsReplies(params: { channel: string; ts: string; limit?: number }): Promise<{
		messages?: SlackMessagePayload[];
	}>;
	conversationsHistory(params: { channel: string; limit?: number }): Promise<{
		messages?: SlackMessagePayload[];
	}>;
}

export interface SlackWebApiOptions {
	token: string;
	baseUrl?: string;
	fetch?: typeof globalThis.fetch;
	timeoutMs?: number;
	maxRetries?: number;
	sleep?: (ms: number) => Promise<void>;
}

interface SlackPostMessageParams {
	channel: string;
	text: string;
	thread_ts?: string;
	mrkdwn?: boolean;
	unfurl_links?: boolean;
}

interface SlackConversationsListParams {
	types?: string;
	exclude_archived?: boolean;
	limit?: number;
	cursor?: string;
}

/**
 * Minimal Web API client over `fetch`, using Slack's form-encoded POST
 * convention and `ok` envelope. Tokens stay in the Authorization header and
 * are never echoed in an error message.
 */
export class SlackWebApi implements SlackHistoryApi {
	readonly #token: string;
	readonly #baseUrl: string;
	readonly #fetch: typeof globalThis.fetch;
	readonly #timeoutMs: number;
	readonly #maxRetries: number;
	readonly #sleep: (ms: number) => Promise<void>;

	constructor(options: SlackWebApiOptions) {
		this.#token = options.token.trim();
		this.#baseUrl = (options.baseUrl ?? SLACK_API_BASE).replace(/\/+$/, "");
		this.#fetch = options.fetch ?? globalThis.fetch;
		this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.#maxRetries = options.maxRetries ?? 2;
		this.#sleep =
			options.sleep ??
			(ms => {
				const { promise, resolve } = Promise.withResolvers<void>();
				setTimeout(resolve, ms);
				return promise;
			});
	}

	async #post<T>(method: string, params: Record<string, string | number | boolean | undefined>): Promise<T> {
		const body = new URLSearchParams();
		for (const [key, value] of Object.entries(params)) {
			if (value === undefined) continue;
			body.set(key, String(value));
		}
		const url = `${this.#baseUrl}/${method}`;
		for (let attempt = 0; ; attempt++) {
			let response: Response;
			try {
				response = await this.#fetch(url, {
					method: "POST",
					headers: {
						authorization: `Bearer ${this.#token}`,
						"content-type": "application/x-www-form-urlencoded; charset=utf-8",
					},
					body: body.toString(),
					signal: AbortSignal.timeout(this.#timeoutMs),
				});
			} catch (error) {
				throw new SlackApiError(
					method,
					`Slack ${method} request failed: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
			if (response.status === 429 && attempt < this.#maxRetries) {
				const retryAfter = Number(response.headers.get("retry-after") ?? "1");
				await response.body?.cancel().catch(() => {});
				const waitSeconds = Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter : 1;
				await this.#sleep(Math.min(30_000, Math.max(100, waitSeconds * 1_000)));
				continue;
			}
			const raw = await response.text().catch(() => "");
			let data: Record<string, unknown> | undefined;
			if (raw.trim() !== "") {
				try {
					const parsed: unknown = JSON.parse(raw);
					if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
						data = parsed as Record<string, unknown>;
					}
				} catch {
					data = undefined;
				}
			}
			if (!data) {
				throw new SlackApiError(method, `Slack ${method} returned an invalid response (HTTP ${response.status})`, {
					status: response.status,
				});
			}
			if (response.status < 200 || response.status >= 300 || data.ok !== true) {
				const code = typeof data.error === "string" && data.error !== "" ? data.error : undefined;
				throw new SlackApiError(method, `Slack ${method} failed: ${code ?? `HTTP ${response.status}`}`, {
					...(code === undefined ? {} : { errorCode: code }),
					...(response.status >= 400 ? { status: response.status } : {}),
				});
			}
			return data as T;
		}
	}

	authTest(): Promise<SlackAuthTestResponse> {
		return this.#post<SlackAuthTestResponse>("auth.test", {});
	}

	postMessage(params: SlackPostMessageParams): Promise<{ ts?: string; channel?: string }> {
		return this.#post("chat.postMessage", {
			channel: params.channel,
			text: params.text,
			...(params.thread_ts ? { thread_ts: params.thread_ts } : {}),
			...(params.mrkdwn === undefined ? {} : { mrkdwn: params.mrkdwn }),
			...(params.unfurl_links === undefined ? {} : { unfurl_links: params.unfurl_links }),
		});
	}

	conversationsList(params: SlackConversationsListParams = {}): Promise<SlackConversationListResponse> {
		return this.#post<SlackConversationListResponse>("conversations.list", {
			types: params.types ?? SLACK_CONVERSATION_TYPES,
			exclude_archived: params.exclude_archived,
			limit: params.limit,
			cursor: params.cursor,
		});
	}

	usersConversations(params: SlackConversationsListParams = {}): Promise<SlackConversationListResponse> {
		return this.#post<SlackConversationListResponse>("users.conversations", {
			types: params.types ?? SLACK_CONVERSATION_TYPES,
			exclude_archived: params.exclude_archived,
			limit: params.limit,
			cursor: params.cursor,
		});
	}

	conversationsInfo(params: {
		channel: string;
		include_num_members?: boolean;
	}): Promise<{ channel?: SlackChannelPayload }> {
		return this.#post("conversations.info", {
			channel: params.channel,
			include_num_members: params.include_num_members,
		});
	}

	conversationsReplies(params: {
		channel: string;
		ts: string;
		limit?: number;
	}): Promise<{ messages?: SlackMessagePayload[]; has_more?: boolean }> {
		return this.#post("conversations.replies", {
			channel: params.channel,
			ts: params.ts,
			limit: params.limit,
		});
	}

	conversationsHistory(params: {
		channel: string;
		limit?: number;
	}): Promise<{ messages?: SlackMessagePayload[]; has_more?: boolean }> {
		return this.#post("conversations.history", {
			channel: params.channel,
			limit: params.limit,
		});
	}

	appsConnectionsOpen(): Promise<{ url?: string }> {
		return this.#post("apps.connections.open", {});
	}

	getUploadUrlExternal(params: {
		filename: string;
		length: number;
		alt_txt?: string;
	}): Promise<{ upload_url?: string; file_id?: string }> {
		return this.#post("files.getUploadURLExternal", {
			filename: params.filename,
			length: params.length,
			alt_txt: params.alt_txt,
		});
	}

	async uploadExternal(uploadUrl: string, data: Uint8Array): Promise<void> {
		const response = await this.#fetch(uploadUrl, {
			method: "POST",
			headers: { "content-type": "application/octet-stream" },
			body: data,
			signal: AbortSignal.timeout(this.#timeoutMs),
		});
		if (!response.ok) {
			const detail = await response.text().catch(() => "");
			throw new Error(
				`Slack file upload failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`,
			);
		}
		await response.body?.cancel().catch(() => {});
	}

	completeUploadExternal(params: {
		files: ReadonlyArray<{ id: string; title?: string }>;
		channel_id?: string;
		thread_ts?: string;
		initial_comment?: string;
	}): Promise<unknown> {
		return this.#post("files.completeUploadExternal", {
			files: JSON.stringify(params.files),
			channel_id: params.channel_id,
			thread_ts: params.thread_ts,
			initial_comment: params.initial_comment,
		});
	}
}

export interface SlackCredentialValidationOptions {
	botToken: string;
	appToken: string;
	timeoutMs?: number;
	customFetch?: typeof globalThis.fetch;
	baseUrl?: string;
	sleep?: (ms: number) => Promise<void>;
}

export interface SlackBotTokenValidationOptions {
	botToken: string;
	timeoutMs?: number;
	customFetch?: typeof globalThis.fetch;
	/** Slack Web API base (`https://slack.com/api` by default). */
	baseUrl?: string;
	sleep?: (ms: number) => Promise<void>;
}

export interface SlackAppTokenValidationOptions {
	appToken: string;
	timeoutMs?: number;
	customFetch?: typeof globalThis.fetch;
	/** Slack Web API base (`https://slack.com/api` by default). */
	baseUrl?: string;
	sleep?: (ms: number) => Promise<void>;
}

function slackApiClientOptions(options: {
	timeoutMs?: number;
	customFetch?: typeof globalThis.fetch;
	baseUrl?: string;
	sleep?: (ms: number) => Promise<void>;
}): Pick<SlackWebApiOptions, "baseUrl" | "fetch" | "timeoutMs" | "sleep"> {
	return {
		...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
		...(options.customFetch ? { fetch: options.customFetch } : {}),
		...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
		...(options.sleep ? { sleep: options.sleep } : {}),
	};
}

function slackIdentityFromAuthTest(result: SlackAuthTestResponse, instanceId?: string): SlackIdentity {
	const userId = typeof result.user_id === "string" && result.user_id !== "" ? result.user_id : "";
	if (userId === "") throw new Error("Slack auth.test returned no user_id");
	const username = typeof result.user === "string" && result.user !== "" ? result.user : undefined;
	return {
		id: userId,
		idType: "user_id",
		isBot: true,
		platform: "slack",
		...(instanceId !== undefined && instanceId !== "" ? { instanceId } : {}),
		userId,
		...(username ? { username, name: username } : {}),
		...(typeof result.bot_id === "string" && result.bot_id !== "" ? { botId: result.bot_id } : {}),
		...(typeof result.team_id === "string" && result.team_id !== "" ? { teamId: result.team_id } : {}),
		...(typeof result.team === "string" && result.team !== "" ? { teamName: result.team } : {}),
		...(typeof result.url === "string" && result.url !== "" ? { url: result.url } : {}),
	};
}

/**
 * Validate a Slack bot token (`auth.test`) before it is persisted. The token
 * stays in the Authorization header and is never echoed in an error.
 */
export async function validateSlackBotToken(options: SlackBotTokenValidationOptions): Promise<SlackIdentity> {
	const botToken = options.botToken.trim();
	if (!isSlackBotToken(botToken)) {
		throw new SlackApiError("config", 'Slack bot token must start with "xoxb-"', {
			errorCode: "invalid_auth",
		});
	}
	const api = new SlackWebApi({ token: botToken, ...slackApiClientOptions(options) });
	const auth = await api.authTest();
	return slackIdentityFromAuthTest(auth);
}

/**
 * Validate a Slack app-level token (`xapp-…`) against `apps.connections.open`.
 * The returned socket URL is discarded; this only proves Socket Mode accepts
 * the token before it is persisted.
 */
export async function validateSlackAppToken(options: SlackAppTokenValidationOptions): Promise<void> {
	const appToken = options.appToken.trim();
	if (!isSlackAppToken(appToken)) {
		throw new SlackApiError("config", 'Slack app-level token must start with "xapp-"', {
			errorCode: "invalid_auth",
		});
	}
	const appApi = new SlackWebApi({ token: appToken, ...slackApiClientOptions(options) });
	const opened = await appApi.appsConnectionsOpen();
	if (typeof opened.url !== "string" || opened.url === "") {
		throw new Error("Slack apps.connections.open returned no socket URL");
	}
}

/**
 * Validate a Slack bot token (`auth.test`) and app-level token
 * (`apps.connections.open`) before anything is persisted. The socket URL is
 * never opened or stored; this only proves both tokens are accepted.
 */
export async function validateSlackCredentials(options: SlackCredentialValidationOptions): Promise<SlackIdentity> {
	// Check both prefixes before any network call: a wrong app-token prefix must
	// fail even when the bot token would not authenticate.
	if (!isSlackBotToken(options.botToken.trim())) {
		throw new SlackApiError("config", 'Slack bot token must start with "xoxb-"', {
			errorCode: "invalid_auth",
		});
	}
	if (!isSlackAppToken(options.appToken.trim())) {
		throw new SlackApiError("config", 'Slack app-level token must start with "xapp-"', {
			errorCode: "invalid_auth",
		});
	}
	const identity = await validateSlackBotToken(options);
	await validateSlackAppToken(options);
	return identity;
}

/** Normalized grant returned by Slack's installed-app `oauth.v2.access`. */
export interface SlackOAuthTokenGrant {
	/** Bot token (`xoxb-…`); the only token persisted by the channel login. */
	botToken: string;
	botUserId?: string;
	appId?: string;
	teamId?: string;
	teamName?: string;
	scopes?: string;
	refreshToken?: string;
	expiresIn?: number;
	/** User token (`xoxp-…`) from `authed_user`, when user scopes were granted. */
	userToken?: string;
	userId?: string;
	userScopes?: string;
	userRefreshToken?: string;
	userExpiresIn?: number;
}

export interface SlackOAuthExchangeOptions {
	code: string;
	clientId: string;
	/** Required unless `codeVerifier` is supplied for a PKCE public client. */
	clientSecret?: string;
	redirectUri?: string;
	codeVerifier?: string;
	timeoutMs?: number;
	signal?: AbortSignal;
	customFetch?: typeof globalThis.fetch;
	/** Slack Web API base (`https://slack.com/api` by default). */
	baseUrl?: string;
	/** Exact token endpoint URL (overrides `baseUrl`). */
	tokenUrl?: string;
}

function slackOAuthString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function slackOAuthNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Exchange a Slack OAuth v2 authorization code at `oauth.v2.access`.
 *
 * Slack signals method failures with HTTP 200 + `{ ok: false, error }`, so the
 * envelope is checked before any token is returned. Only `xoxb-` bot tokens
 * are accepted: the channel adapter cannot refresh rotating (`xoxe.xoxb-`)
 * tokens, and a user token (`xoxp-`) is not a bot credential.
 */
export async function exchangeSlackOAuthCode(options: SlackOAuthExchangeOptions): Promise<SlackOAuthTokenGrant> {
	const code = options.code.trim();
	const clientId = options.clientId.trim();
	const clientSecret = options.clientSecret?.trim() ?? "";
	const codeVerifier = options.codeVerifier?.trim() ?? "";
	if (code === "") throw new SlackApiError("oauth.v2.access", "Slack OAuth code is missing");
	if (clientId === "") throw new SlackApiError("oauth.v2.access", "Slack OAuth Client ID is missing");
	if (codeVerifier === "" && clientSecret === "") {
		throw new SlackApiError("oauth.v2.access", "Slack OAuth needs a client secret unless PKCE is enabled");
	}
	const params = new URLSearchParams();
	params.set("client_id", clientId);
	if (codeVerifier !== "") params.set("code_verifier", codeVerifier);
	else params.set("client_secret", clientSecret);
	params.set("code", code);
	params.set("grant_type", "authorization_code");
	if (options.redirectUri) params.set("redirect_uri", options.redirectUri);

	const fetchImpl = options.customFetch ?? globalThis.fetch;
	const baseUrl = (options.baseUrl ?? SLACK_API_BASE).replace(/\/+$/, "");
	const tokenUrl = options.tokenUrl ?? `${baseUrl}/oauth.v2.access`;
	const timeoutSignal = AbortSignal.timeout(Math.max(1, options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
	const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
	let response: Response;
	try {
		response = await fetchImpl(tokenUrl, {
			method: "POST",
			headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
			body: params.toString(),
			signal,
		});
	} catch (error) {
		const name = error instanceof Error ? error.name : "";
		if (options.signal?.aborted) {
			throw new SlackApiError("oauth.v2.access", "Slack oauth.v2.access request was aborted");
		}
		if (name === "TimeoutError" || name === "AbortError") {
			throw new SlackApiError("oauth.v2.access", "Slack oauth.v2.access request timed out");
		}
		throw new SlackApiError(
			"oauth.v2.access",
			`Slack oauth.v2.access request failed: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	const raw = await response.text().catch(() => "");
	let body: Record<string, unknown> = {};
	if (raw.trim() !== "") {
		try {
			const parsed: unknown = JSON.parse(raw);
			if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
				body = parsed as Record<string, unknown>;
			}
		} catch {
			body = {};
		}
	}
	const errorCode = slackOAuthString(body.error);
	const errorDescription = slackOAuthString(body.error_description);
	if (response.status < 200 || response.status >= 300 || body.ok !== true) {
		const detail = errorDescription ?? errorCode ?? `HTTP ${response.status}`;
		throw new SlackApiError("oauth.v2.access", `Slack oauth.v2.access failed: ${detail}`, {
			...(errorCode ? { errorCode } : {}),
			...(response.status >= 400 ? { status: response.status } : {}),
		});
	}
	const accessToken = slackOAuthString(body.access_token);
	const authedUser =
		typeof body.authed_user === "object" && body.authed_user !== null && !Array.isArray(body.authed_user)
			? (body.authed_user as Record<string, unknown>)
			: {};
	if (!accessToken) {
		throw new SlackApiError(
			"oauth.v2.access",
			slackOAuthString(authedUser.access_token)
				? "Slack oauth.v2.access returned only a user token; a bot token (xoxb-…) is required for the channel"
				: "Slack oauth.v2.access returned no access token",
		);
	}
	if (accessToken.startsWith("xoxe.")) {
		throw new SlackApiError(
			"oauth.v2.access",
			"Slack returned a rotating bot token (xoxe.xoxb-…); disable token rotation on the Slack app or paste a non-rotating xoxb-… bot token",
		);
	}
	if (!isSlackBotToken(accessToken)) {
		throw new SlackApiError("oauth.v2.access", "Slack oauth.v2.access did not return a bot token (xoxb-…)");
	}
	const team =
		typeof body.team === "object" && body.team !== null && !Array.isArray(body.team)
			? (body.team as Record<string, unknown>)
			: {};
	const grant: SlackOAuthTokenGrant = { botToken: accessToken };
	const botUserId = slackOAuthString(body.bot_user_id);
	const appId = slackOAuthString(body.app_id);
	const teamId = slackOAuthString(team.id);
	const teamName = slackOAuthString(team.name);
	const scopes = slackOAuthString(body.scope);
	const refreshToken = slackOAuthString(body.refresh_token);
	const expiresIn = slackOAuthNumber(body.expires_in);
	const userToken = slackOAuthString(authedUser.access_token);
	const userId = slackOAuthString(authedUser.id);
	const userScopes = slackOAuthString(authedUser.scope);
	const userRefreshToken = slackOAuthString(authedUser.refresh_token);
	const userExpiresIn = slackOAuthNumber(authedUser.expires_in);
	if (botUserId) grant.botUserId = botUserId;
	if (appId) grant.appId = appId;
	if (teamId) grant.teamId = teamId;
	if (teamName) grant.teamName = teamName;
	if (scopes) grant.scopes = scopes;
	if (refreshToken) grant.refreshToken = refreshToken;
	if (expiresIn !== undefined) grant.expiresIn = expiresIn;
	if (userToken) grant.userToken = userToken;
	if (userId) grant.userId = userId;
	if (userScopes) grant.userScopes = userScopes;
	if (userRefreshToken) grant.userRefreshToken = userRefreshToken;
	if (userExpiresIn !== undefined) grant.userExpiresIn = userExpiresIn;
	return grant;
}

/** Classify a Slack channel surface; unknown/missing types stay non-private. */
export function classifySlackChatType(
	channelType: string | undefined,
	channelId: string | undefined,
): "dm" | "group" | "channel" {
	if (channelType === "im") return "dm";
	if (channelType === "mpim") return "group";
	if (channelType === "channel" || channelType === "group") return "channel";
	if (channelId?.startsWith("D")) return "dm";
	return "channel";
}

function parseSlackTs(value: unknown): number | undefined {
	if (typeof value !== "string" || value.trim() === "") return undefined;
	const seconds = Number.parseFloat(value);
	return Number.isFinite(seconds) ? Math.round(seconds * 1_000) : undefined;
}

/** Extract `<@U…>` mentions from Slack mrkdwn. */
export function parseSlackMentions(raw: string, botUserId?: string): InboundMention[] {
	const mentions: InboundMention[] = [];
	const pattern = /<@([UW][A-Za-z0-9]+)(?:\|([^>]+))?>/g;
	for (const match of raw.matchAll(pattern)) {
		const id = match[1];
		if (!id) continue;
		const name = match[2]?.trim();
		mentions.push({
			id,
			idType: "user_id",
			...(name ? { name } : {}),
			...(botUserId !== undefined && id === botUserId ? { type: "bot" as const } : {}),
		});
	}
	return mentions;
}

/**
 * Convert Slack mrkdwn into readable text: the bot's own @mention is removed,
 * user/channel/link tokens are unwrapped, and Slack's HTML entities decoded.
 */
export function renderSlackText(raw: string, mentions: readonly InboundMention[] = [], botUserId?: string): string {
	const byId = new Map<string, InboundMention>();
	for (const mention of mentions) {
		if (mention.id) byId.set(mention.id, mention);
	}
	let text = raw.replace(/<@([UW][A-Za-z0-9]+)(?:\|([^>]+))?>/g, (_match, id: string, label?: string) => {
		if (botUserId !== undefined && id === botUserId) return " ";
		const name = label?.trim() || byId.get(id)?.name || id;
		return `@${name}`;
	});
	text = text.replace(/<#([CG][A-Za-z0-9]+)(?:\|([^>]+))?>/g, (_match, id: string, label?: string) => {
		return `#${label?.trim() || id}`;
	});
	text = text.replace(/<(https?:\/\/[^|>]+)(?:\|([^>]+))?>/g, (_match, url: string, label?: string) => {
		const name = label?.trim();
		return name ? `${name} (${url})` : url;
	});
	text = text.replace(/<!([^>]+)>/g, (_match, inner: string) => {
		const [command = "", label] = inner.split("|", 2);
		const name = command.split("^", 1)[0];
		if (name === "here" || name === "channel" || name === "everyone") return `@${name}`;
		const trimmed = label?.trim() ?? "";
		if (trimmed !== "") return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
		return "";
	});
	return text
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&")
		.replace(/[ \t]{2,}/g, " ")
		.replace(/ +\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

function contextMessageFromPayload(item: SlackMessagePayload): SlackContextMessage | undefined {
	const raw = typeof item.text === "string" ? item.text : "";
	const renderedText = renderSlackText(raw, parseSlackMentions(raw));
	const rendered =
		renderedText.length > MAX_CONTEXT_TEXT_CHARS ? `${renderedText.slice(0, MAX_CONTEXT_TEXT_CHARS)}…` : renderedText;
	const files = Array.isArray(item.files) ? item.files : [];
	let text = rendered;
	if (text === "") {
		if (files.length === 0) return undefined;
		text = files
			.map(file => {
				const kind: AttachmentKind = file.mimetype?.startsWith("image/")
					? "image"
					: file.mimetype?.startsWith("audio/")
						? "audio"
						: file.mimetype?.startsWith("video/")
							? "video"
							: "file";
				return `[${kind}${file.name ? `: ${file.name}` : ""}]`;
			})
			.join(" ");
	}
	const isBot = item.bot_id !== undefined || item.subtype === "bot_message";
	const senderName =
		typeof item.username === "string" && item.username !== ""
			? item.username
			: typeof item.bot_profile?.name === "string" && item.bot_profile.name !== ""
				? item.bot_profile.name
				: undefined;
	const createdAt = parseSlackTs(item.ts);
	return {
		...(typeof item.ts === "string" && item.ts !== "" ? { messageId: item.ts } : {}),
		...(typeof item.user === "string" && item.user !== "" ? { userId: item.user } : {}),
		...(typeof item.bot_id === "string" && item.bot_id !== "" ? { botId: item.bot_id } : {}),
		...(senderName ? { senderName } : {}),
		senderType: isBot ? "bot" : "user",
		...(createdAt === undefined ? {} : { createdAt }),
		text,
	};
}

function formatSlackContextMessage(message: SlackContextMessage): string {
	const at = message.createdAt === undefined ? "" : `${new Date(message.createdAt).toISOString()} `;
	const who = message.senderName ?? message.userId ?? message.botId ?? "unknown sender";
	const kind = message.senderType ? ` (${message.senderType})` : "";
	const text = message.text.replace(/\n/g, "\n  ");
	return `- ${at}${who}${kind}: ${text}`;
}

function formatSlackContext(context: SlackContextResult, ref: SlackContextRef): string {
	if (context.kind === "unavailable") {
		const label = ref.threadTs ? "thread context" : "channel history";
		return `[${label} unavailable: ${context.reason}]`;
	}
	if (context.messages.length === 0) {
		return context.kind === "thread" ? "[thread context: no earlier messages]" : "";
	}
	const label =
		context.kind === "thread"
			? `thread context: ${context.messages.length} earlier message(s)`
			: `recent channel history: ${context.messages.length} earlier message(s)`;
	return `[${label}]\n${context.messages.map(formatSlackContextMessage).join("\n")}`;
}

function isOwnContextMessage(
	message: SlackContextMessage,
	botUserId: string | undefined,
	botId: string | undefined,
): boolean {
	if (botUserId !== undefined && message.userId === botUserId) return true;
	if (botId !== undefined && message.botId === botId) return true;
	return false;
}

/**
 * Fetch bounded thread history (`conversations.replies`) for one thread reply.
 * Never throws: a missing scope or deleted thread becomes an explicit
 * `unavailable` marker for the prompt.
 */
export async function fetchSlackThreadContext(
	api: Pick<SlackHistoryApi, "conversationsReplies">,
	ref: SlackContextRef,
	options: { limit?: number } = {},
): Promise<SlackContextResult | undefined> {
	if (!ref.threadTs) return undefined;
	const requested = options.limit ?? DEFAULT_CONTEXT_LIMIT;
	const limit = Math.min(
		MAX_CONTEXT_LIMIT,
		Math.max(1, Number.isFinite(requested) ? Math.trunc(requested) : DEFAULT_CONTEXT_LIMIT),
	);
	try {
		const result = await api.conversationsReplies({
			channel: ref.channelId,
			ts: ref.threadTs,
			limit,
		});
		const messages = (result.messages ?? [])
			.filter(item => typeof item.ts !== "string" || item.ts !== ref.messageId)
			.map(item => contextMessageFromPayload(item))
			.filter((message): message is SlackContextMessage => message !== undefined)
			.sort((left, right) => (left.createdAt ?? 0) - (right.createdAt ?? 0));
		return { kind: "thread", messages };
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		logger.warn("Slack thread context fetch failed", { channelId: ref.channelId, error: reason });
		return { kind: "unavailable", reason };
	}
}

/**
 * Fetch bounded recent channel history (`conversations.history`) once for a
 * channel's first delivered message. Best-effort: a failure becomes an
 * `unavailable` result the caller may ignore.
 */
export async function fetchSlackConversationHistory(
	api: Pick<SlackHistoryApi, "conversationsHistory">,
	ref: SlackContextRef,
	options: { limit?: number; maxChars?: number } = {},
): Promise<SlackContextResult> {
	const requested = options.limit ?? DEFAULT_HISTORY_LIMIT;
	const limit = Math.min(
		MAX_HISTORY_LIMIT,
		Math.max(1, Number.isFinite(requested) ? Math.trunc(requested) : DEFAULT_HISTORY_LIMIT),
	);
	const maxChars = Math.max(1, options.maxChars ?? DEFAULT_HISTORY_MAX_CHARS);
	try {
		const result = await api.conversationsHistory({ channel: ref.channelId, limit: limit + 1 });
		const items = (result.messages ?? [])
			.filter(item => typeof item.ts !== "string" || item.ts !== ref.messageId)
			.map(item => contextMessageFromPayload(item))
			.filter((message): message is SlackContextMessage => message !== undefined)
			.sort((left, right) => (left.createdAt ?? 0) - (right.createdAt ?? 0));
		const kept: SlackContextMessage[] = [];
		let chars = 0;
		for (let index = items.length - 1; index >= 0; index--) {
			const message = items[index]!;
			const cost = formatSlackContextMessage(message).length + 1;
			if (kept.length > 0 && chars + cost > maxChars) break;
			kept.push(message);
			chars += cost;
		}
		kept.reverse();
		return { kind: "history", messages: kept.slice(-limit) };
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		logger.warn("Slack channel history fetch failed", { channelId: ref.channelId, error: reason });
		return { kind: "unavailable", reason };
	}
}

function isSlackFileHost(rawUrl: string): boolean {
	try {
		const url = new URL(rawUrl);
		return url.protocol === "https:" && url.hostname === "files.slack.com";
	} catch {
		return false;
	}
}

/**
 * Download a Slack-hosted file with the bot token, re-checking each redirect
 * hop so credentials never follow a URL to a non-Slack host.
 */
async function openSlackFile(
	rawUrl: string,
	options: { token?: string; authorize: boolean; fetch: typeof globalThis.fetch; signal: AbortSignal },
): Promise<Response> {
	let current = rawUrl;
	for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
		const headers: Record<string, string> = {};
		if (options.authorize && options.token && isSlackFileHost(current)) {
			headers.authorization = `Bearer ${options.token}`;
		}
		const response = await options.fetch(current, { headers, signal: options.signal, redirect: "manual" });
		const location = response.headers.get("location");
		if (response.status >= 300 && response.status < 400 && location) {
			await response.body?.cancel().catch(() => {});
			const next = new URL(location, current);
			if (next.protocol !== "https:") throw new Error("Slack file redirect must use HTTPS");
			current = next.toString();
			continue;
		}
		return response;
	}
	throw new Error("Slack file download redirected too many times");
}

async function slackAttachmentsFor(
	files: readonly SlackFilePayload[] | undefined,
	messageId: string,
	options: SlackInboundOptions,
): Promise<InboundAttachment[]> {
	if (!Array.isArray(files) || files.length === 0) return [];
	const slots: Array<InboundAttachment | undefined> = Array.from({ length: files.length });
	const sources: AttachmentSource[] = [];
	const sourceSlots: number[] = [];
	const fetchImpl = options.fetch ?? globalThis.fetch;
	files.forEach((file, index) => {
		const name =
			(typeof file.name === "string" && file.name !== "" ? file.name : undefined) ??
			(typeof file.title === "string" && file.title !== "" ? file.title : undefined) ??
			(typeof file.id === "string" && file.id !== "" ? file.id : undefined) ??
			`file-${index + 1}`;
		const mime = typeof file.mimetype === "string" && file.mimetype !== "" ? file.mimetype : undefined;
		const size = typeof file.size === "number" && Number.isFinite(file.size) ? file.size : undefined;
		const kind: AttachmentKind = mime?.startsWith("image/")
			? "image"
			: mime?.startsWith("audio/")
				? "audio"
				: mime?.startsWith("video/")
					? "video"
					: "file";
		const base: InboundAttachment = {
			kind,
			name,
			...(mime ? { mime } : {}),
			...(size === undefined ? {} : { size }),
		};
		const url =
			(typeof file.url_private_download === "string" && file.url_private_download !== ""
				? file.url_private_download
				: undefined) ??
			(typeof file.url_private === "string" && file.url_private !== "" ? file.url_private : undefined) ??
			(typeof file.permalink === "string" && file.permalink !== "" ? file.permalink : undefined);
		if (!url) {
			slots[index] = { ...base, error: "Slack file has no download URL" };
			return;
		}
		if (!options.attachmentDir) {
			slots[index] = { ...base, url };
			return;
		}
		const isRemote = file.mode === "external" || file.filetype === "remote";
		sources.push({
			...base,
			open: signal =>
				openSlackFile(url, {
					...(options.botToken ? { token: options.botToken } : {}),
					authorize: !isRemote,
					fetch: fetchImpl,
					signal,
				}),
		});
		sourceSlots.push(index);
	});
	if (sources.length > 0 && options.attachmentDir) {
		const stored = await storeAttachments(sources, {
			dir: options.attachmentDir,
			messageKey: messageId,
			...(options.maxAttachmentBytes === undefined ? {} : { maxBytes: options.maxAttachmentBytes }),
			...(options.maxAttachments === undefined ? {} : { maxPerMessage: options.maxAttachments }),
			fetch: fetchImpl,
		});
		sources.forEach((source, index) => {
			const slot = sourceSlots[index]!;
			slots[slot] = stored[index] ?? {
				kind: source.kind ?? "file",
				...(source.name ? { name: source.name } : {}),
				error: "attachment limit reached",
			};
		});
	}
	return slots.filter((attachment): attachment is InboundAttachment => attachment !== undefined);
}

/**
 * Normalize and deliver one Slack `message` / `app_mention` event.
 *
 * Own-bot messages are always dropped; other bot messages are dropped unless
 * `respondToBots` is set. Channel/group messages obey the mention/reply gate
 * unless `groupMode` is `"all"`; DMs always pass.
 */
export async function receiveSlackEvent(event: SlackMessageEvent, options: SlackInboundOptions): Promise<void> {
	if (event.type !== "message" && event.type !== "app_mention") return;
	if (event.hidden === true) return;
	const channel = typeof event.channel === "string" ? event.channel : "";
	const ts =
		typeof event.ts === "string" && event.ts !== ""
			? event.ts
			: typeof event.event_ts === "string"
				? event.event_ts
				: "";
	if (channel === "" || ts === "") return;

	const rawText = typeof event.text === "string" ? event.text : "";
	const botUserId = options.botUserId;
	const botId = options.botId;
	const ownMessage =
		(botUserId !== undefined && event.user === botUserId) || (botId !== undefined && event.bot_id === botId);
	if (ownMessage) {
		logger.debug("Slack inbound own-bot message ignored", { channel, messageId: ts });
		return;
	}
	const isBot = event.bot_id !== undefined || event.subtype === "bot_message";
	if (isBot && options.respondToBots !== true) {
		logger.debug("Slack inbound bot message ignored", { channel, messageId: ts });
		return;
	}
	if (
		event.subtype !== undefined &&
		event.subtype !== "bot_message" &&
		!Object.hasOwn(ALLOWED_MESSAGE_SUBTYPES, event.subtype)
	) {
		return;
	}

	const chatType = classifySlackChatType(event.channel_type, channel);
	const isDm = chatType === "dm";
	const threadTs = typeof event.thread_ts === "string" && event.thread_ts !== "" ? event.thread_ts : undefined;
	const isThreadReply = threadTs !== undefined && threadTs !== ts;
	const mentions = parseSlackMentions(rawText, botUserId);
	const mentionBot =
		event.type === "app_mention" || (botUserId !== undefined && mentions.some(mention => mention.id === botUserId));
	let repliedToBot = botUserId !== undefined && event.parent_user_id === botUserId;

	const ref: SlackContextRef = {
		channelId: channel,
		messageId: ts,
		...(isThreadReply && threadTs ? { threadTs } : {}),
	};
	let context: SlackContextResult | undefined;
	if (isThreadReply) {
		if (options.fetchContext) {
			try {
				context = await options.fetchContext(ref);
				if (!context) context = { kind: "unavailable", reason: "history fetch returned no context" };
			} catch (error) {
				context = {
					kind: "unavailable",
					reason: error instanceof Error ? error.message : String(error),
				};
			}
		} else {
			context = { kind: "unavailable", reason: "history fetch is not configured" };
		}
		if (
			context.kind === "thread" &&
			context.messages.some(message => isOwnContextMessage(message, botUserId, botId))
		) {
			repliedToBot = true;
		}
	}

	if (!isDm && (options.groupMode ?? "mention") === "mention" && !mentionBot && !repliedToBot) {
		logger.debug("Slack channel message ignored: bot was not mentioned", { channel, messageId: ts });
		return;
	}

	let historyContext: SlackContextResult | undefined;
	if (!isThreadReply && options.fetchHistory && (!isDm || options.historyInDms === true)) {
		try {
			const history = await options.fetchHistory(ref);
			if (history && history.kind !== "unavailable" && history.messages.length > 0) historyContext = history;
		} catch (error) {
			logger.warn("Slack channel history fetch failed", {
				channelId: channel,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	const attachments = await slackAttachmentsFor(event.files, ts, options);
	const body = renderSlackText(rawText, mentions, botUserId);
	if (body === "" && attachments.length === 0) return;

	const senderId =
		typeof event.user === "string" && event.user !== ""
			? event.user
			: typeof event.bot_id === "string" && event.bot_id !== ""
				? event.bot_id
				: undefined;
	const senderName =
		typeof event.username === "string" && event.username !== ""
			? event.username
			: typeof event.bot_profile?.name === "string" && event.bot_profile.name !== ""
				? event.bot_profile.name
				: undefined;
	const chatMeta = !isDm ? options.chatMeta?.get(channel) : undefined;
	const teamId = options.teamId ?? (typeof event.team === "string" && event.team !== "" ? event.team : undefined);
	const replyParts: string[] = [];
	if (context) {
		const rendered = formatSlackContext(context, ref);
		if (rendered !== "") replyParts.push(rendered);
	}
	if (historyContext) {
		const rendered = formatSlackContext(historyContext, ref);
		if (rendered !== "") replyParts.push(rendered);
	}
	const replyContext = replyParts.join("\n\n");
	const created = parseSlackTs(ts) ?? (options.now ?? Date.now)();
	options.onMessage({
		peer: channel,
		chatType,
		...(chatMeta?.name ? { chatName: chatMeta.name } : {}),
		...(chatMeta?.external === undefined ? {} : { chatExternal: chatMeta.external }),
		...(senderId ? { senderId } : {}),
		...(senderName ? { senderName } : {}),
		senderType: isBot ? "bot" : "user",
		body,
		messageId: ts,
		...(isThreadReply && threadTs ? { threadId: threadTs, replyToMessageId: threadTs, rootMessageId: threadTs } : {}),
		...(mentions.length > 0 ? { mentions } : {}),
		...(replyContext !== "" ? { replyContext } : {}),
		...(attachments.length > 0 ? { attachments } : {}),
		...(teamId ? { allowKeys: [`team:${teamId}`] } : {}),
		ts: created,
	});
}

export interface SlackMembershipOptions {
	/** Bot user id; only events about the bound bot itself become membership events. */
	botUserId: string;
	onMembership: (event: ChannelMembershipEvent) => void;
	conversation?: SlackConversation;
}

/** Normalize a bot `member_joined_channel` / `member_left_channel` event. */
export function receiveSlackMembership(event: SlackMessageEvent, options: SlackMembershipOptions): boolean {
	const type = event.type;
	if (type !== "member_joined_channel" && type !== "member_left_channel") return false;
	const channel = typeof event.channel === "string" ? event.channel : "";
	if (channel === "" || event.user !== options.botUserId) return false;
	const ts = parseSlackTs(event.ts) ?? parseSlackTs(event.event_ts);
	options.onMembership({
		conversationId: channel,
		kind: classifySlackChatType(event.channel_type, channel),
		change: type === "member_joined_channel" ? "joined" : "left",
		...(event.user ? { memberId: event.user } : {}),
		self: true,
		...(ts === undefined ? {} : { ts }),
		...(options.conversation ? { conversation: options.conversation } : {}),
	});
	return true;
}

export interface SlackSendOptions extends ChannelSendOptions {
	/** Wait seam for 429 retries (tests). */
	sleep?: (ms: number) => Promise<void>;
}

/** Send text through `chat.postMessage`, splitting at Slack's message limit. */
export async function sendSlackText(
	api: SlackWebApi,
	to: string,
	text: string,
	options?: SlackSendOptions,
): Promise<void> {
	const chunks = splitText(text, MAX_TEXT);
	const threadTs =
		options?.threadId !== undefined && options.threadId !== ""
			? options.threadId
			: options?.replyToMessageId !== undefined && options.replyToMessageId !== ""
				? options.replyToMessageId
				: undefined;
	for (const chunk of chunks) {
		await api.postMessage({
			channel: to,
			text: chunk,
			...(threadTs ? { thread_ts: threadTs } : {}),
		});
	}
}

export interface SlackFileInput {
	data: Uint8Array;
	name: string;
	mime?: string;
}

/** Upload one file with the external upload flow (`files.uploadV2` steps). */
export async function sendSlackFile(
	api: SlackWebApi,
	to: string,
	file: SlackFileInput,
	options?: { caption?: string; threadId?: string },
): Promise<void> {
	const ticket = await api.getUploadUrlExternal({
		filename: file.name,
		length: file.data.byteLength,
	});
	if (typeof ticket.upload_url !== "string" || ticket.upload_url === "") {
		throw new Error("Slack files.getUploadURLExternal returned no upload_url");
	}
	if (typeof ticket.file_id !== "string" || ticket.file_id === "") {
		throw new Error("Slack files.getUploadURLExternal returned no file_id");
	}
	await api.uploadExternal(ticket.upload_url, file.data);
	await api.completeUploadExternal({
		files: [{ id: ticket.file_id, title: file.name }],
		channel_id: to,
		...(options?.caption && options.caption !== "" ? { initial_comment: options.caption } : {}),
		...(options?.threadId ? { thread_ts: options.threadId } : {}),
	});
}

export interface SlackChannelOptions {
	instanceId?: string;
	botToken: string;
	/** App-level token (`xapp-…`) with `connections:write` for Socket Mode. */
	appToken: string;
	onMessage: SlackInboundHandler;
	attachmentDir?: string;
	maxAttachmentBytes?: number;
	maxAttachments?: number;
	/** See {@link SlackGroupMode}. Default `"mention"`. */
	groupMode?: SlackGroupMode;
	/** Deliver messages authored by other bots. Default false; own bot never. */
	respondToBots?: boolean;
	/** Recent channel history injected once per channel/thread; 0 disables. */
	historyLimit?: number;
	historyMaxChars?: number;
	/** Backfill DM history too (default false). */
	historyInDms?: boolean;
	/** Bot join/leave notifications (`member_joined_channel` / `member_left_channel`). */
	onMembershipChange?: (event: ChannelMembershipEvent) => void;
	/** Pin the bot user id (tests / offline configs); normally resolved by `auth.test`. */
	botUserId?: string;
	botId?: string;
	/** Test seams. */
	apiBase?: string;
	fetch?: typeof globalThis.fetch;
	createSocket?: SocketFactory;
	sleep?: (ms: number) => Promise<void>;
	random?: () => number;
	maxReconnectAttempts?: number;
}

export interface SlackSocketFrame {
	type?: string;
	envelope_id?: string;
	accepts_response_payload?: boolean;
	reason?: string;
	payload?: {
		type?: string;
		team_id?: string;
		api_app_id?: string;
		event_id?: string;
		event?: SlackMessageEvent;
		[key: string]: unknown;
	};
	[key: string]: unknown;
}

function slackConversationFromPayload(item: SlackChannelPayload, teamId?: string): SlackConversation | undefined {
	const id = typeof item.id === "string" && item.id !== "" ? item.id : "";
	if (id === "") return undefined;
	const isIm = item.is_im === true;
	const kind = isIm ? "dm" : item.is_mpim === true ? "group" : "channel";
	const name = typeof item.name === "string" && item.name !== "" ? item.name : undefined;
	const external =
		item.is_ext_shared === true ||
		item.is_org_shared === true ||
		(Array.isArray(item.shared_team_ids) && item.shared_team_ids.length > 1);
	const resolvedTeam =
		typeof item.context_team_id === "string" && item.context_team_id !== "" ? item.context_team_id : teamId;
	return {
		id,
		kind,
		external,
		...(kind !== "dm" && name ? { name, title: name } : {}),
		...(typeof item.num_members === "number" && Number.isFinite(item.num_members)
			? { memberCount: item.num_members }
			: {}),
		...(typeof item.is_private === "boolean" ? { isPrivate: item.is_private } : {}),
		...(typeof item.is_member === "boolean" ? { isMember: item.is_member } : {}),
		...(resolvedTeam ? { teamId: resolvedTeam } : {}),
	};
}

export class SlackChannel implements ChatChannel {
	readonly id: string;
	readonly platform = "slack" as const;
	readonly capabilities: ChannelCapabilities = {
		maxTextLength: MAX_TEXT,
		supportsImages: true,
		supportsFiles: true,
		supportsTyping: false,
	};

	readonly #botToken: string;
	readonly #appToken: string;
	readonly #onMessage: SlackInboundHandler;
	readonly #attachmentDir: string | undefined;
	readonly #maxAttachmentBytes: number | undefined;
	readonly #maxAttachments: number | undefined;
	readonly #groupMode: SlackGroupMode;
	readonly #respondToBots: boolean;
	readonly #historyLimit: number;
	readonly #historyMaxChars: number;
	readonly #historyInDms: boolean;
	readonly #onMembershipChange: ((event: ChannelMembershipEvent) => void) | undefined;
	readonly #fetch: typeof globalThis.fetch;
	readonly #createSocket: SocketFactory;
	readonly #sleep: (ms: number) => Promise<void>;
	readonly #random: () => number;
	readonly #maxReconnectAttempts: number;
	readonly #pinnedBotUserId: string | undefined;
	readonly #pinnedBotId: string | undefined;
	readonly #api: SlackWebApi;
	readonly #appApi: SlackWebApi;
	readonly #chatMeta = new Map<string, SlackChatMeta>();
	readonly #historySeeded = new Set<string>();
	readonly #seenEvents = new Set<string>();
	#identity: SlackIdentity | null = null;
	#identityPromise: Promise<SlackIdentity> | null = null;
	#botUserId = "";
	#botId = "";
	#socket: SocketLike | null = null;
	#started = false;
	#closed = false;
	#reconnectAttempts = 0;
	#reconnectTask: Promise<void> | null = null;
	#health: ChannelHealth = { state: "stopped", since: Date.now() };

	constructor(options: SlackChannelOptions) {
		this.id = options.instanceId ?? "slack";
		this.#botToken = options.botToken.trim();
		this.#appToken = options.appToken.trim();
		this.#onMessage = options.onMessage;
		this.#attachmentDir = options.attachmentDir;
		this.#maxAttachmentBytes = options.maxAttachmentBytes;
		this.#maxAttachments = options.maxAttachments;
		this.#groupMode = options.groupMode === "all" ? "all" : "mention";
		this.#respondToBots = options.respondToBots === true;
		const requestedHistory = options.historyLimit ?? DEFAULT_HISTORY_LIMIT;
		this.#historyLimit = Number.isFinite(requestedHistory)
			? Math.min(MAX_HISTORY_LIMIT, Math.max(0, Math.trunc(requestedHistory)))
			: DEFAULT_HISTORY_LIMIT;
		this.#historyMaxChars = options.historyMaxChars ?? DEFAULT_HISTORY_MAX_CHARS;
		this.#historyInDms = options.historyInDms === true;
		this.#onMembershipChange = options.onMembershipChange;
		this.#fetch = options.fetch ?? globalThis.fetch;
		this.#createSocket = options.createSocket ?? bunSocketFactory;
		this.#sleep =
			options.sleep ??
			(ms => {
				const { promise, resolve } = Promise.withResolvers<void>();
				setTimeout(resolve, ms);
				return promise;
			});
		this.#random = options.random ?? Math.random;
		this.#maxReconnectAttempts = options.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS;
		this.#pinnedBotUserId = options.botUserId;
		this.#pinnedBotId = options.botId;
		if (options.botUserId) this.#botUserId = options.botUserId;
		if (options.botId) this.#botId = options.botId;
		const shared: SlackWebApiOptions = {
			token: this.#botToken,
			...(options.apiBase ? { baseUrl: options.apiBase } : {}),
			fetch: this.#fetch,
			sleep: this.#sleep,
		};
		this.#api = new SlackWebApi(shared);
		this.#appApi = new SlackWebApi({ ...shared, token: this.#appToken });
	}

	getHealth(): ChannelHealth {
		return { ...this.#health };
	}

	#setHealth(state: ChannelHealthState, detail?: string, lastError?: string): void {
		this.#health = {
			state,
			since: Date.now(),
			...(detail ? { detail } : {}),
			...(lastError ? { lastError } : {}),
			...(this.#health.lastInboundAt === undefined ? {} : { lastInboundAt: this.#health.lastInboundAt }),
		};
	}

	#markInbound(): void {
		this.#health = { ...this.#health, lastInboundAt: Date.now() };
	}

	#rememberChatMeta(conversation: SlackConversation): void {
		if (conversation.kind === "dm") return;
		if (conversation.name === undefined && conversation.external === undefined) return;
		const previous = this.#chatMeta.get(conversation.id);
		this.#chatMeta.set(conversation.id, {
			...(previous?.name === undefined ? {} : { name: previous.name }),
			...(previous?.external === undefined ? {} : { external: previous.external }),
			...(conversation.name === undefined ? {} : { name: conversation.name }),
			external: conversation.external,
		});
	}

	/** Resolve the bot identity via `auth.test`; cached until the connection stops. */
	async getIdentity(): Promise<SlackIdentity> {
		if (this.#identity) return this.#identity;
		if (!this.#identityPromise) {
			this.#identityPromise = this.#api
				.authTest()
				.then(result => {
					const identity = slackIdentityFromAuthTest(result, this.id);
					this.#identity = identity;
					if (this.#pinnedBotUserId === undefined && this.#botUserId === "") this.#botUserId = identity.userId;
					if (this.#pinnedBotId === undefined && this.#botId === "" && identity.botId)
						this.#botId = identity.botId;
					return identity;
				})
				.catch(error => {
					this.#identityPromise = null;
					throw error;
				});
		}
		return this.#identityPromise;
	}

	async #collectConversations(
		call: (cursor?: string) => Promise<SlackConversationListResponse>,
	): Promise<SlackChannelPayload[]> {
		const items: SlackChannelPayload[] = [];
		let cursor: string | undefined;
		for (let page = 0; page < MAX_CONVERSATION_PAGES; page++) {
			const result = await call(cursor);
			if (Array.isArray(result.channels)) items.push(...result.channels);
			if (items.length >= MAX_CONVERSATIONS) break;
			const next =
				typeof result.response_metadata?.next_cursor === "string" ? result.response_metadata.next_cursor : "";
			if (next === "" || next === cursor) break;
			cursor = next;
		}
		return items.slice(0, MAX_CONVERSATIONS);
	}

	/** List channels from `conversations.list` plus DMs/group DMs from `users.conversations`. */
	async listConversations(): Promise<SlackConversation[]> {
		const teamId = this.#identity?.teamId;
		const listed = await this.#collectConversations(cursor =>
			this.#api.conversationsList({
				types: SLACK_CONVERSATION_TYPES,
				exclude_archived: true,
				limit: 200,
				...(cursor ? { cursor } : {}),
			}),
		);
		const member = await this.#collectConversations(cursor =>
			this.#api
				.usersConversations({
					types: SLACK_CONVERSATION_TYPES,
					exclude_archived: true,
					limit: 200,
					...(cursor ? { cursor } : {}),
				})
				.catch(error => {
					logger.warn("Slack users.conversations failed", {
						error: error instanceof Error ? error.message : String(error),
					});
					return { channels: [] } satisfies SlackConversationListResponse;
				}),
		);
		const byId = new Map<string, SlackChannelPayload>();
		for (const item of [...listed, ...member]) {
			const id = typeof item.id === "string" ? item.id : "";
			if (id === "" || byId.has(id)) continue;
			byId.set(id, item);
		}
		const conversations: SlackConversation[] = [];
		for (const item of byId.values()) {
			const conversation = slackConversationFromPayload(item, teamId);
			if (!conversation) continue;
			conversations.push(conversation);
			this.#rememberChatMeta(conversation);
		}
		conversations.sort((left, right) =>
			left.kind === right.kind ? left.id.localeCompare(right.id) : left.kind.localeCompare(right.kind),
		);
		return conversations;
	}

	/** Fetch one conversation's metadata via `conversations.info`. */
	async getConversation(conversationId: string): Promise<SlackConversation | undefined> {
		try {
			const result = await this.#api.conversationsInfo({
				channel: conversationId,
				include_num_members: true,
			});
			const item = result.channel;
			if (!item) return undefined;
			const conversation = slackConversationFromPayload(
				{ ...item, id: item.id ?? conversationId },
				this.#identity?.teamId,
			);
			if (conversation) this.#rememberChatMeta(conversation);
			return conversation;
		} catch (error) {
			if (
				error instanceof SlackApiError &&
				(error.errorCode === "channel_not_found" || error.errorCode === "not_in_channel")
			) {
				return undefined;
			}
			throw error;
		}
	}

	async start(): Promise<void> {
		if (this.#started) return;
		this.#started = true;
		this.#closed = false;
		this.#setHealth("connecting", "validating Slack credentials");
		try {
			if (!isSlackBotToken(this.#botToken)) {
				throw new SlackApiError("config", 'Slack bot token must start with "xoxb-"', {
					errorCode: "invalid_auth",
				});
			}
			if (!isSlackAppToken(this.#appToken)) {
				throw new SlackApiError("config", 'Slack app-level token must start with "xapp-"', {
					errorCode: "invalid_auth",
				});
			}
			await this.getIdentity();
			await this.#dial();
		} catch (error) {
			this.#started = false;
			const message = error instanceof Error ? error.message : String(error);
			this.#setHealth(isSlackAuthFailure(error) ? "auth-failed" : "degraded", undefined, message);
			throw error;
		}
	}

	async stop(): Promise<void> {
		if (!this.#started) return;
		this.#started = false;
		this.#closed = true;
		const socket = this.#socket;
		this.#socket = null;
		try {
			socket?.close(1000, "channel stopped");
		} catch (error) {
			logger.warn("Slack socket close failed", {
				error: error instanceof Error ? error.message : String(error),
			});
		}
		this.#setHealth("stopped");
		this.#identity = null;
		this.#identityPromise = null;
		this.#historySeeded.clear();
		this.#seenEvents.clear();
	}

	/** Open one Socket Mode connection; resolves once the WebSocket opens. */
	async #dial(): Promise<void> {
		const opened = await this.#appApi.appsConnectionsOpen();
		if (typeof opened.url !== "string" || opened.url === "") {
			throw new Error("Slack apps.connections.open returned no socket URL");
		}
		const { promise, resolve, reject } = Promise.withResolvers<void>();
		let settled = false;
		let socket: SocketLike;
		try {
			socket = this.#createSocket(opened.url, {});
		} catch (error) {
			reject(error instanceof Error ? error : new Error(String(error)));
			return promise;
		}
		this.#socket = socket;
		socket.onOpen(() => {
			if (settled) return;
			settled = true;
			this.#setHealth("connecting", "socket mode open");
			resolve();
		});
		socket.onError(error => {
			const message = error instanceof Error ? error.message : "Slack socket error";
			this.#setHealth("degraded", undefined, message);
			if (settled) return;
			settled = true;
			reject(new Error(`Slack socket connection failed: ${message}`));
		});
		socket.onClose((code, reason) => {
			if (this.#socket === socket) this.#socket = null;
			if (!this.#started || this.#closed) {
				this.#setHealth("stopped");
				return;
			}
			if (!settled) {
				settled = true;
				reject(new Error(`Slack socket closed before open (code ${code}${reason ? `: ${reason}` : ""})`));
			}
			this.#scheduleReconnect(`Slack socket closed (code ${code})`);
		});
		socket.onMessage(data => this.#handleFrame(data));
		return promise;
	}

	#scheduleReconnect(detail: string): void {
		if (this.#closed || !this.#started || this.#reconnectTask) return;
		this.#setHealth("connecting", detail);
		this.#reconnectTask = (async () => {
			try {
				while (this.#started && !this.#closed) {
					if (this.#reconnectAttempts >= this.#maxReconnectAttempts) {
						this.#setHealth("degraded", "reconnect attempts exhausted");
						return;
					}
					const attempt = this.#reconnectAttempts++;
					const delay = Math.min(30_000, 1_000 * 2 ** attempt) * (0.8 + this.#random() * 0.4);
					await this.#sleep(Math.round(delay));
					if (this.#closed || !this.#started) return;
					try {
						await this.#dial();
						return;
					} catch (error) {
						const message = error instanceof Error ? error.message : String(error);
						if (isSlackAuthFailure(error)) {
							this.#setHealth("auth-failed", undefined, message);
							return;
						}
						this.#setHealth("degraded", undefined, message);
					}
				}
			} finally {
				this.#reconnectTask = null;
			}
		})();
	}

	#rememberEvent(key: string): boolean {
		if (this.#seenEvents.has(key)) return false;
		this.#seenEvents.add(key);
		if (this.#seenEvents.size > MAX_SEEN_EVENTS) {
			const oldest = this.#seenEvents.values().next();
			if (!oldest.done) this.#seenEvents.delete(oldest.value);
		}
		return true;
	}

	#handleFrame(raw: string): void {
		let frame: SlackSocketFrame;
		try {
			frame = JSON.parse(raw) as SlackSocketFrame;
		} catch {
			return;
		}
		if (typeof frame.envelope_id === "string" && frame.envelope_id !== "") {
			if (socketOpen(this.#socket)) {
				this.#socket?.send(JSON.stringify({ envelope_id: frame.envelope_id }));
			}
		}
		if (frame.type === "hello") {
			this.#reconnectAttempts = 0;
			this.#setHealth("ready", "socket mode connected");
			return;
		}
		if (frame.type === "disconnect") {
			const reason = typeof frame.reason === "string" ? frame.reason : "reconnect requested";
			this.#setHealth("connecting", `Slack disconnect: ${reason}`);
			try {
				this.#socket?.close(1000, "slack disconnect");
			} catch (error) {
				logger.warn("Slack socket close after disconnect failed", {
					error: error instanceof Error ? error.message : String(error),
				});
			}
			this.#scheduleReconnect(`Slack disconnect: ${reason}`);
			return;
		}
		if (frame.type === "events_api" && frame.payload) {
			const payload = frame.payload;
			void this.#handleEventPayload(payload).catch(error => {
				logger.warn("Slack inbound delivery failed", {
					error: error instanceof Error ? error.message : String(error),
				});
			});
		}
	}

	async #handleEventPayload(payload: NonNullable<SlackSocketFrame["payload"]>): Promise<void> {
		const event = payload.event;
		if (!event || typeof event !== "object") return;
		const type = event.type;
		const channel = typeof event.channel === "string" ? event.channel : undefined;
		const ts =
			typeof event.ts === "string" && event.ts !== ""
				? event.ts
				: typeof event.event_ts === "string"
					? event.event_ts
					: undefined;
		const messageLike = type === "message" || type === "app_mention";
		const dedupeKey =
			messageLike && channel && ts
				? `message:${channel}:${ts}`
				: (typeof payload.event_id === "string" && payload.event_id !== "" ? payload.event_id : "") ||
					`${type ?? "event"}:${channel ?? ""}:${event.user ?? ""}:${ts ?? ""}`;
		if (!this.#rememberEvent(dedupeKey)) return;

		const teamId =
			(typeof payload.team_id === "string" && payload.team_id !== "" ? payload.team_id : undefined) ??
			(typeof event.team === "string" && event.team !== "" ? event.team : undefined) ??
			this.#identity?.teamId;

		if (!messageLike) {
			if (this.#botUserId !== "" && this.#onMembershipChange) {
				const conversation = channel
					? this.#conversationForMembership(channel, classifySlackChatType(event.channel_type, channel))
					: undefined;
				receiveSlackMembership(event, {
					botUserId: this.#botUserId,
					onMembership: membership => this.#onMembershipChange?.(membership),
					...(conversation ? { conversation } : {}),
				});
			}
			return;
		}

		const historyLimit = this.#historyLimit;
		await receiveSlackEvent(event, {
			onMessage: message => {
				if (!this.#started) return;
				this.#markInbound();
				this.#onMessage(message);
			},
			botToken: this.#botToken,
			...(this.#botUserId !== "" ? { botUserId: this.#botUserId } : {}),
			...(this.#botId !== "" ? { botId: this.#botId } : {}),
			...(this.#attachmentDir ? { attachmentDir: this.#attachmentDir } : {}),
			...(this.#maxAttachmentBytes === undefined ? {} : { maxAttachmentBytes: this.#maxAttachmentBytes }),
			...(this.#maxAttachments === undefined ? {} : { maxAttachments: this.#maxAttachments }),
			groupMode: this.#groupMode,
			...(this.#respondToBots ? { respondToBots: true } : {}),
			...(this.#historyInDms ? { historyInDms: true } : {}),
			chatMeta: this.#chatMeta,
			fetch: this.#fetch,
			...(teamId ? { teamId } : {}),
			fetchContext: ref => fetchSlackThreadContext(this.#api, ref, { limit: DEFAULT_CONTEXT_LIMIT }),
			...(historyLimit > 0
				? {
						fetchHistory: ref => {
							if (this.#historySeeded.has(ref.channelId)) return Promise.resolve(undefined);
							this.#historySeeded.add(ref.channelId);
							return fetchSlackConversationHistory(this.#api, ref, {
								limit: historyLimit,
								maxChars: this.#historyMaxChars,
							});
						},
					}
				: {}),
		});
	}

	#conversationForMembership(channelId: string, kind: SlackConversation["kind"]): SlackConversation | undefined {
		const meta = this.#chatMeta.get(channelId);
		if (!meta) return undefined;
		return {
			id: channelId,
			kind,
			external: meta.external === true,
			...(meta.name ? { name: meta.name, title: meta.name } : {}),
		};
	}

	async sendText(to: string, text: string, options?: ChannelSendOptions): Promise<void> {
		await sendSlackText(this.#api, to, text, options);
	}

	async sendImage(to: string, image: ChatImage, caption?: string): Promise<void> {
		await sendSlackFile(
			this.#api,
			to,
			{
				data: image.data,
				name: image.mime === "image/jpeg" ? "image.jpg" : "image.png",
				mime: image.mime,
			},
			caption ? { caption } : undefined,
		);
	}

	async sendFile(
		to: string,
		file: { data: Uint8Array; name: string; mime?: string },
		caption?: string,
	): Promise<void> {
		await sendSlackFile(this.#api, to, file, caption ? { caption } : undefined);
	}
}
