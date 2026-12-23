/**
 * Slack OAuth v2 installed-app browser flow for `platform: slack` channels.
 *
 * The flow opens Slack's `oauth/v2/authorize` page, receives the redirect on a
 * loopback callback (`127.0.0.1`, ephemeral port by default; an exact
 * `redirectUri`/`callbackPort` supports a tunnel or HTTPS terminator), checks
 * `state` in constant time, exchanges the code at `oauth/v2.access`, validates
 * the issued bot token (`auth.test`), and writes only the bot token into the
 * existing `channels.instances[].credentials` store.
 *
 * Slack OAuth cannot mint an app-level token (`xapp-…`): Socket Mode's token
 * is created manually in the Slack app settings and supplied with
 * `--app-token` or the follow-up prompt. When it is skipped the bot token is
 * still saved and the result reports `appTokenRequired` so the CLI/TUI can
 * explain the remaining manual step.
 */

import { CLI_BIN_NAME } from "@linxiraos/pi-utils/dirs";
import { wrapFetchForExtraCa } from "@linxiraos/pi-utils";
import {
	exchangeSlackOAuthCode,
	isSlackAppToken,
	validateSlackAppToken,
	validateSlackBotToken,
	type SlackIdentity,
	type SlackOAuthTokenGrant,
} from "@linxiraos/pi-channels";
import { OAuthCallbackFlow, type OAuthCallbackFlowOptions } from "@linxiraos/pi-ai/oauth/callback-server";
import { generatePKCE } from "@linxiraos/pi-ai/oauth/pkce";
import type { OAuthAuthInfo, OAuthController, OAuthCredentials } from "@linxiraos/pi-ai/oauth/types";
import type { WebConfig } from "../config/web-config";
import { openPath } from "../utils/open";
import { redactSecrets, type CredentialIdentity } from "./credential-login";
import type { SlackOAuthSettings } from "./im-config";

export const SLACK_OAUTH_AUTHORIZE_URL = "https://slack.com/oauth/v2/authorize";
export const SLACK_OAUTH_TOKEN_URL = "https://slack.com/api/oauth.v2.access";
export const SLACK_OAUTH_API_BASE = "https://slack.com/api";

/** Bot scopes covering the Socket Mode adapter's documented capabilities. */
export const DEFAULT_SLACK_OAUTH_SCOPES = [
	"app_mentions:read",
	"channels:history",
	"channels:read",
	"chat:write",
	"files:read",
	"files:write",
	"groups:history",
	"groups:read",
	"im:history",
	"im:read",
	"mpim:history",
	"mpim:read",
].join(",");

const DEFAULT_OAUTH_TIMEOUT_MS = 180_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const TOKEN_VALIDATION_TIMEOUT_MS = 15_000;

export interface SlackOAuthFlowConfig {
	clientId: string;
	clientSecret?: string;
	/** Exact redirect URI advertised to Slack; absent uses the loopback callback. */
	redirectUri?: string;
	/** Bot scopes requested in the authorize URL (comma or space separated). */
	scopes?: string;
	userScopes?: string;
	/** Send PKCE `code_challenge`/`code_verifier` instead of a client secret. */
	pkce?: boolean;
	callbackPort?: number;
	callbackPath?: string;
	/** How long the browser callback may take (default 180 s). */
	timeoutMs?: number;
	/** Deadline for the token exchange itself (default 30 s). */
	requestTimeoutMs?: number;
	/** Defaults to `https://slack.com/oauth/v2/authorize`. */
	authorizeUrl?: string;
	/** Defaults to `https://slack.com/api/oauth.v2.access`. */
	tokenUrl?: string;
	/** Test seam / custom transport for the token exchange. */
	fetch?: typeof globalThis.fetch;
}

function normalizeSlackScopes(raw: string | undefined, fallback: string): string {
	const scopes = (raw ?? "")
		.split(/[\s,]+/)
		.map(scope => scope.trim())
		.filter(scope => scope.length > 0);
	return scopes.length > 0 ? scopes.join(",") : fallback;
}

function resolveCallbackOptions(config: SlackOAuthFlowConfig): OAuthCallbackFlowOptions {
	const redirectUri = config.redirectUri?.trim() || undefined;
	let redirect: URL | undefined;
	if (redirectUri) {
		try {
			redirect = new URL(redirectUri);
		} catch {
			throw new Error("Slack OAuth redirect URI is not a valid URL");
		}
		if (redirect.protocol !== "http:" && redirect.protocol !== "https:") {
			throw new Error("Slack OAuth redirect URI must use http or https");
		}
		if (redirect.hash) throw new Error("Slack OAuth redirect URI must not include a fragment");
	}
	const redirectHost = redirect?.hostname.toLowerCase();
	const callbackHostname = redirectHost === "localhost" ? "localhost" : "127.0.0.1";
	const redirectPort = redirect?.port ? Number(redirect.port) : undefined;
	const preferredPort = config.callbackPort ?? redirectPort ?? 0;
	const configuredPath = config.callbackPath?.trim();
	const redirectPath = redirect?.pathname;
	const callbackPath = configuredPath
		? configuredPath.startsWith("/")
			? configuredPath
			: `/${configuredPath}`
		: redirectPath && redirectPath !== "/"
			? redirectPath
			: "/callback";
	return {
		preferredPort,
		callbackHostname,
		callbackPath,
		...(redirectUri ? { redirectUri } : {}),
		allowPortFallback: !redirectUri && config.callbackPort === undefined,
		timeoutMs: config.timeoutMs ?? DEFAULT_OAUTH_TIMEOUT_MS,
	};
}

/**
 * Slack's installed-app OAuth v2 flow. State validation, the loopback
 * callback server, manual-code fallback, and the timeout come from
 * {@link OAuthCallbackFlow}; this class supplies Slack's authorize URL,
 * optional PKCE, and `oauth.v2.access` exchange.
 */
export class SlackOAuthFlow extends OAuthCallbackFlow {
	readonly #config: SlackOAuthFlowConfig;
	readonly #fetch: typeof globalThis.fetch;
	readonly #authorizeUrl: string;
	readonly #tokenUrl: string;
	#pkce?: { verifier: string; challenge: string };
	#grantedScopes?: string;
	#grant?: SlackOAuthTokenGrant;

	constructor(config: SlackOAuthFlowConfig, ctrl: OAuthController) {
		super(ctrl, resolveCallbackOptions(config));
		this.#config = config;
		this.#fetch = config.fetch ?? (wrapFetchForExtraCa(fetch) as typeof globalThis.fetch);
		this.#authorizeUrl = config.authorizeUrl?.trim() || SLACK_OAUTH_AUTHORIZE_URL;
		this.#tokenUrl = config.tokenUrl?.trim() || SLACK_OAUTH_TOKEN_URL;
	}

	/** Last successful `oauth.v2.access` grant, including the user token if requested. */
	get grant(): SlackOAuthTokenGrant | undefined {
		return this.#grant;
	}

	get grantedScopes(): string | undefined {
		return this.#grantedScopes;
	}

	/** Bot token issued by the last exchange (never the client secret). */
	get botToken(): string | undefined {
		return this.#grant?.botToken;
	}

	/** User token from `authed_user`, when `user_scope` was requested; never persisted as the channel token. */
	get userToken(): string | undefined {
		return this.#grant?.userToken;
	}

	async generateAuthUrl(state: string, redirectUri: string): Promise<{ url: string; instructions?: string }> {
		const clientId = this.#config.clientId.trim();
		if (clientId === "") throw new Error("Slack OAuth needs a Client ID");
		const clientSecret = this.#config.clientSecret?.trim() ?? "";
		if (!this.#config.pkce && clientSecret === "") {
			throw new Error("Slack OAuth needs a Client Secret (or enable PKCE for a public Slack app client)");
		}
		const authUrl = new URL(this.#authorizeUrl);
		const params = authUrl.searchParams;
		params.set("client_id", clientId);
		params.set("scope", normalizeSlackScopes(this.#config.scopes, DEFAULT_SLACK_OAUTH_SCOPES));
		const userScopes = normalizeSlackScopes(this.#config.userScopes, "");
		if (userScopes !== "") params.set("user_scope", userScopes);
		if (this.#config.pkce) {
			const pkce = await generatePKCE();
			this.#pkce = pkce;
			params.set("code_challenge", pkce.challenge);
			params.set("code_challenge_method", "S256");
		} else {
			this.#pkce = undefined;
		}
		params.set("redirect_uri", redirectUri);
		params.set("state", state);
		return {
			url: authUrl.toString(),
			instructions: "Authorize the Slack app in your browser, then return to the terminal.",
		};
	}

	async exchangeToken(code: string, _state: string, redirectUri: string): Promise<OAuthCredentials> {
		const codeVerifier = this.#pkce?.verifier;
		this.#pkce = undefined;
		const grant = await exchangeSlackOAuthCode({
			code,
			clientId: this.#config.clientId.trim(),
			clientSecret: this.#config.pkce ? undefined : this.#config.clientSecret?.trim(),
			redirectUri,
			...(codeVerifier ? { codeVerifier } : {}),
			timeoutMs: this.#config.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
			signal: this.ctrl.signal,
			customFetch: this.#fetch,
			tokenUrl: this.#tokenUrl,
		});
		this.#grant = grant;
		this.#grantedScopes = grant.scopes;
		return {
			access: grant.botToken,
			refresh: grant.refreshToken ?? "",
			expires: grant.expiresIn === undefined ? 0 : Date.now() + grant.expiresIn * 1000,
		};
	}
}

export interface SlackOAuthRunOptions {
	signal?: AbortSignal;
	/** Open the system browser with the safe `openPath` helper. Default true. */
	openBrowser?: boolean;
	/** Test seam replacing `openPath`. */
	openPath?: (url: string) => void;
	onAuth?: (info: OAuthAuthInfo) => void;
	onProgress?: (message: string) => void;
	onManualCodeInput?: (signal?: AbortSignal) => Promise<string>;
}

/** Run the interactive browser flow and return its validated grant. */
export async function runSlackOAuthFlow(
	config: SlackOAuthFlowConfig,
	options: SlackOAuthRunOptions = {},
): Promise<SlackOAuthTokenGrant> {
	const open = options.openPath ?? openPath;
	const controller: OAuthController = {
		signal: options.signal,
		onAuth: info => {
			options.onAuth?.(info);
			if (options.openBrowser !== false) open(info.url);
		},
		...(options.onProgress ? { onProgress: options.onProgress } : {}),
		...(options.onManualCodeInput ? { onManualCodeInput: options.onManualCodeInput } : {}),
	};
	const flow = new SlackOAuthFlow(config, controller);
	await flow.login();
	if (!flow.grant) throw new Error("Slack OAuth completed without a token grant");
	return flow.grant;
}

export interface SlackOAuthLoginOptions {
	webConfig: WebConfig;
	instanceId: string;
	clientId?: string;
	clientSecret?: string;
	redirectUri?: string;
	scopes?: string;
	pkce?: boolean;
	/** App-level token (`xapp-…`) for Socket Mode; Slack OAuth cannot mint it. */
	appToken?: string;
	timeoutMs?: number;
	openBrowser?: boolean;
	onAuth?: (info: OAuthAuthInfo) => void;
	onProgress?: (message: string) => void;
	onManualCodeInput?: (signal?: AbortSignal) => Promise<string>;
	/** Follow-up prompt for the app-level token after OAuth succeeds. */
	requestAppToken?: () => Promise<string>;
	signal?: AbortSignal;
	/** Test seams. */
	fetch?: typeof globalThis.fetch;
	/** Slack Web API base used for validation (default `https://slack.com/api`). */
	apiBaseUrl?: string;
	authorizeUrl?: string;
	tokenUrl?: string;
	openPath?: (url: string) => void;
	/** Test seam: skip `auth.test` validation of the issued bot token. */
	validate?: boolean;
}

export interface SlackOAuthLoginResult {
	channel: "slack";
	state: "connected" | "timeout" | "error";
	identity: CredentialIdentity | null;
	credentialsPersisted: boolean;
	botTokenStored: boolean;
	/** True when the bot token was saved but no app-level token is stored yet. */
	appTokenRequired: boolean;
	appTokenStored: boolean;
	error?: string;
	nextStep?: string;
}

function identityFromSlack(identity: SlackIdentity): CredentialIdentity {
	const name = identity.name ?? identity.username ?? identity.id;
	const username = identity.username !== undefined && identity.username !== name ? identity.username : undefined;
	return { id: identity.id, name, ...(username ? { username } : {}) };
}

function identityFromGrant(grant: SlackOAuthTokenGrant): CredentialIdentity {
	const id = grant.botUserId ?? grant.teamId ?? "slack";
	return { id, name: grant.teamName ?? grant.botUserId ?? "Slack" };
}

/**
 * Browser-install a Slack app for one channel instance and persist the issued
 * bot token (plus the app-level token when supplied or already stored).
 *
 * App client settings (`clientId`/`clientSecret`/`redirectUri`/`scopes`/`pkce`)
 * fall back to `channels.instances[].options.slackOAuth`, then to overrides.
 * Only a platform-accepted bot token is written; every error message is
 * redacted of the submitted/stored secrets.
 */
export async function runSlackOAuthLogin(options: SlackOAuthLoginOptions): Promise<SlackOAuthLoginResult> {
	const instance = options.webConfig.getChannelInstance(options.instanceId);
	const fail = (
		state: "error" | "timeout",
		message: string,
		secrets: ReadonlyArray<string | undefined>,
	): SlackOAuthLoginResult => ({
		channel: "slack",
		state,
		identity: null,
		credentialsPersisted: false,
		botTokenStored: false,
		appTokenRequired: false,
		appTokenStored: false,
		error: redactSecrets(message, secrets),
	});
	if (!instance) return fail("error", `Unknown channel instance: ${options.instanceId}`, []);
	if (instance.platform !== "slack") {
		return fail(
			"error",
			`Slack OAuth is only available for Slack instances (${options.instanceId} is ${instance.platform})`,
			[],
		);
	}
	const storedOAuth = instance.options?.slackOAuth ?? {};
	const storedCredentials = instance.credentials;
	const storedBotToken = typeof storedCredentials.botToken === "string" ? storedCredentials.botToken.trim() : "";
	const storedAppToken = typeof storedCredentials.appToken === "string" ? storedCredentials.appToken.trim() : "";
	const clientId = options.clientId?.trim() || storedOAuth.clientId?.trim() || "";
	const clientSecret = options.clientSecret?.trim() || storedOAuth.clientSecret?.trim() || "";
	const pkce = options.pkce ?? storedOAuth.pkce ?? false;
	const redirectUri = options.redirectUri?.trim() || storedOAuth.redirectUri?.trim() || undefined;
	const scopes = normalizeSlackScopes(options.scopes ?? storedOAuth.scopes, DEFAULT_SLACK_OAUTH_SCOPES);
	const secrets: Array<string | undefined> = [
		options.clientSecret,
		storedOAuth.clientSecret,
		options.appToken,
		storedAppToken,
		storedBotToken,
	];
	if (clientId === "") {
		return fail(
			"error",
			"Slack OAuth needs a Client ID. Pass --client-id or set options.slackOAuth.clientId in web.yml.",
			secrets,
		);
	}
	if (clientSecret === "" && !pkce) {
		return fail(
			"error",
			"Slack OAuth needs a Client Secret. Pass --client-secret or set options.slackOAuth.clientSecret in web.yml (or enable PKCE for a public client).",
			secrets,
		);
	}
	const apiBaseUrl = (options.apiBaseUrl ?? SLACK_OAUTH_API_BASE).replace(/\/+$/, "");
	const origin = apiBaseUrl.replace(/\/api$/, "");
	const authorizeUrl = options.authorizeUrl?.trim() || `${origin}/oauth/v2/authorize`;
	const tokenUrl = options.tokenUrl?.trim() || `${apiBaseUrl}/oauth.v2.access`;

	let appToken = options.appToken?.trim() || storedAppToken;
	if (appToken !== "") {
		if (!isSlackAppToken(appToken)) {
			return fail("error", 'Slack app-level token must start with "xapp-"', secrets);
		}
		try {
			await validateSlackAppToken({
				appToken,
				timeoutMs: TOKEN_VALIDATION_TIMEOUT_MS,
				...(options.fetch ? { customFetch: options.fetch } : {}),
				baseUrl: apiBaseUrl,
			});
		} catch (error) {
			return fail(
				"error",
				`Slack rejected the app-level token: ${error instanceof Error ? error.message : String(error)}`,
				secrets,
			);
		}
	}

	let grant: SlackOAuthTokenGrant;
	try {
		grant = await runSlackOAuthFlow(
			{
				clientId,
				clientSecret: clientSecret || undefined,
				redirectUri,
				scopes,
				pkce,
				callbackPort: storedOAuth.callbackPort,
				callbackPath: storedOAuth.callbackPath,
				timeoutMs: options.timeoutMs,
				authorizeUrl,
				tokenUrl,
				...(options.fetch ? { fetch: options.fetch } : {}),
			},
			{
				signal: options.signal,
				openBrowser: options.openBrowser,
				openPath: options.openPath,
				onAuth: options.onAuth,
				onProgress: options.onProgress,
				onManualCodeInput: options.onManualCodeInput,
			},
		);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const state = /timed?\s*out|timeout/i.test(message) ? "timeout" : "error";
		return fail(state, message, secrets);
	}
	secrets.push(grant.botToken, grant.refreshToken, grant.userToken, grant.userRefreshToken);

	let identity: CredentialIdentity;
	if (options.validate === false) {
		identity = identityFromGrant(grant);
	} else {
		try {
			const slackIdentity = await validateSlackBotToken({
				botToken: grant.botToken,
				timeoutMs: TOKEN_VALIDATION_TIMEOUT_MS,
				...(options.fetch ? { customFetch: options.fetch } : {}),
				baseUrl: apiBaseUrl,
			});
			identity = identityFromSlack(slackIdentity);
		} catch (error) {
			return fail(
				"error",
				`Slack rejected the issued bot token: ${error instanceof Error ? error.message : String(error)}`,
				secrets,
			);
		}
	}

	if (appToken === "" && options.requestAppToken) {
		let supplied = "";
		try {
			supplied = (await options.requestAppToken()).trim();
		} catch {
			supplied = "";
		}
		if (supplied !== "") {
			if (!isSlackAppToken(supplied)) {
				return fail("error", 'Slack app-level token must start with "xapp-"', secrets);
			}
			try {
				await validateSlackAppToken({
					appToken: supplied,
					timeoutMs: TOKEN_VALIDATION_TIMEOUT_MS,
					...(options.fetch ? { customFetch: options.fetch } : {}),
					baseUrl: apiBaseUrl,
				});
			} catch (error) {
				return fail(
					"error",
					`Slack rejected the app-level token: ${error instanceof Error ? error.message : String(error)}`,
					secrets,
				);
			}
			appToken = supplied;
		}
	}

	const nextOAuth: SlackOAuthSettings = { ...storedOAuth, clientId, scopes };
	if (clientSecret !== "") nextOAuth.clientSecret = clientSecret;
	if (redirectUri !== undefined) nextOAuth.redirectUri = redirectUri;
	if (pkce) nextOAuth.pkce = true;
	else delete nextOAuth.pkce;
	const nextCredentials: Record<string, unknown> = { ...storedCredentials, botToken: grant.botToken };
	if (appToken !== "") {
		nextCredentials.appToken = appToken;
		secrets.push(appToken);
	}
	try {
		await options.webConfig.setInstance(options.instanceId, {
			credentials: nextCredentials,
			options: { ...instance.options, slackOAuth: nextOAuth },
		});
	} catch (error) {
		return fail(
			"error",
			`Could not save Slack credentials: ${error instanceof Error ? error.message : String(error)}`,
			secrets,
		);
	}

	const appTokenRequired = appToken === "";
	return {
		channel: "slack",
		state: "connected",
		identity,
		credentialsPersisted: true,
		botTokenStored: true,
		appTokenRequired,
		appTokenStored: !appTokenRequired,
		...(appTokenRequired
			? {
					nextStep: `Slack OAuth cannot create an app-level token (xapp-…). Create one in your Slack app (Basic Information → App-Level Tokens, connections:write), then run \`${CLI_BIN_NAME} channels login ${options.instanceId} --app-token xapp-…\`.`,
				}
			: {}),
	};
}
