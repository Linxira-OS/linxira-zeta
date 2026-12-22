/**
 * IM instance / agent-profile / binding schema (ADR-IM-0007).
 *
 * This module owns the persisted shapes and their validation. `web-config.ts`
 * stores them; the runtime and gateway consume them. There is no legacy
 * runtime shape: the loader migrates the old `channels.<platform>` /
 * `remote.sessionMappings` form once and removes it.
 */

import { createHash } from "node:crypto";
import { channelCredentialFingerprint, isSlackAppToken, isSlackBotToken } from "@linxiraos/pi-channels";

export type ChannelPlatform = "wechat" | "feishu" | "telegram" | "discord" | "qq" | "slack";

export interface WeChatCredentials {
	botToken?: string;
	ilinkBotId?: string;
	ilinkUserId?: string;
	baseUrl?: string;
	endpoint?: string;
}
export interface FeishuCredentials {
	appId?: string;
	appSecret?: string;
	domain?: "feishu" | "lark";
}
export interface TelegramCredentials {
	botToken?: string;
}
export interface DiscordCredentials {
	botToken?: string;
	allowedChannels?: string[];
	allowedUsers?: string[];
}
export interface QqCredentials {
	endpoint?: string;
	token?: string;
	mode?: "forward" | "reverse";
	port?: number;
	selfId?: string;
	allowedGroups?: string[];
	allowedUsers?: string[];
}
/** Slack Socket Mode: bot token (`xoxb-`) + app-level token (`xapp-`). */
export interface SlackCredentials {
	botToken?: string;
	appToken?: string;
}

/**
 * Slack OAuth v2 app client configuration used by the browser login
 * (`channels login <id> --oauth`). Separate from the runtime tokens so logout
 * clears only the channel credentials; `clientSecret` is masked wherever
 * credentials are masked.
 */
export interface SlackOAuthSettings {
	clientId?: string;
	clientSecret?: string;
	/** Exact redirect URI advertised to Slack; absent uses the 127.0.0.1 loopback callback. */
	redirectUri?: string;
	/** Comma/space separated bot scopes requested during installation. */
	scopes?: string;
	/** Opt into PKCE (requires the Slack app's PKCE setting). */
	pkce?: boolean;
	/** Local callback port when `redirectUri` is forwarded from a tunnel. */
	callbackPort?: number;
	callbackPath?: string;
}

export type ChannelCredentials =
	| WeChatCredentials
	| FeishuCredentials
	| TelegramCredentials
	| DiscordCredentials
	| QqCredentials
	| SlackCredentials;

export interface ChannelInstanceConfig {
	id: string;
	platform: ChannelPlatform;
	label: string;
	note?: string;
	enabled: boolean;
	agentProfile: string;
	allow: { peers: string[]; users?: string[]; mode?: "allowlist" | "all" };
	credentials: Record<string, unknown>;
	options?: {
		peerTokens?: Record<string, string>;
		/** Feishu/Slack group receive policy; `all` needs the platform's full-message receive scope. */
		groupMode?: "mention" | "all";
		/** Feishu/Slack: answer messages authored by other bots. Default false. */
		respondToBots?: boolean;
		/** Slack OAuth v2 app client settings for the browser install flow. */
		slackOAuth?: SlackOAuthSettings;
	};
}

export type ImTarget = { kind: "workspace"; workspace: "main" | string };

/**
 * Which room a binding routes into. Absent means the bound main session only:
 * a normal user turn in, a normal assistant turn out. `team` is the main's
 * first-level Team room (main + direct workers), `mains` is its peer mains
 * room. Nested subagents are never room members.
 */
export type ImRoomMode = "team" | "mains";
export const IM_ROOM_MODES: readonly ImRoomMode[] = ["team", "mains"];

/** User-facing label for one binding room mode. */
export function imRoomModeLabel(mode: ImRoomMode | undefined): string {
	switch (mode) {
		case "team":
			return "Team group";
		case "mains":
			return "Main peers";
		default:
			return "Main only";
	}
}

/**
 * Who receives one inbound message after a room binding appends its IM-user
 * event. Absent means the bound main, which keeps old room bindings unchanged.
 * `agent` names a direct first-level child of the main that owns the room;
 * nested and foreign workers are rejected at delivery time. `room` is an
 * explicit room-wide target: the main coordinates, and the external platform
 * never selects a member.
 */
export type ImBindingDelivery =
	| { readonly kind: "main" }
	| { readonly kind: "room" }
	| { readonly kind: "agent"; readonly agentId: string };

export type ImAgentPreset = "companion" | "read-only-chat" | "roleplay";

export interface ImAgentTools {
	preset?: ImAgentPreset;
	builtin: string[];
	extensions: string[];
	customTools: string[];
	mcpServers: string[];
	skills: string[];
	commands: string[];
	approvalMode?: "always-ask" | "write" | "yolo";
}

export interface ImAgentProfile {
	id: string;
	label: string;
	persona: { mode: "file" | "inline" | "workspace"; file?: string; text?: string };
	model?: { provider: string; model: string };
	location: ImTarget;
	tools: ImAgentTools;
	memory: {
		backend?: "off" | "local" | "hindsight" | "mnemopi" | "sharpshooter";
		namespace?: string;
		workspaceContext?: boolean;
	};
}

export type ImBindingRole = "answer" | "mention" | "observe";

export interface ImBinding {
	id: string;
	instanceId: string;
	platform: ChannelPlatform;
	chatId: string;
	threadId?: string;
	userId?: string;
	agentProfileId: string;
	/**
	 * Canonical conversation key. Several bindings may name the same value when
	 * their target, profile and model agree: that is an explicit shared Agent
	 * conversation, not a second transcript. Distinct values never merge just
	 * because they use the same profile.
	 */
	sessionId: string;
	target: ImTarget;
	/** Absent = main-only. A room binding requires a registered main conversation. */
	room?: ImRoomMode;
	/**
	 * Inbound recipient inside a room binding. Absent = the bound main; old
	 * Main-only/Team/Main-peers rows keep their existing behavior. When
	 * `delivery` is present without `room`, the owner's Team room is implied;
	 * a first-level target is resolved against that live owner.
	 */
	delivery?: ImBindingDelivery;
	role: ImBindingRole;
	lang?: "zh" | "en";
	model?: { provider: string; model: string };
	createdAt: string;
	needsReview?: boolean;
	needsReviewReason?: string;
}

/**
 * The room a binding actually routes into. An explicit `room` wins; a
 * `delivery` target without one implies the owner's Team room, matching the
 * validator. Rows without either are Main only.
 */
export function imBindingRoom(binding: Pick<ImBinding, "room" | "delivery">): ImRoomMode | undefined {
	return binding.room ?? (binding.delivery ? "team" : undefined);
}

/**
 * The conversation-side facts a binding must agree with when it shares a
 * `sessionId`. `WebConfig` passes the current bot-session entries; the
 * validator never invents an entry for a binding that has not materialized
 * yet (that first binding creates the conversation).
 */
export interface ImSessionOwnershipSnapshot {
	id: string;
	target?: ImTarget;
	agentProfileId?: string;
	model?: { provider: string; model: string };
}

/** Comparable model identity; `undefined` means "inherit the conversation". */
export function imModelKey(model: { provider: string; model: string } | undefined): string | undefined {
	return model === undefined ? undefined : `${model.provider}/${model.model}`;
}

export const CHANNEL_PLATFORMS: readonly ChannelPlatform[] = ["wechat", "feishu", "telegram", "discord", "qq", "slack"];
export const IM_AGENT_PRESETS: readonly ImAgentPreset[] = ["companion", "read-only-chat", "roleplay"];
export const INSTANCE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
export const BINDING_ID_RE = /^b_[0-9a-f]{16}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

export interface ConfigIssue {
	path: string;
	message: string;
}

export class ImConfigError extends Error {
	readonly issues: ConfigIssue[];
	constructor(issues: ConfigIssue[]) {
		super(issues.map(issue => `${issue.path}: ${issue.message}`).join("; "));
		this.name = "ImConfigError";
		this.issues = issues;
	}
}

function record(value: unknown): Record<string, unknown> | null {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}
function text(value: unknown): string | null {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
/**
 * Whether a value can be persisted as a binding key component: a non-empty
 * trimmed string without control characters. Legacy rows that fail this must
 * be healed away, never silently joined into a key.
 */
export function isPersistableKeyText(value: unknown): value is string {
	return typeof value === "string" && value.trim() !== "" && !CONTROL_RE.test(value.trim());
}

/** A key component that can be joined without ambiguity. */
function keyText(value: unknown, pathName: string, issues: ConfigIssue[]): string | null {
	const parsed = text(value);
	if (parsed === null) return null;
	if (CONTROL_RE.test(parsed)) {
		issues.push({ path: pathName, message: "must not contain control characters" });
		return null;
	}
	return parsed;
}
function strings(
	value: unknown,
	pathName: string,
	issues: ConfigIssue[],
	options: { optional?: boolean } = {},
): string[] {
	if (value === undefined && options.optional) return [];
	if (!Array.isArray(value) || value.some(item => typeof item !== "string")) {
		issues.push({ path: pathName, message: "expected an array of strings" });
		return [];
	}
	return value as string[];
}
function isPlatform(value: unknown): value is ChannelPlatform {
	return typeof value === "string" && (CHANNEL_PLATFORMS as readonly string[]).includes(value);
}
function isPreset(value: unknown): value is ImAgentPreset {
	return typeof value === "string" && (IM_AGENT_PRESETS as readonly string[]).includes(value);
}

export function credentialFields(platform: ChannelPlatform): string[] {
	switch (platform) {
		case "wechat":
			return ["botToken", "ilinkBotId", "ilinkUserId", "baseUrl", "endpoint"];
		case "feishu":
			return ["appId", "appSecret", "domain"];
		case "telegram":
			return ["botToken"];
		case "discord":
			return ["botToken", "allowedChannels", "allowedUsers"];
		case "qq":
			return ["endpoint", "token", "mode", "port", "selfId", "allowedGroups", "allowedUsers"];
		case "slack":
			return ["botToken", "appToken"];
	}
}

function validateTarget(value: unknown, pathName: string, issues: ConfigIssue[]): ImTarget | undefined {
	const rec = record(value);
	if (!rec) {
		issues.push({ path: pathName, message: "expected a target object" });
		return undefined;
	}
	let kind = text(rec.kind);
	const key = text(rec.targetKey) ?? text(rec.key);
	if (key && kind === null) kind = key.split(":", 1)[0] ?? null;
	if (key && !rec.workspace) {
		const [prefix, rest] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
		if (prefix === "workspace" && rest) return { kind: "workspace", workspace: rest };
		issues.push({ path: pathName, message: "unrecognized targetKey" });
		return undefined;
	}
	if (kind === "workspace") {
		const workspace = text(rec.workspace);
		if (!workspace) issues.push({ path: `${pathName}.workspace`, message: "workspace is required" });
		return workspace ? { kind, workspace } : undefined;
	}
	issues.push({ path: `${pathName}.kind`, message: 'expected "workspace"' });
	return undefined;
}

/**
 * Parse the optional inbound recipient. A string shorthand keeps the common
 * `main`/`room` choices readable in YAML; the persisted object form is
 * canonical. Invalid combinations are issues rather than silent main-only
 * fallbacks.
 */
function validateDelivery(
	value: unknown,
	pathName: string,
	issues: ConfigIssue[],
	room: ImRoomMode | undefined,
	roomValid: boolean,
): ImBindingDelivery | undefined | null {
	if (value === undefined) return undefined;
	const rec = record(value);
	const kind = typeof value === "string" ? text(value) : rec ? text(rec.kind) : null;
	if (kind !== "main" && kind !== "room" && kind !== "agent") {
		issues.push({
			path: pathName,
			message: 'expected "main", "room" or { kind: "agent", agentId }',
		});
		return null;
	}
	let delivery: ImBindingDelivery;
	if (kind === "agent") {
		if (!rec || !text(rec.agentId)) {
			issues.push({ path: `${pathName}.agentId`, message: "agentId is required" });
			return null;
		}
		const agentId = keyText(rec.agentId, `${pathName}.agentId`, issues);
		if (!agentId) return null;
		delivery = { kind: "agent", agentId };
	} else {
		delivery = { kind };
	}
	if (roomValid && delivery.kind === "agent" && room !== undefined && room !== "team") {
		issues.push({ path: pathName, message: 'a first-level target requires room: "team"' });
		return null;
	}
	return delivery;
}

export function validateImAgentProfiles(value: unknown): ImAgentProfile[] {
	const issues: ConfigIssue[] = [];
	if (!Array.isArray(value)) throw new ImConfigError([{ path: "imAgents", message: "expected an array" }]);
	const ids = new Set<string>();
	const profiles: ImAgentProfile[] = [];
	for (const [index, entry] of value.entries()) {
		const p = `imAgents[${index}]`;
		const rec = record(entry);
		if (!rec) {
			issues.push({ path: p, message: "expected an object" });
			continue;
		}
		const id = text(rec.id);
		if (!id || !INSTANCE_ID_RE.test(id)) issues.push({ path: `${p}.id`, message: "invalid id" });
		else if (ids.has(id)) issues.push({ path: `${p}.id`, message: `duplicate id ${id}` });
		else ids.add(id);
		const label = text(rec.label);
		if (!label) issues.push({ path: `${p}.label`, message: "label is required" });
		const personaRec = record(rec.persona) ?? {};
		const personaMode = text(personaRec.mode) ?? "workspace";
		if (personaMode !== "file" && personaMode !== "inline" && personaMode !== "workspace") {
			issues.push({ path: `${p}.persona.mode`, message: 'expected "file", "inline" or "workspace"' });
		}
		const persona = {
			mode: personaMode as "file" | "inline" | "workspace",
			...(text(personaRec.file) ? { file: text(personaRec.file)! } : {}),
			...(text(personaRec.text) ? { text: text(personaRec.text)! } : {}),
		};
		const location = validateTarget(rec.location, `${p}.location`, issues);
		const toolsRec = record(rec.tools) ?? {};
		const preset = toolsRec.preset;
		if (preset !== undefined && !isPreset(preset))
			issues.push({ path: `${p}.tools.preset`, message: "unknown preset" });
		const tools: ImAgentTools = {
			...(preset !== undefined ? { preset: preset as ImAgentPreset } : {}),
			builtin: strings(toolsRec.builtin, `${p}.tools.builtin`, issues, { optional: true }),
			extensions: strings(toolsRec.extensions, `${p}.tools.extensions`, issues, { optional: true }),
			customTools: strings(toolsRec.customTools, `${p}.tools.customTools`, issues, { optional: true }),
			mcpServers: strings(toolsRec.mcpServers, `${p}.tools.mcpServers`, issues, { optional: true }),
			skills: strings(toolsRec.skills, `${p}.tools.skills`, issues, { optional: true }),
			commands: strings(toolsRec.commands, `${p}.tools.commands`, issues, { optional: true }),
			...(toolsRec.approvalMode === "always-ask" ||
			toolsRec.approvalMode === "write" ||
			toolsRec.approvalMode === "yolo"
				? { approvalMode: toolsRec.approvalMode }
				: {}),
		};
		const memRec = record(rec.memory) ?? {};
		const backend = text(memRec.backend);
		if (backend !== null && !["off", "local", "hindsight", "mnemopi", "sharpshooter"].includes(backend)) {
			issues.push({ path: `${p}.memory.backend`, message: "unknown backend" });
		}
		const profileModel = record(rec.model);
		const profileProvider = profileModel ? text(profileModel.provider) : null;
		const profileModelId = profileModel ? text(profileModel.model) : null;
		if (profileModel && (!profileProvider || !profileModelId)) {
			issues.push({ path: `${p}.model`, message: "provider and model are required" });
		}
		if (id && label && location) {
			profiles.push({
				id,
				label,
				persona,
				...(profileProvider && profileModelId
					? { model: { provider: profileProvider, model: profileModelId } }
					: {}),
				location,
				tools,
				memory: {
					...(backend ? { backend: backend as ImAgentProfile["memory"]["backend"] } : {}),
					...(text(memRec.namespace) ? { namespace: text(memRec.namespace)! } : {}),
					...(typeof memRec.workspaceContext === "boolean" ? { workspaceContext: memRec.workspaceContext } : {}),
				},
			});
		}
	}
	if (issues.length > 0) throw new ImConfigError(issues);
	return profiles;
}

export function validateChannelInstances(value: unknown, profiles: readonly ImAgentProfile[]): ChannelInstanceConfig[] {
	const issues: ConfigIssue[] = [];
	if (!Array.isArray(value)) throw new ImConfigError([{ path: "channels.instances", message: "expected an array" }]);
	const ids = new Set<string>();
	const profileIds = new Set(profiles.map(profile => profile.id));
	const enabledFingerprints = new Map<string, string>();
	const instances: ChannelInstanceConfig[] = [];
	for (const [index, entry] of value.entries()) {
		const p = `channels.instances[${index}]`;
		const rec = record(entry);
		if (!rec) {
			issues.push({ path: p, message: "expected an object" });
			continue;
		}
		const id = text(rec.id);
		if (!id || !INSTANCE_ID_RE.test(id)) issues.push({ path: `${p}.id`, message: "invalid id" });
		else if (ids.has(id)) issues.push({ path: `${p}.id`, message: `duplicate id ${id}` });
		else ids.add(id);
		if (!isPlatform(rec.platform)) issues.push({ path: `${p}.platform`, message: "unknown platform" });
		const label = text(rec.label);
		if (!label) issues.push({ path: `${p}.label`, message: "label is required" });
		const agentProfile = text(rec.agentProfile);
		if (!agentProfile) issues.push({ path: `${p}.agentProfile`, message: "agentProfile is required" });
		else if (!profileIds.has(agentProfile)) {
			issues.push({ path: `${p}.agentProfile`, message: `unknown profile ${agentProfile}` });
		}
		const allowRec = record(rec.allow) ?? {};
		const peers = strings(allowRec.peers, `${p}.allow.peers`, issues);
		const users = strings(allowRec.users, `${p}.allow.users`, issues, { optional: true });
		const allowMode =
			allowRec.mode === undefined || allowRec.mode === "allowlist" || allowRec.mode === "all"
				? allowRec.mode
				: (issues.push({ path: `${p}.allow.mode`, message: 'expected "allowlist" or "all"' }), undefined);
		const credentials = record(rec.credentials) ?? {};
		if (rec.platform === "slack") {
			// Missing tokens are allowed at config time (the adapter refuses to
			// start and reports "not configured"); present tokens must have the
			// right Slack prefix so a user token or app token is never mistaken
			// for the bot token.
			const botToken = credentials.botToken;
			if (
				botToken !== undefined &&
				botToken !== "" &&
				(typeof botToken !== "string" || !isSlackBotToken(botToken))
			) {
				issues.push({ path: `${p}.credentials.botToken`, message: 'Slack bot token must start with "xoxb-"' });
			}
			const appToken = credentials.appToken;
			if (
				appToken !== undefined &&
				appToken !== "" &&
				(typeof appToken !== "string" || !isSlackAppToken(appToken))
			) {
				issues.push({
					path: `${p}.credentials.appToken`,
					message: 'Slack app-level token must start with "xapp-"',
				});
			}
		}
		// One external bot account may be polled by only one enabled instance.
		// Disabled rows stay legal so an operator can stage a replacement, but
		// two enabled rows with the same platform account would double-poll the
		// platform and steal each other's updates.
		if (rec.enabled === true && id && isPlatform(rec.platform)) {
			const fingerprint = channelCredentialFingerprint({ platform: rec.platform, credentials });
			if (fingerprint !== null) {
				const existing = enabledFingerprints.get(fingerprint);
				if (existing !== undefined) {
					issues.push({
						path: `${p}.credentials`,
						message: `duplicate enabled credentials: same ${rec.platform} bot account as instance "${existing}"`,
					});
				} else {
					enabledFingerprints.set(fingerprint, id);
				}
			}
		}
		const optionsRec = record(rec.options);
		const options: NonNullable<ChannelInstanceConfig["options"]> = {};
		if (optionsRec && record(optionsRec.peerTokens)) {
			options.peerTokens = optionsRec.peerTokens as Record<string, string>;
		}
		if (optionsRec?.groupMode !== undefined) {
			if (optionsRec.groupMode === "mention" || optionsRec.groupMode === "all") {
				options.groupMode = optionsRec.groupMode;
			} else {
				issues.push({ path: `${p}.options.groupMode`, message: 'expected "mention" or "all"' });
			}
		}
		if (optionsRec?.respondToBots !== undefined) {
			if (typeof optionsRec.respondToBots === "boolean") {
				options.respondToBots = optionsRec.respondToBots;
			} else {
				issues.push({ path: `${p}.options.respondToBots`, message: "expected a boolean" });
			}
		}
		if (rec.platform === "slack" && optionsRec?.slackOAuth !== undefined) {
			const oauthRec = record(optionsRec.slackOAuth);
			if (!oauthRec) {
				issues.push({ path: `${p}.options.slackOAuth`, message: "expected an object" });
			} else {
				const slackOAuth: SlackOAuthSettings = {};
				for (const key of ["clientId", "clientSecret", "redirectUri", "scopes", "callbackPath"] as const) {
					const value = oauthRec[key];
					if (value === undefined) continue;
					if (typeof value !== "string") {
						issues.push({ path: `${p}.options.slackOAuth.${key}`, message: "expected a string" });
						continue;
					}
					const trimmed = value.trim();
					if (CONTROL_RE.test(trimmed)) {
						issues.push({
							path: `${p}.options.slackOAuth.${key}`,
							message: "must not contain control characters",
						});
						continue;
					}
					if (trimmed === "") continue;
					if (key === "redirectUri") {
						let parsed: URL | undefined;
						try {
							parsed = new URL(trimmed);
						} catch {
							parsed = undefined;
						}
						if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
							issues.push({
								path: `${p}.options.slackOAuth.redirectUri`,
								message: "Slack OAuth redirect URI must use http or https",
							});
							continue;
						}
					}
					slackOAuth[key] = trimmed;
				}
				if (oauthRec.pkce !== undefined) {
					if (typeof oauthRec.pkce === "boolean") slackOAuth.pkce = oauthRec.pkce;
					else issues.push({ path: `${p}.options.slackOAuth.pkce`, message: "expected a boolean" });
				}
				if (oauthRec.callbackPort !== undefined) {
					const port = oauthRec.callbackPort;
					if (typeof port === "number" && Number.isInteger(port) && port > 0 && port <= 65535) {
						slackOAuth.callbackPort = port;
					} else {
						issues.push({
							path: `${p}.options.slackOAuth.callbackPort`,
							message: "expected an integer port between 1 and 65535",
						});
					}
				}
				if (Object.keys(slackOAuth).length > 0) options.slackOAuth = slackOAuth;
			}
		}
		if (id && isPlatform(rec.platform) && label && agentProfile && profileIds.has(agentProfile)) {
			instances.push({
				id,
				platform: rec.platform,
				label,
				...(text(rec.note) ? { note: text(rec.note)! } : {}),
				enabled: rec.enabled === true,
				agentProfile,
				allow: {
					peers,
					...(users.length > 0 ? { users } : {}),
					...(allowMode === undefined ? {} : { mode: allowMode }),
				},
				credentials,
				...(Object.keys(options).length > 0 ? { options } : {}),
			});
		}
	}
	if (issues.length > 0) throw new ImConfigError(issues);
	return instances;
}

export function validateImBindings(
	value: unknown,
	instances: readonly ChannelInstanceConfig[],
	profiles: readonly ImAgentProfile[],
	conversations: readonly ImSessionOwnershipSnapshot[] = [],
): ImBinding[] {
	const issues: ConfigIssue[] = [];
	if (!Array.isArray(value)) throw new ImConfigError([{ path: "remote.imBindings", message: "expected an array" }]);
	const instanceById = new Map(instances.map(instance => [instance.id, instance]));
	const profileIds = new Set(profiles.map(profile => profile.id));
	const conversationById = new Map(conversations.map(conversation => [conversation.id, conversation]));
	const keys = new Set<string>();
	const bindingIds = new Set<string>();
	const sharedSessions = new Map<
		string,
		{ targetKey: string; agentProfileId: string; modelKey: string | undefined }
	>();
	const answers = new Set<string>();
	const bindings: ImBinding[] = [];
	for (const [index, entry] of value.entries()) {
		const p = `remote.imBindings[${index}]`;
		const rec = record(entry);
		if (!rec) {
			issues.push({ path: p, message: "expected an object" });
			continue;
		}
		const id = text(rec.id);
		const instanceId = text(rec.instanceId);
		const instance = instanceId ? instanceById.get(instanceId) : undefined;
		if (!id) issues.push({ path: `${p}.id`, message: "id is required" });
		else if (!BINDING_ID_RE.test(id)) issues.push({ path: `${p}.id`, message: 'expected "b_" + 16 hex' });
		else if (bindingIds.has(id)) issues.push({ path: `${p}.id`, message: `duplicate id ${id}` });
		else bindingIds.add(id);
		if (!instance) issues.push({ path: `${p}.instanceId`, message: "unknown instance" });
		const chatId = keyText(rec.chatId, `${p}.chatId`, issues);
		if (!chatId) issues.push({ path: `${p}.chatId`, message: "chatId is required" });
		const threadId = keyText(rec.threadId, `${p}.threadId`, issues);
		const userId = keyText(rec.userId, `${p}.userId`, issues);
		const profileId = text(rec.agentProfileId);
		if (!profileId || !profileIds.has(profileId))
			issues.push({ path: `${p}.agentProfileId`, message: "unknown profile" });
		// One instance is one bot credential owned by one agent profile: every
		// binding that enters through it must agree. A chat cannot select a
		// different agent on the same instance (multiple instances may still
		// belong to one agent, the opposite direction).
		if (instance && profileId && profileId !== instance.agentProfile) {
			issues.push({
				path: `${p}.agentProfileId`,
				message: `instance ${instance.id} routes only to agent profile ${instance.agentProfile}`,
			});
		}
		const sessionId = text(rec.sessionId);
		if (!sessionId) issues.push({ path: `${p}.sessionId`, message: "sessionId is required" });
		const role =
			rec.role === undefined
				? "answer"
				: rec.role === "answer" || rec.role === "mention" || rec.role === "observe"
					? rec.role
					: null;
		if (role === null) issues.push({ path: `${p}.role`, message: 'expected "answer", "mention" or "observe"' });
		if (instance && chatId) {
			const key = `${instanceId}\u0000${chatId}\u0000${threadId ?? ""}\u0000${userId ?? ""}\u0000${role ?? ""}`;
			if (keys.has(key)) issues.push({ path: p, message: "duplicate instance/chat binding" });
			keys.add(key);
			if (role === "answer") {
				const answerKey = `${instance.platform}\u0000${chatId}`;
				if (answers.has(answerKey)) {
					issues.push({
						path: `${p}.role`,
						message: "another instance already answers this chat; use mention/observe",
					});
				}
				answers.add(answerKey);
			}
		}
		const target = validateTarget(rec.target, `${p}.target`, issues);
		const room =
			rec.room === undefined
				? undefined
				: rec.room === "team" || rec.room === "mains"
					? (rec.room as ImRoomMode)
					: null;
		if (room === null) issues.push({ path: `${p}.room`, message: 'expected "team", "mains" or absent (main only)' });
		const delivery = validateDelivery(rec.delivery, `${p}.delivery`, issues, room ?? undefined, room !== null);
		// A delivery target is a room target by definition. Without an explicit
		// `room`, it belongs to the owner's Team room; old rows without
		// `delivery` keep the Main-only/room shape they were saved with.
		const effectiveRoom: ImRoomMode | undefined | null = delivery && room === undefined ? "team" : room;
		if (effectiveRoom && sessionId === "relay") {
			issues.push({
				path: `${p}.room`,
				message: "a room binding requires a registered main conversation, not the relay",
			});
		}
		const modelRec = record(rec.model);
		const modelProvider = modelRec ? text(modelRec.provider) : null;
		const modelId = modelRec ? text(modelRec.model) : null;
		if (modelRec && (!modelProvider || !modelId)) {
			issues.push({ path: `${p}.model`, message: "provider and model are required" });
		}
		const bindingModelKey =
			modelProvider && modelId ? imModelKey({ provider: modelProvider, model: modelId }) : undefined;
		if (sessionId && target && profileId) {
			const conversationKey = targetKey(target);
			const shared = sharedSessions.get(sessionId);
			if (!shared) {
				sharedSessions.set(sessionId, {
					targetKey: conversationKey,
					agentProfileId: profileId,
					modelKey: bindingModelKey,
				});
			} else {
				if (shared.targetKey !== conversationKey) {
					issues.push({
						path: `${p}.target`,
						message: "bindings sharing a sessionId must use the same target",
					});
				}
				if (shared.agentProfileId !== profileId) {
					issues.push({
						path: `${p}.agentProfileId`,
						message: "bindings sharing a sessionId must use the same agent profile",
					});
				}
				if (shared.modelKey !== undefined && bindingModelKey !== undefined && shared.modelKey !== bindingModelKey) {
					issues.push({
						path: `${p}.model`,
						message: "bindings sharing a sessionId must use the same model override",
					});
				} else if (shared.modelKey === undefined && bindingModelKey !== undefined) {
					shared.modelKey = bindingModelKey;
				}
			}
			const conversation = conversationById.get(sessionId);
			if (conversation) {
				if (conversation.target && targetKey(conversation.target) !== conversationKey) {
					issues.push({
						path: `${p}.target`,
						message: "target does not match the selected conversation's workspace",
					});
				}
				if (conversation.agentProfileId && conversation.agentProfileId !== profileId) {
					issues.push({
						path: `${p}.agentProfileId`,
						message: "agent profile does not match the selected conversation",
					});
				}
				const conversationModelKey = imModelKey(conversation.model);
				if (
					conversationModelKey !== undefined &&
					bindingModelKey !== undefined &&
					conversationModelKey !== bindingModelKey
				) {
					issues.push({
						path: `${p}.model`,
						message: "model override does not match the selected conversation",
					});
				}
			}
		}
		const createdAt = rec.createdAt === undefined ? new Date().toISOString() : text(rec.createdAt);
		if (createdAt === null || (createdAt !== null && Number.isNaN(Date.parse(createdAt)))) {
			issues.push({ path: `${p}.createdAt`, message: "expected an ISO timestamp" });
		}
		if (
			id &&
			instance &&
			chatId &&
			profileId &&
			sessionId &&
			target &&
			role !== null &&
			effectiveRoom !== null &&
			delivery !== null &&
			createdAt
		) {
			bindings.push({
				id,
				instanceId: instance.id,
				platform: instance.platform,
				chatId,
				...(threadId ? { threadId } : {}),
				...(userId ? { userId } : {}),
				agentProfileId: profileId,
				sessionId,
				target,
				...(effectiveRoom ? { room: effectiveRoom } : {}),
				...(delivery ? { delivery } : {}),
				role,
				...(rec.lang === "zh" || rec.lang === "en" ? { lang: rec.lang } : {}),
				...(modelProvider && modelId ? { model: { provider: modelProvider, model: modelId } } : {}),
				createdAt,
				...(rec.needsReview === true ? { needsReview: true } : {}),
				...(text(rec.needsReviewReason) ? { needsReviewReason: text(rec.needsReviewReason)! } : {}),
			});
		}
	}
	if (issues.length > 0) throw new ImConfigError(issues);
	return bindings;
}

export function bindingKey(binding: Pick<ImBinding, "instanceId" | "chatId" | "threadId" | "userId">): string {
	return [binding.instanceId, binding.chatId, binding.threadId ?? "", binding.userId ?? ""].join("\u0000");
}

/**
 * Runtime identity suffix for one binding+target. The persisted binding id is
 * stable across target switches; the target-scoped id keeps session, memory
 * namespace, and storage home distinct so switching workspaces never moves
 * another target's history.
 */
export function targetScopedBindingId(binding: Pick<ImBinding, "id" | "target">): string {
	return `${binding.id}:${createHash("sha1").update(targetKey(binding.target)).digest("hex").slice(0, 8)}`;
}

/** A target that cannot be resolved must fail, never fall back to relay. */
export function targetKey(target: ImTarget): string {
	return `workspace:${target.workspace}`;
}
