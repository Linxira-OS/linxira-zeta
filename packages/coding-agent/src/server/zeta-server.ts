/**
 * ZetaServer — 统一 HTTP 反向代理服务器
 *
 * 使用 Bun.serve 作为主服务器，将 Web UI（Next.js）和 Stats Dashboard
 * 作为内部后端代理。用户只需访问一个端口。
 *
 * 架构：
 *   Browser → :43141 (Bun.serve) ─┬─ /api/stats/* → Stats Dashboard (:43147)
 *                                 ├─ /api/*      → Web Gateway（同进程 Bun 处理器）
 *                                 └─ 其余        → Web UI Next.js (随机内部端口)
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { AgentToolResult } from "@linxiraos/pi-agent-core";
import {
	getConfigRootDir,
	logger,
	VERSION,
	ZETA_GATEWAY_PORT,
	ZETA_STATS_PORT,
	ZETA_WEB_PORT,
} from "@linxiraos/pi-utils";
import type { ChatImage } from "../channels";

/** Runtime key for a channel: an instance id, never a platform. */
type ChannelId = string;
import {
	type ChannelRuntime,
	clearPendingWechatQr,
	getChannelStatus,
	registerChannelStatus,
	registerMainSessionId,
	registerRestartChannels,
	registerWechatReconnect,
	registerWechatUnbind,
	setPendingWechatQr,
	startChannels,
	WeChatChannel,
} from "../channels";
import { acquireChannelLock, channelLockPath, type ChannelLockHandle } from "../channels/instance-lock";
import type { ChannelSendRequest } from "../channels/channel-send-target";
import { type ImControlParams, type ImControlResult, runImControl } from "../channels/im-control";
import { registerImSessionCandidateReader, registerImSwitchGateway } from "../channels/session-router";
import { approveRemotePlan, type PlanApproveMode } from "../channels/plan-approval";
import { renderPlanToPng } from "../channels/plan-image";
import { type ChannelToolContext, type ImDeliveryContext, SessionRouter } from "../channels/session-router";
import { buildImUserMessageMetadata } from "../session/session-im";
import { routeWorkspaceCommand } from "../channels/workspace-router";
import { spawnWebUi } from "../commands/web-ui-launcher";
import { Settings } from "../config/settings";
import { WebConfig } from "../config/web-config";
import { defaultCoordinatorWorkspace, initializeDefaultWorkspace } from "../default-workspace";
import { IrcBus } from "../irc/bus";
import { MeshNode } from "../mesh/mesh-node";
import { getMeshNode, setMeshNode } from "../mesh/global";
import { currentLanguage } from "../i18n";
import { humanizePlanTitle, planFileUrlForSlug, planSlugFromSupplied } from "../plan-mode/approved-plan";
import type { PlanWorkflow } from "../plan-mode/state";
import type { AgentSession } from "../session/agent-session";
import { AgentRegistry } from "../registry/agent-registry";
import { SessionManager } from "../session/session-manager";
import { openPath } from "../utils/open";
import { clearServeRegistration, writeServeInstanceRegistration, writeServeRegistration } from "./serve-registry";
import type { ServeTlsPaths } from "./serve-access";
import { hostIsLoopback, startWebGateway, webGatewayFetch, type WebGatewayInstance } from "./web-gateway";
import { checkRemoteAccess } from "./web-gateway/remote-access";
import { classifySendError, registerChannelSend } from "./web-gateway/channels";
import {
	handleTerminalWsUpgrade,
	isTerminalWsUpgradeRequest,
	terminalWebSocketHandler,
	type TerminalWsData,
} from "./web-gateway/terminal";
import { registerServeInstanceUrls } from "./web-gateway/identity";
import {
	resolvePagesSurfacePath,
	resolveStudioPagesDir,
	resolveStudioWebAppDir,
	serveStudioWebApp,
} from "./studio-web-app";
import { isStudioRequest, isStudioWsUpgradeRequest, studioHost } from "./studio-host";
import { shutdownStudioEvaluations } from "./studio-host/services/evaluation-runtime";
import { shutdownComputerPrivateResources } from "./studio-host/services/computer-runtime";
import { shutdownPredictionPrivateResources } from "./studio-host/services/prediction-runtime";
import { shutdownStudioMedia } from "./studio-host/services/media-runtime.js";
import { sessions, startRpcSession } from "./web-gateway/agents";
import { cleanupSessionWorktreesOnShutdown } from "./studio-host/services/session-worktrees-runtime";
import { serveSessionClient } from "./web-gateway/desktop";
import { getSharedModelRegistry } from "./web-gateway/auth";
import { setBotSessionDispose } from "./web-gateway/running-sessions";
import { studioPrivateResources } from "./studio-host/private-resources.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ZetaServerOptions {
	/** 主服务器端口，默认 43141 */
	port?: number;
	/** Public HTTP(S) bind hostname. Non-loopback binds still require remote.token. */
	host?: string;
	/**
	 * Built-in TLS listener (PEM certificate chain + private key). When set the
	 * main listener speaks HTTPS and every reported URL uses `https://`.
	 */
	tls?: ServeTlsPaths | null;
	/** Explicit opt-in for a plaintext non-loopback bind. */
	allowPlainHttp?: boolean;
	/** Stats Dashboard 端口，默认 43147 */
	statsPort?: number;
	/** 是否自动打开浏览器 */
	noBrowser?: boolean;
	/** 仅启动 Stats Dashboard */
	statsOnly?: boolean;
	/** 仅启动 Web UI */
	webOnly?: boolean;
	/** Web Gateway 端口，默认 43143（仅 127.0.0.1） */
	gatewayPort?: number;
	/**
	 * 启动 IM channels（WeChat/Feishu/Telegram/Discord/QQ）。默认 false；web.yml 中任一
	 * channel 启用时也会自动开启。CLI TUI 模式永不创建 ZetaServer，因此
	 * 纯 CLI 会话不会加载任何 channel 监听器。
	 */
	channels?: boolean;
	/**
	 * Hard-off channel adapters: neither `channels` nor an enabled web.yml
	 * entry starts them. Isolated own backends use this so they never claim the
	 * machine-wide bot lock or answer an existing IM bot's updates.
	 */
	noChannels?: boolean;
	/**
	 * Isolated own-backend runtime root. Publishes a per-pid registry record
	 * (never rewriting the shared `serve.json` pointer) with `own`/`instanceRoot`
	 * so supervisors and cleanup can find it.
	 */
	instanceRoot?: string;
}

export interface ZetaServerInstance {
	url: string;
	statsUrl: string;
	/** Web Gateway URL（未启动时为 null） */
	gatewayUrl: string | null;
	/** 关闭服务器和所有子进程 */
	shutdown: () => Promise<void>;
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

/** The classification result for an incoming request path. */
export interface ZetaServerRoute {
	type: "stats" | "gateway" | "webui" | "webapp" | "studio" | "unavailable";
}

/**
 * `/api/*` prefixes that stay in Next.js (pure Node, no runtime imports).
 *
 * `/api/tracking` is deliberately NOT listed: it is gateway-owned (read +
 * `events` SSE), and the Next-side `beforeFiles` rewrite that used to bridge it
 * keeps the destination frozen into the web-ui *build* output. Dispatching it
 * in-process here is therefore what keeps it working when `zeta serve` runs the
 * gateway on a non-default `--gateway-port` — the baked rewrite would still
 * target the default `127.0.0.1:43143` and fail with `ECONNREFUSED` (HTTP 500).
 * The `/api/git/` family stays in Next because Next serves it end to end:
 * `status`/`diff` locally, `branches`/`checkout`/`branch` as request-time
 * gateway proxies that follow the injected gateway origin.
 */
/**
 * What a browser sees when the backend runs without a Web UI build. Reaching
 * this page proves the backend is alive; the terminal and the gateway keep
 * working. Work Studio is retired (ADR-0100); the renderer is archived under
 * `retired/web-app` and is not built or packaged. This page points users at the
 * terminal and API surfaces instead of promising a renderer download.
 */
export const NO_WEB_UI_PAGE = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Linxira Zeta · Web UI</title>
<style>
:root{color-scheme:light dark}
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;min-height:100vh;
display:grid;place-items:center;background:Canvas;color:CanvasText}
main{max-width:46rem;padding:3rem 1.5rem;line-height:1.7}
h1{font-size:1.6rem;margin:0 0 .35rem}
.sub{color:color-mix(in srgb,CanvasText 62%,Canvas);margin:0 0 1.6rem}
.card{border:1px solid color-mix(in srgb,CanvasText 18%,Canvas);border-radius:14px;padding:1.1rem 1.25rem;
background:color-mix(in srgb,CanvasText 4%,Canvas)}
ul{margin:.8rem 0 0;padding-left:1.1rem}
li{margin:.35rem 0}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.92em}
.tag{display:inline-block;font-size:.75rem;letter-spacing:.06em;text-transform:uppercase;
color:color-mix(in srgb,CanvasText 65%,Canvas);margin-bottom:.6rem}
</style>
<main>
<span class="tag">Linxira Zeta</span>
<h1>Web UI 构建未找到 · Web UI build not found</h1>
<p class="sub">Work Studio 已退出产品面（ADR-0100），源码归档在 <code>retired/web-app/</code>，
     不再构建、随包发布或由此服务提供。请使用终端、Gateway、Stats 或范围受控的
     Team/Rooms/IM/Board 页面。</p>
<div class="card">
<p>现在可以继续使用：</p>
<ul>
<li>终端 · Terminal：<code>zetacode</code> 连接到此后端（与本页面同一套会话）。</li>
<li>网关 · Gateway：同一端口下的 <code>/api/*</code> 与 RPC WebSocket。</li>
<li>统计 · Stats：<code>zetacode stats</code> 打开本地统计面板。</li>
</ul>
</div>
</main></html>`;

/** Short page entries the scoped bundle also serves directly. */
const PAGES_DIRECT_ENTRY_PATHS: ReadonlySet<string> = new Set(["/team", "/rooms", "/im", "/models", "/board"]);

const NEXT_OWNED_API_PREFIXES = [
	// The workspace/file family moved in-process (web-gateway/files.ts,
	// cwd.ts, file-index.ts) and so did the git read family (git-reads.ts):
	// the renderer is served from this origin and must not depend on a Next
	// child that may not be running.
	"/api/home",
	"/api/worktrees",
	"/api/webui/",
	// Plugin pages moved in-process too: discovery (`/api/plugin-pages`) and
	// the package's own assets (`/api/plugin-assets/<plugin>/<path>`) are
	// served by `web-gateway/assets.ts`, so the renderer no longer depends on
	// a Next child for manifest-declared plugin HTML.
];

/**
 * Classify an incoming request based on its URL path.
 * Extracted as a standalone function so routing logic can be tested without
 * a running Bun.serve server.
 */
export function classifyRequest(
	req: Request,
	webUiPort: number,
	gatewayRunning = false,
	webAppAvailable = false,
): ZetaServerRoute {
	const path = new URL(req.url).pathname;

	// The Studio host owns `/health` and the whole `/api/v1/*` surface the
	// renderer speaks; no other route may answer them.
	if (isStudioRequest(req)) {
		return { type: "studio" };
	}

	if (path.startsWith("/api/stats") || path === "/api/sync" || path.startsWith("/api/request/")) {
		return { type: "stats" };
	}

	if (path.startsWith("/api/")) {
		const staysInNext = NEXT_OWNED_API_PREFIXES.some(prefix => path.startsWith(prefix));
		if (staysInNext) {
			return webUiPort > 0 ? { type: "webui" } : { type: "unavailable" };
		}
		return gatewayRunning ? { type: "gateway" } : { type: "unavailable" };
	}

	// Only scoped page entries are served from disk. The Work Studio renderer
	// is retired (ADR-0100); the legacy Next child is never started.
	if (
		webAppAvailable &&
		(path.startsWith("/pages/") ||
			path === "/zeta-pages" ||
			path.startsWith("/zeta-pages/") ||
			PAGES_DIRECT_ENTRY_PATHS.has(path))
	) {
		return { type: "webapp" };
	}

	return { type: "unavailable" };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getRandomPort(): number {
	// Use a random port in the ephemeral range (49152-65535)

	return Math.floor(Math.random() * 16384) + 49152;
}

/** Loopback bind hosts (IPv4/IPv6 literals + localhost). `0.0.0.0` is a
 *  bind-all address, NOT loopback — binding it must trigger the token warning. */
function isLoopbackHostname(hostname: string): boolean {
	const normalized = hostname.trim().toLowerCase();
	if (normalized === "localhost" || normalized === "::1" || normalized === "[::1]") {
		return true;
	}
	return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(normalized);
}

export function formatServerUrl(hostname: string, port: number, scheme: "http" | "https" = "http"): string {
	const urlHostname = hostname.includes(":") && !hostname.startsWith("[") ? `[${hostname}]` : hostname;
	return `${scheme}://${urlHostname}:${port}`;
}
/**
 * 向目标 URL 代理转发请求。
 * 将原始请求的 method、headers、body 转发到目标，返回目标响应。
 */
async function proxyRequest(req: Request, targetBase: string): Promise<Response> {
	const url = new URL(req.url);
	const targetUrl = `${targetBase}${url.pathname}${url.search}`;

	try {
		const headers = new Headers(req.headers);
		// Remove hop-by-hop headers
		headers.delete("host");
		headers.delete("connection");
		headers.delete("keep-alive");
		headers.delete("transfer-encoding");
		headers.delete("te");
		headers.delete("trailer");
		headers.delete("upgrade");
		headers.delete("proxy-authorization");
		headers.delete("proxy-authenticate");
		// Internal proxy: the browser origin (127.0.0.1:43141) never matches the
		// web-ui child port (random ephemeral). web-ui/proxy.ts would 403 every
		// /api/* call as "cross-origin"; drop the header so the child trusts the
		// proxied request (same-origin from the browser's perspective anyway).
		headers.delete("origin");

		const proxyReq = new Request(targetUrl, {
			method: req.method,
			headers,
			body: req.method !== "GET" && req.method !== "HEAD" ? req.body : undefined,
		});

		const res = await fetch(proxyReq);
		return normalizeProxiedResponse(res);
	} catch (err) {
		logger.debug("Proxy request failed", {
			target: targetUrl,
			error: err instanceof Error ? err.message : String(err),
		});
		return new Response("Bad Gateway", { status: 502 });
	}
}

/**
 * Bun transparently decodes compressed fetch responses but retains their
 * Content-Encoding header. Passing that stale header to Chromium makes it try
 * to decode the already-plain Web UI chunks a second time.
 */
export function normalizeProxiedResponse(response: Response): Response {
	if (!response.headers.has("content-encoding")) return response;

	const headers = new Headers(response.headers);
	headers.delete("content-encoding");
	headers.delete("content-length");
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

/** Reply options sent with a delivered plan; a user reply maps to a mode. */
const PLAN_APPROVAL_INSTRUCTIONS = "回复 1 执行 / 2 压缩后执行 / 3 新会话执行 / 4 取消";

/** Map an IM reply to a plan-approval mode: 1=preserve, 2=compact, 3=fresh, 4=cancel. */
export function parsePlanApprovalReply(body: string): PlanApproveMode | null {
	const reply = body.trim();
	if (reply === "1") return "preserve";
	if (reply === "2") return "compact";
	if (reply === "3") return "fresh";
	if (reply === "4") return "cancel";
	return null;
}

/**
 * Stable default workspace (`~/.zeta/workspace`) anchoring the coordinator
 * session. The serve process cwd is whatever directory launched it — on
 * desktop installs the app install dir, which is not a meaningful workspace
 * and left the default workspace invisible in the web UI project list.
 *
 * The implementation lives in `../default-workspace` so the system-prompt
 * builder can scope the workspace persona without importing the server.
 */
export { defaultCoordinatorWorkspace } from "../default-workspace";

/**
 * Resolve (and if needed relocate) the coordinator transcript. Installs that
 * predate the default-workspace anchoring keep `zeta-bot.jsonl` in the session
 * dir derived from the serve process cwd. When the default-workspace copy does
 * not exist yet, move the legacy transcript over and repoint the web.yml
 * `relay` registry entry so the conversation history and its relay tagging
 * survive the switch. Best-effort: on failure the legacy file keeps opening
 * (the registry still points at it).
 */
export async function resolveCoordinatorFile(
	defaultWorkspace: string,
	legacyCwd: string,
	config: WebConfig,
): Promise<string> {
	const targetDir = SessionManager.getDefaultSessionDir(defaultWorkspace);
	const target = path.join(targetDir, "zeta-bot.jsonl");
	if (fs.existsSync(target)) return target;
	const legacy = path.join(SessionManager.getDefaultSessionDir(legacyCwd), "zeta-bot.jsonl");
	const legacyKey = path.resolve(legacy).toLowerCase();
	if (legacyKey === path.resolve(target).toLowerCase() || !fs.existsSync(legacy)) return target;
	try {
		fs.mkdirSync(targetDir, { recursive: true });
		fs.renameSync(legacy, target);
	} catch (error) {
		logger.warn("Failed to relocate the coordinator transcript; keeping the legacy file", {
			legacy,
			target,
			error: error instanceof Error ? error.message : String(error),
		});
		return legacy;
	}
	const relay = config.getBotSession("relay");
	// The relay registry entry is by definition the coordinator transcript —
	// repoint it at the relocated file so history and tagging survive.
	if (relay && path.resolve(relay.sessionFile).toLowerCase() !== path.resolve(target).toLowerCase()) {
		await config.upsertBotSession({ ...relay, sessionFile: target });
	}
	logger.info("Relocated coordinator transcript into the default workspace", { legacy, target });
	return target;
}

// ---------------------------------------------------------------------------
// ZetaServer
// ---------------------------------------------------------------------------

export class ZetaServer {
	readonly #options: Required<ZetaServerOptions>;
	#server: ReturnType<typeof Bun.serve> | null = null;
	#webUiChild: { kill: () => void } | null = null;
	#statsServer: { stop: () => void } | null = null;
	#gateway: WebGatewayInstance | null = null;
	#channelRuntime: ChannelRuntime | null = null;
	/** Single-instance guard shared with normal CLI/TUI hosts. */
	#channelLock: ChannelLockHandle | null = null;
	/** Live runtime read by the message closures (survives runtime restarts). */
	#channelRuntimeRef: ChannelRuntime | null = null;
	/** Coordinator session shared by the router and every channel runtime. */
	#channelCoordinator: AgentSession | null = null;
	#router: SessionRouter | null = null;
	/** Machine-local mesh presence; null when this process runs standalone. */
	#mesh: MeshNode | null = null;
	/** Remote plan-approval pending state, keyed by `${channelId}:${peer}`. The
	 *  plan is approved against the session that produced it (relay coordinator
	 *  or a bot session). */
	#pendingPlanApproval = new Map<string, { planFilePath: string; expiresAt: number; session: AgentSession }>();

	/** Upper bound a remote plan waits for an approval reply before expiring. */
	static readonly PLAN_APPROVAL_TTL_MS = 30 * 60_000;
	#webUiPort = 0;
	/** Retired renderer build directory: always `null` after ADR-0100. */
	readonly #webAppDir: string | null = null;
	readonly #pagesDir = resolveStudioPagesDir();
	#running = false;

	constructor(options: ZetaServerOptions = {}) {
		this.#options = {
			port: options.port ?? ZETA_WEB_PORT,
			host: options.host ?? process.env.ZETA_SERVE_HOSTNAME ?? "127.0.0.1",
			tls: options.tls ?? null,
			allowPlainHttp: options.allowPlainHttp ?? false,
			statsPort: options.statsPort ?? ZETA_STATS_PORT,
			// 默认不打开系统浏览器：服务仅监听端口，由 UI 壳（Electron/web-ui）消费。
			noBrowser: options.noBrowser ?? true,
			statsOnly: options.statsOnly ?? false,
			webOnly: options.webOnly ?? false,
			gatewayPort: options.gatewayPort ?? ZETA_GATEWAY_PORT,
			channels: options.channels ?? false,
			noChannels: options.noChannels ?? false,
			instanceRoot: options.instanceRoot ?? "",
		};
	}

	/** Scheme of the main listener; TLS turns the reported URLs HTTPS. */
	get scheme(): "http" | "https" {
		return this.#options.tls ? "https" : "http";
	}

	get url(): string {
		return formatServerUrl(this.#options.host, this.#options.port, this.scheme);
	}

	get statsUrl(): string {
		// The Stats Dashboard is a separate plain-HTTP service; only the main
		// listener gets TLS. Web UI access to it goes through `/api/stats` on the
		// main listener, so advertising `https` here would be a false promise.
		return formatServerUrl(this.#options.host, this.#options.statsPort);
	}

	/**
	 * 启动服务器。
	 * 按需启动 Stats Dashboard 和 Web UI 后端，然后启动 Bun.serve 主代理。
	 * 任一步骤失败都会关闭已启动的子系统，避免端口泄漏。
	 */
	async start(): Promise<ZetaServerInstance> {
		if (this.#running) {
			throw new Error("ZetaServer is already running");
		}
		this.#running = true;

		try {
			const { statsPort, webOnly, statsOnly } = this.#options;

			// API-boundary guard: the CLI resolves exposure before it gets here,
			// but `startZetaServer`/`ZetaServer.start` are also a programmatic API.
			// A non-loopback listener without a live token, or plaintext beyond
			// loopback without an explicit opt-in, must fail before any child
			// process or socket exists — never a silently unsafe endpoint.
			if (!isLoopbackHostname(this.#options.host)) {
				const config = await WebConfig.load();
				if (!config.getRemoteToken()) {
					throw new Error(
						`Refusing to listen on ${this.#options.host} without remote.token: every non-loopback request would be rejected. Configure Settings → Remote Access first.`,
					);
				}
				const plaintextAllowed = this.#options.allowPlainHttp || config.getData().remote.allowPlainHttp === true;
				if (!this.#options.tls && !plaintextAllowed) {
					throw new Error(
						`Refusing plain HTTP on non-loopback host ${this.#options.host}: configure a TLS certificate/key, use a TLS reverse proxy, or explicitly allow plaintext.`,
					);
				}
			}

			// 1. Start Stats Dashboard (always when not statsOnly — zetacode web
			//    single-mode also serves it for the Stats iframe tab)
			if (!statsOnly) {
				await this.#startStats(statsPort);
			}

			// 2. Work Studio is retired: no renderer or legacy Next child starts.

			// 2b. Start the Web Gateway listener (dev-mode Next access). The main
			// proxy dispatches in-process, so a busy port only disables the
			// standalone listener — never the gateway itself.
			if (!statsOnly) {
				await this.#startGateway();
			}

			// 2c. Start the shared coordinator session (web-ui default chat and
			// CLI attach target). Always, regardless of channel config — the
			// coordinator is the single shared session all clients consume.
			if (!statsOnly) {
				await this.#ensureMainSession();
				// Serve is the long-lived owner of the settings files. Its sessions
				// each hold a cwd-scoped view (`Settings.sessionForCwd`), so the
				// process-global instance is the only one that can watch the global
				// layer and fan a hand/CLI edit out; arm it once the coordinator has
				// initialized it.
				const globalSettings = await Settings.current;
				globalSettings?.startWatching();
				await this.#startMesh();
			}

			// 2d. Start IM channels when requested or any web.yml channel is enabled.
			if (!statsOnly && !webOnly) {
				await this.#maybeStartChannels();
			}

			// 3. Start the main Bun.serve proxy. Identity is published first so a
			//    probe can never catch us answering without our URLs; the registry
			//    file is written only after the port is actually held, so anyone
			//    who finds us finds a bound, identity-answering instance.
			const startedAt = new Date();
			const urls = { webUrl: this.url, statsUrl: this.statsUrl, gatewayUrl: this.#gateway?.url ?? null };
			if (!statsOnly) {
				// Stats-only mode serves no identity endpoint, so it must not
				// publish a registration that no probe could ever confirm.
				registerServeInstanceUrls(urls, startedAt);
			}
			this.#server = this.#createMainServer();
			if (!statsOnly) {
				const registration = {
					pid: process.pid,
					...urls,
					version: VERSION,
					startedAt: startedAt.toISOString(),
					cwd: process.cwd(),
					// Only a desktop-spawned instance has an open bridge; a reusing
					// shell adopts this to validate the tokens the gateway issues.
					desktopOpenSecret: process.env.ZETA_DESKTOP_OPEN_SECRET || undefined,
					studioPrivate: await studioPrivateResources(),
					...(this.#options.instanceRoot ? { instanceRoot: this.#options.instanceRoot, own: true as const } : {}),
				};
				if (this.#options.instanceRoot) {
					writeServeInstanceRegistration(registration);
				} else {
					writeServeRegistration(registration);
				}
			}

			return {
				url: this.url,
				statsUrl: this.statsUrl,
				gatewayUrl: this.#gateway?.url ?? null,
				shutdown: () => this.shutdown(),
			};
		} catch (err) {
			this.#running = false;
			await this.shutdown().catch(() => {});
			throw err;
		}
	}

	async shutdown(): Promise<void> {
		this.#running = false;

		// Withdraw discovery state first: a newcomer must never be told to reuse
		// an instance that is already tearing down. `clearServeRegistration` only
		// removes our own record, never a successor's.
		registerServeInstanceUrls(null);
		clearServeRegistration();
		// Stop both ingress listeners before awaiting producers or worktree cleanup.
		if (this.#server) {
			this.#server.stop(true);
			this.#server = null;
		}
		const gatewayShutdown = this.#gateway?.shutdown();
		this.#gateway = null;
		const exiting = [...sessions.values()].filter(wrapper => wrapper.isAlive());
		for (const wrapper of exiting) {
			wrapper.getLoopController().stop();
			wrapper.getGoalController().stopForHostAbort();
		}
		const exitingSessions = exiting.map(wrapper => wrapper.getSession());
		await gatewayShutdown?.catch(() => {});
		shutdownPredictionPrivateResources();
		await Promise.all([shutdownStudioEvaluations(), shutdownComputerPrivateResources(), shutdownStudioMedia()]);

		await this.#stopChannelRuntime();
		registerRestartChannels(null);
		registerMainSessionId(null);
		this.#channelCoordinator = null;
		// The process may outlive this server (programmatic start/stop in tests
		// and embedders); leave no config watcher armed behind it.
		const globalSettings = await Settings.current?.catch(() => null);
		globalSettings?.stopWatching();

		if (this.#mesh) {
			await this.#mesh.stop().catch(error => {
				logger.warn("mesh: shutdown failed", { error: String(error) });
			});
			this.#mesh = null;
			setMeshNode(undefined);
		}

		if (this.#router) {
			await this.#router.stopAll().catch(() => {});
			this.#router = null;
		}
		setBotSessionDispose(null);

		if (this.#webUiChild) {
			this.#webUiChild.kill();
			this.#webUiChild = null;
		}

		await Promise.all(exitingSessions.map(session => session.abort().catch(() => {})));
		for (const message of await cleanupSessionWorktreesOnShutdown(exitingSessions))
			logger.warn("worktree.onExit", { message });

		if (this.#statsServer) {
			try {
				this.#statsServer.stop();
			} catch {
				// Stats server may already be stopped
			}
			this.#statsServer = null;
		}
	}

	// ------------------------------------------------------------------
	// Internal
	// ------------------------------------------------------------------

	async #startStats(port: number): Promise<void> {
		try {
			// Lazy: pi-stats drags in the aggregator/db graph; only load it when
			// the dashboard actually starts.
			const { startServer } = await import("@linxiraos/pi-stats");
			// Stamp the product's UI language into the served shell so the in-process
			// dashboard matches the CLI (same contract as `zetacode stats`/trace).
			const server = await startServer(port, undefined, { language: currentLanguage() });
			this.#statsServer = server;
			logger.info("Stats Dashboard started", { port: server.port });
		} catch (err) {
			logger.warn("Failed to start Stats Dashboard", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	async #startWebUi(): Promise<void> {
		// The current renderer is the in-repo/package `web-app` build. The old
		// Next `web-ui` child is retained only as a legacy fallback for an
		// install with no web-app build; spawning it beside web-app made `serve`
		// depend on an obsolete runtime and produced the Bun 1.4.3 startup error.
		if (this.#webAppDir) {
			this.#webUiPort = 0;
			this.#webUiChild = null;
			logger.info("Legacy renderer served from an explicit build", { dir: this.#webAppDir });
			return;
		}
		this.#webUiPort = getRandomPort();
		try {
			// NEXT_PUBLIC_STATS_URL lets the web-ui Stats iframe tab target the
			// in-process stats dashboard.
			// ZETA_WEB_GATEWAY_URL is the base of web-ui's Next-side `/api/*`
			// proxies (next.config beforeFiles rewrites + route handlers). The
			// gateway listener is loopback-only, and its port is configurable
			// (`--gateway-port`), so the child must be handed this origin —
			// otherwise it proxies to the default 43143 and fails with
			// ECONNREFUSED whenever serve runs on non-default ports.
			this.#webUiChild = await spawnWebUi(
				this.#webUiPort,
				formatServerUrl("127.0.0.1", this.#options.statsPort),
				formatServerUrl("127.0.0.1", this.#options.gatewayPort),
			);
			logger.info("Web UI backend started", { internalPort: this.#webUiPort });
		} catch (err) {
			// Degrade, never abort: the gateway, stats and the coordinator are
			// what terminals and `attach` consume, and a install that ships no
			// Web UI build must still have a backend. Port 0 makes every web
			// route answer the "no Web UI" page instead of proxying a socket
			// that does not exist.
			logger.warn("Failed to start Web UI backend", {
				error: err instanceof Error ? err.message : String(err),
			});
			this.#webUiPort = 0;
			this.#webUiChild = null;
		}
	}

	/**
	 * Ensure the shared coordinator session + router exist (always, even when
	 * no channel is enabled): the web-ui default chat and CLI attach target
	 * this session. Idempotent; created once per serve process.
	 */
	async #ensureMainSession(webConfig?: WebConfig): Promise<void> {
		if (this.#channelCoordinator) return;
		const config = webConfig ?? (await WebConfig.shared());
		// The coordinator is anchored in the stable default workspace, not the
		// serve process cwd (desktop installs launch from the app install dir):
		// its persisted transcript lives in the workspace's session dir so the
		// conversation shows up in the web UI session list and survives
		// restarts (file-less sessions are invisible), while the workspace
		// itself surfaces as the default project in the UI.
		const defaultWorkspace = defaultCoordinatorWorkspace();
		fs.mkdirSync(defaultWorkspace, { recursive: true });
		// Make the default workspace a real, self-explaining repo (git, official
		// AGENTS.md, persona, project-layer memory). Additive and idempotent: a
		// second startup writes nothing, and user edits are never overwritten.
		try {
			const init = await initializeDefaultWorkspace({ workspace: defaultWorkspace });
			if (init.created.length > 0 || init.committed) {
				logger.info("Default workspace initialised", {
					workspace: init.workspace,
					created: init.created,
					committed: init.committed,
				});
			}
		} catch (error) {
			logger.warn("Default workspace initialisation failed; continuing", {
				workspace: defaultWorkspace,
				error: error instanceof Error ? error.message : String(error),
			});
		}
		const coordinatorFile = await resolveCoordinatorFile(defaultWorkspace, process.cwd(), config);
		const coordinatorContext: ChannelToolContext = {
			sessionKey: "coordinator",
			projectDir: defaultWorkspace,
			relay: true,
		};
		const { session, realSessionId } = await startRpcSession(
			"__zeta_serve_coordinator__",
			coordinatorFile,
			defaultWorkspace,
			undefined,
			{
				channelSend: opts => this.#channelSendHook(opts, coordinatorContext),
				workspaceRun: opts => this.#workspaceRunHook(opts, coordinatorContext),
				imControl: params => this.#imControlHook("coordinator", params),
			},
			serveSessionClient(),
			// The coordinator is the default relay conversation: an IM session,
			// never a personal coding session in Studio/History/resume.
			{ kind: "im", botSessionId: "relay" },
		);
		this.#channelCoordinator = session.getSession();
		// Give the coordinator a recognizable name in the session list ("Zeta Bot"
		// relay conversation), distinct from user/workspace sessions.
		await this.#channelCoordinator.sessionManager.setSessionName("Zeta Bot (Relay)", "user").catch(() => {});
		registerMainSessionId(realSessionId);
		this.#router = new SessionRouter({
			coordinator: this.#channelCoordinator,
			webConfig: config,
			getLastInbound: () => this.#channelRuntimeRef?.host.lastInbound ?? null,
			getActiveInbound: () => this.#channelRuntimeRef?.host.activeInbound ?? [],
			sendText: (channelId, to, text, options) => {
				const runtime = this.#channelRuntimeRef;
				if (!runtime) throw new Error("IM channels are not started");
				return runtime.sendText(channelId, to, text, options);
			},
			defaultCwd: defaultWorkspace,
			channelSend: (opts, caller) => this.#channelSendHook(opts, caller),
			workspaceRun: (opts, caller) => this.#workspaceRunHook(opts, caller),
			imControl: (sessionKey, params) => this.#imControlHook(sessionKey, params),
			// Bot sessions route through startRpcSession so they register in the
			// web gateway (web-UI plan approval opens them by id) and never spawn
			// a duplicate live session on the same transcript.
			createBotSessionRuntime: async entry => {
				// An attached native conversation may already be resident in the
				// gateway (Studio/TUI). A live non-IM runtime cannot be re-owned
				// under a binding profile; fail explicitly rather than running two
				// writers or silently claiming the existing runtime.
				if (entry.reusesExistingTranscript) {
					const live = sessions.get(entry.nativeSessionId ?? entry.id);
					const origin = live?.isAlive() ? live.getSession().sessionManager?.getOrigin() : undefined;
					if (live?.isAlive() && origin?.kind !== "im") {
						throw new Error(
							`Conversation "${entry.name}" is live in Studio/TUI. Close it there before using it from IM.`,
						);
					}
				}
				// A bot/PM session runs in ITS project: never the default workspace
				// when the entry is bound to another repo.
				const cwd = entry.cwd ?? defaultWorkspace;
				const caller: ChannelToolContext = {
					sessionKey: entry.id,
					projectDir: cwd,
					...(entry.workspaceAlias !== undefined && { workspaceAlias: entry.workspaceAlias }),
				};
				const agentProfile = await this.#router!.agentProfileForEntry(entry);
				const { session } = await startRpcSession(
					`__zeta_serve_bot__${entry.id}`,
					entry.sessionFile,
					cwd,
					undefined,
					{
						channelSend: opts => this.#channelSendHook(opts, caller),
						workspaceRun: opts => this.#workspaceRunHook(opts, caller),
						imControl: params => this.#imControlHook(entry.id, params),
					},
					serveSessionClient(),
					{
						kind: "im",
						botSessionId: entry.id,
						...(entry.platform ? { channel: entry.platform } : {}),
						...(entry.chatId ? { chatId: entry.chatId } : {}),
						...(entry.workspaceAlias ? { workspaceAlias: entry.workspaceAlias } : {}),
					},
					agentProfile,
				);
				return session.getSession();
			},
		});
		registerImSessionCandidateReader(options => this.#router!.listSessionCandidates(options));
		registerImSwitchGateway({
			status: (instanceId, chatId, context) =>
				this.#router!.workspaceSwitchStatus(instanceId as never, chatId, context),
			confirm: (instanceId, chatId, context, requestId) =>
				this.#router!.confirmWorkspaceSwitch(instanceId as never, chatId, context, requestId),
			cancel: (instanceId, chatId, context, requestId) =>
				this.#router!.cancelWorkspaceSwitch(instanceId as never, chatId, context, requestId),
		});
		// Default-space session registry: the relay entry is the coordinator's
		// transcript and can never be deleted.
		await this.#router.ensureRelaySession(coordinatorFile);
		// Web-UI bot-session deletion reaches the live runtime through this hook.
		setBotSessionDispose(id => this.#router?.deleteBotSession(id));
	}

	/**
	 * Join the machine-local mesh. Failure is non-fatal: a standalone serve
	 * process keeps its single-process behavior, while the log names the
	 * process that owns the endpoint.
	 */
	async #startMesh(): Promise<void> {
		if (this.#mesh || getMeshNode()) return;
		try {
			const config = await WebConfig.load();
			const registry = AgentRegistry.global();
			const node = await MeshNode.start({
				workspaceRoot: defaultCoordinatorWorkspace(),
				configRoot: getConfigRootDir(),
				role: "main",
				localAgents: () =>
					registry
						.list()
						.filter(ref => ref.kind !== "advisor" && ref.status !== "aborted")
						.map(ref => ({
							id: ref.id,
							role: ref.kind === "main" ? "main" : "sub",
							status:
								ref.status === "running" || ref.status === "idle" || ref.status === "parked"
									? ref.status
									: "gone",
						})),
				deliver: async (envelope, localAgentId) => {
					const receipt = await IrcBus.global().send({
						from: envelope.from,
						to: localAgentId,
						body: envelope.body,
						...(envelope.replyTo !== undefined && { replyTo: envelope.replyTo }),
						...(envelope.metadata === undefined ? {} : { metadata: envelope.metadata }),
					});
					return { outcome: receipt.outcome, ...(receipt.error !== undefined && { error: receipt.error }) };
				},
				workspaceAliases: () => config.getWorkspaces().map(entry => ({ alias: entry.alias, path: entry.path })),
			});
			this.#mesh = node;
			setMeshNode(node);
			logger.info("mesh: joined", {
				workspaceId: node.workspaceId,
				alias: node.workspaceAlias,
				endpoint: node.endpoint,
			});
		} catch (error) {
			logger.warn("mesh: not joined (continuing standalone)", {
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	/** channel_send tool sink shared by the coordinator and every bot session. */
	#channelSendHook(opts: ChannelSendRequest, caller?: ChannelToolContext): Promise<void> {
		const router = this.#router;
		if (!router) throw new Error("IM channels are not started");
		// `push` defaults a bot session to its own chat and enforces allowedPeers.
		return router.push(opts, caller);
	}

	/** workspace_run tool sink shared by the coordinator and every bot session. */
	#workspaceRunHook(
		opts: { workspace: string; task: string },
		caller?: ChannelToolContext,
	): Promise<{ reply: string }> {
		const router = this.#router;
		if (!router) throw new Error("Workspace router is not started");
		// `caller` scopes a project-bound session to its own repo.
		return router.run(opts.workspace, opts.task, caller);
	}

	/**
	 * im_control tool sink shared by the coordinator and every bot session.
	 * `sessionKey` ("coordinator" or a bot-session id) lets the router resolve
	 * the invoking chat without guessing.
	 */
	#imControlHook(sessionKey: string, params: ImControlParams): Promise<ImControlResult> {
		return runImControl(this.#router, sessionKey, params, {
			listModels: () => this.#listModels(),
			setChatModel: (channelId, peer, provider, modelId) => this.#setChatModel(channelId, peer, provider, modelId),
			getChatModel: (channelId, peer) => this.#getChatModel(channelId, peer),
			getChannelStatus: () => getChannelStatus(),
		});
	}

	/**
	 * Start IM channels when the `channels` option is set or web.yml enables
	 * any channel. The coordinator session (created through the same RPC
	 * registry the web-ui uses) receives every inbound channel message, so
	 * bot and web-ui see one shared conversation.
	 */
	async #maybeStartChannels(): Promise<void> {
		if (this.#options.noChannels) return;
		// Register the live restart hook regardless of boot state: toggling a
		// channel in the web UI must take effect immediately (QR login included)
		// even when no channel was enabled at serve start.
		registerRestartChannels(async () => this.#restartChannels());
		try {
			const webConfig = await WebConfig.shared();
			await webConfig.reload();
			await this.#ensureMainSession(webConfig);
			await this.#startChannelRuntime(webConfig);
		} catch (error) {
			logger.warn("Failed to start IM channels", {
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	/** Stop the current channel runtime (if any) and clear its registrations. */
	async #stopChannelRuntime(): Promise<void> {
		const stopping = this.#channelRuntime;
		if (stopping) {
			await stopping.stop().catch(() => {});
			this.#channelRuntime = null;
		}
		if (this.#channelLock) {
			await this.#channelLock.release().catch(() => {});
			this.#channelLock = null;
		}
		this.#channelRuntimeRef = null;
		clearPendingWechatQr();
		for (const instanceId of stopping?.channels.keys() ?? []) {
			registerWechatReconnect(instanceId, null);
			registerWechatUnbind(instanceId, null);
		}
		registerChannelStatus(null);
		registerChannelSend(null);
	}

	/** Start the channel runtime when any channel is enabled (fresh copy). */
	async #startChannelRuntime(webConfig: WebConfig): Promise<void> {
		if (this.#options.noChannels) {
			await this.#stopChannelRuntime();
			return;
		}
		const data = webConfig.getData();
		const anyEnabled = data.channels.instances.some(instance => instance.enabled);
		if (!this.#options.channels && !anyEnabled) {
			await this.#stopChannelRuntime();
			return;
		}
		const coordinator = this.#channelCoordinator;
		if (!coordinator) throw new Error("IM coordinator is not started");
		await this.#stopChannelRuntime();
		// Claim the shared bot lock before binding any adapter. A normal CLI/TUI
		// session that already hosts these channels wins; this process stays up
		// without listeners instead of stealing updates from it.
		const acquired = await acquireChannelLock({
			lockPath: channelLockPath(path.dirname(webConfig.path)),
			metadata: {
				pid: process.pid,
				host: "serve",
				cwd: process.cwd(),
				sessionId: coordinator.sessionManager.getSessionId(),
				instances: [],
			},
		});
		if (!acquired.ok) {
			logger.warn("IM channels not started", { error: acquired.message });
			return;
		}
		this.#channelLock = acquired.lock;
		let runtime: ChannelRuntime;
		try {
			runtime = await startChannels(
				coordinator,
				webConfig,
				(instanceId, peer, body, messageId, context) => {
					const runtime = this.#channelRuntimeRef;
					if (!runtime) return;

					// Remote plan-approval replies: while a plan is awaiting
					// approval on this peer, an exact "1"-"4" reply resolves it
					// instead of reaching the session.
					const pendingKey = `${instanceId}:${peer}`;
					const pendingPlan = this.#pendingPlanApproval.get(pendingKey);
					if (pendingPlan) {
						// Expired approvals no longer intercept replies — the plan
						// may reference a stale file; treat the reply as a message.
						if (Date.now() > pendingPlan.expiresAt) {
							this.#pendingPlanApproval.delete(pendingKey);
						} else {
							const mode = parsePlanApprovalReply(body);
							if (mode) {
								this.#pendingPlanApproval.delete(pendingKey);
								void this.#executePendingPlanApproval(
									instanceId,
									peer,
									pendingPlan.planFilePath,
									mode,
									runtime,
									pendingPlan.session,
								);
								return;
							}
						}
					}

					void (async () => {
						try {
							await this.#routeInboundMessage(instanceId, peer, body, runtime, context, messageId);
						} catch (error) {
							// Never drop a message silently: log the failure so a broken
							// route (workspace session, bot session, relay) is visible in
							// ~/.zeta/logs instead of the chat going quiet.
							logger.error("Channel message routing failed", {
								instance: instanceId,
								peer,
								error: error instanceof Error ? error.message : String(error),
							});
						}
					})();
				},
				(instanceId, payload) => setPendingWechatQr(instanceId, payload),
				// Per-channel dedupe survives a serve restart/reconnect: retried
				// platform updates are dropped instead of answered twice.
				{ stateDir: path.dirname(webConfig.path) },
			);
		} catch (error) {
			await this.#channelLock?.release().catch(() => {});
			this.#channelLock = null;
			throw error;
		}
		this.#channelRuntime = runtime;
		await this.#channelLock?.update({
			instances: [...runtime.channels.entries()].map(([id, channel]) => ({ id, platform: channel.platform })),
		});
		this.#channelRuntimeRef = runtime;
		// The runtime owns the list: it includes channels that are enabled but
		// refused to start (empty allowlist) with the reason, so a settings page
		// never shows a healthy switch for a channel that never connected.
		registerChannelStatus(() => this.#channelRuntimeRef?.status() ?? []);
		// The gateway's IM write entry (`POST /api/channels/send`) resolves
		// against the same runtime, so an out-of-process caller gets the same
		// answers the in-process `channel_send` tool does: "not enabled" when
		// the channel is missing here, "not paired" when the channel refuses
		// the peer before sending, and the platform's own error otherwise.
		registerChannelSend(async (instanceId, to, text) => {
			const runtime = this.#channelRuntimeRef;
			if (!runtime || !runtime.channels.has(instanceId)) {
				return { ok: false, kind: "unknown-channel", message: `Channel instance not enabled: ${instanceId}` };
			}
			try {
				await runtime.sendText(instanceId, to, text);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return { ok: false, kind: classifySendError(message), message };
			}
			return { ok: true, instanceId, to };
		});
		for (const [instanceId, channel] of this.#channelRuntime.channels) {
			if (channel instanceof WeChatChannel) {
				registerWechatReconnect(instanceId, () => channel.reconnect());
				registerWechatUnbind(instanceId, () => channel.unbind());
			}
		}
		logger.info("IM channels started", { count: this.#channelRuntime.channels.size });
	}

	/** Live channel config re-apply: stop + re-start per the fresh web.yml. */
	async #restartChannels(): Promise<void> {
		try {
			const webConfig = await WebConfig.shared();
			await webConfig.reload();
			await this.#ensureMainSession(webConfig);
			await this.#startChannelRuntime(webConfig);
		} catch (error) {
			logger.warn("Failed to restart IM channels", {
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	/**
	 * Start a remote plan-mode request (`@plan <title>`): enable plan mode on
	 * the chat's target session (active bot session, else the relay
	 * coordinator), install the plan-proposal handler that delivers the
	 * finished plan to the user, then prompt for the plan.
	 */
	async #startRemotePlanRequest(
		channelId: ChannelId,
		peer: string,
		title: string,
		runtime: ChannelRuntime,
		workflow?: PlanWorkflow,
	): Promise<void> {
		const router = this.#router;
		const coordinator = this.#channelCoordinator;
		if (!router || !coordinator) {
			await runtime.sendText(channelId, peer, "会话尚未就绪，请稍后再试。");
			return;
		}
		const target = await router.resolveChatTargetSession(channelId, peer);
		if (!target.ok) {
			await runtime.sendText(channelId, peer, target.error);
			return;
		}
		const session = target.session;
		// planFilePath follows the existing plan-file rule
		// (`local://<slug>-plan.md` via planFileUrlForSlug). The agent may still
		// choose its own slug; resolveApprovedPlan re-locates the actual file
		// when the plan is submitted, and the handler below syncs state.
		const slug = planSlugFromSupplied(title) ?? "plan";
		session.setPlanModeState({
			enabled: true,
			planFilePath: planFileUrlForSlug(slug),
			workflow: workflow ?? "parallel",
		});
		session.setPlanProposalHandler(proposedTitle =>
			this.#handleRemotePlanProposal(channelId, peer, proposedTitle, session, runtime),
		);
		await session.prompt(`制定计划: ${title}…`);
	}

	/**
	 * Plan-proposal handler for remote plan mode: resolve the authoritative
	 * plan file, sync plan-mode state to it (so web-ui get_state / plan_approve
	 * target the real file), register the pending IM approval, and deliver the
	 * plan to the user as an image (text fallback).
	 */
	async #handleRemotePlanProposal(
		channelId: ChannelId,
		peer: string,
		proposedTitle: string,
		session: AgentSession,
		runtime: ChannelRuntime,
	): Promise<AgentToolResult<unknown>> {
		const result = await session.preparePlanForReview(proposedTitle);
		const state = session.getPlanModeState();
		const planFilePath = result.details?.planFilePath ?? state?.planFilePath ?? "local://PLAN.md";
		const title = result.details?.title ?? proposedTitle;
		if (state) {
			session.setPlanModeState({ ...state, planFilePath });
		}
		this.#pendingPlanApproval.set(`${channelId}:${peer}`, {
			planFilePath,
			expiresAt: Date.now() + ZetaServer.PLAN_APPROVAL_TTL_MS,
			session,
		});

		const content = await session.getPlanFileContent(planFilePath);
		if (content) {
			const planTitle = humanizePlanTitle(title);
			const { pngData, markdown } = await renderPlanToPng(content);
			if (pngData) {
				const image: ChatImage = { data: pngData, mime: "image/png" };
				await runtime.sendImage(channelId, peer, image, planTitle || undefined);
				await runtime.sendText(channelId, peer, PLAN_APPROVAL_INSTRUCTIONS);
			} else {
				await runtime.sendText(
					channelId,
					peer,
					`计划已就绪${planTitle ? `：${planTitle}` : ""}：\n\n${markdown}\n\n${PLAN_APPROVAL_INSTRUCTIONS}`,
				);
			}
		}
		return result;
	}

	/** Execute a remote plan-approval decision on the session that produced the plan. */
	async #executePendingPlanApproval(
		channelId: ChannelId,
		peer: string,
		planFilePath: string,
		mode: PlanApproveMode,
		runtime: ChannelRuntime,
		session: AgentSession,
	): Promise<void> {
		try {
			const result = await approveRemotePlan(
				session,
				{ planFilePath, mode },
				{
					getArtifactsDir: () => session.sessionManager.getArtifactsDir(),
					getSessionId: () => session.sessionManager.getSessionId(),
				},
			);
			if (result.approved) {
				const text = session.getLastAssistantText()?.trim() ?? "";
				await runtime.sendText(channelId, peer, text ? `计划执行完成：\n\n${text}` : "计划已开始执行。");
			} else if (mode !== "cancel") {
				await runtime.sendText(channelId, peer, `计划未执行：${result.error ?? "未知错误"}`);
			}
		} catch (error) {
			logger.warn("Remote plan approval failed", {
				channel: channelId,
				mode,
				error: error instanceof Error ? error.message : String(error),
			});
			await runtime
				.sendText(channelId, peer, `计划执行失败：${error instanceof Error ? error.message : String(error)}`)
				.catch(() => {});
		}
	}

	/** Route one inbound channel message: commands → workspace direct → active bot
	 *  session → relay coordinator (with the chat's reply-language prefix). */
	async #routeInboundMessage(
		instanceId: string,
		peer: string,
		body: string,
		runtime: ChannelRuntime,
		context: ImDeliveryContext = {},
		messageId?: string,
	): Promise<void> {
		const router = this.#router;
		const consumed = await routeWorkspaceCommand(body, peer, {
			router,
			channelId: instanceId,
			instanceId,
			peer,
			...(context.threadId ? { threadId: context.threadId } : {}),
			...(context.userId ? { userId: context.userId } : {}),
			...(messageId ? { messageId } : {}),
			sendText: (text, options) => runtime.sendText(instanceId, peer, text, options),
			planRequest: (title, workflow) => this.#startRemotePlanRequest(instanceId, peer, title, runtime, workflow),
			fallback: async () => {},
			channelStatus: () => getChannelStatus(),
			listModels: () => this.#listModels(),
			setChatModel: (provider, modelId) => this.#setChatModel(instanceId, peer, provider, modelId),
			getChatModel: () => this.#getChatModel(instanceId, peer),
		});
		if (consumed) return;
		// `@agent use` wins; then the chat's project — its bot session (a PM
		// bound to one repo), its direct workspace binding, or the channel
		// default — and finally the relay coordinator. A binding that cannot be
		// opened reports an error; it never silently falls back to the default
		// workspace, which would answer for a repository it does not own.
		const route = router ? await router.resolveChatTarget(instanceId, peer, context) : ({ kind: "relay" } as const);
		if (route.kind === "agent" && router) {
			const result = await router.deliverToAgent(route.target, instanceId, peer, body, {
				...context,
				...(messageId ? { messageId } : {}),
			});
			if (!result.ok) {
				logger.warn("Agent-target injection failed", { channel: instanceId, error: result.error });
				await runtime.sendText(
					instanceId,
					peer,
					`Failed to reach agent ${route.target}: ${result.error ?? "unknown error"}`,
				);
			}
			return;
		}
		if (route.kind === "bot" && router) {
			const result = await router.deliverToBotSession(route.id, instanceId, peer, body, {
				...context,
				...(messageId ? { messageId } : {}),
			});
			if (!result.ok) {
				logger.warn("Bot session injection failed", { channel: instanceId, id: route.id, error: result.error });
				await runtime.sendText(
					instanceId,
					peer,
					`无法投递到 Bot 会话 ${route.id}：${result.error ?? "unknown error"}`,
				);
			}
			return;
		}
		if (route.kind === "workspace" && router) {
			const result = await router.deliverDirect(route.alias, instanceId, peer, body, {
				...context,
				...(messageId ? { messageId } : {}),
			});
			if (!result.ok) {
				logger.warn("Direct-mode injection failed", {
					channel: instanceId,
					alias: route.alias,
					error: result.error,
				});
				await runtime.sendText(
					instanceId,
					peer,
					`无法连接到工作区 [${route.alias}]：${result.error ?? "unknown error"}`,
				);
			}
			return;
		}
		if (route.kind === "unavailable") {
			logger.warn("Chat binding unavailable", {
				channel: instanceId,
				alias: route.alias,
				error: route.error,
			});
			await runtime.sendText(instanceId, peer, `无法打开工作区 [${route.alias}]：${route.error}`);
			return;
		}
		// Relay: prefix the chat's reply language so the shared coordinator
		// session replies in the right language without per-chat system prompts
		// (the prefix stays in the transcript as a one-line hint).
		const lang = router ? await router.languageFor(instanceId, peer) : undefined;
		const relayBody = lang ? `[Language: ${lang === "zh" ? "zh-CN" : "en"}] ${body}` : body;
		const platform = runtime.channels.get(instanceId)?.platform ?? "unknown";
		const metadata = buildImUserMessageMetadata({
			platform,
			instance: instanceId,
			chatId: peer,
			...(context.threadId ? { threadId: context.threadId } : {}),
			...(context.userId ? { senderId: context.userId } : {}),
			...(context.senderName ? { senderName: context.senderName } : {}),
			...(context.chatName ? { chatName: context.chatName } : {}),
			...(context.chatExternal === undefined ? {} : { chatExternal: context.chatExternal }),
			messageId: messageId ?? `${instanceId}:${peer}:${Date.now()}`,
			sentAt: context.sentAt ?? Date.now(),
			...(context.attachments ? { attachments: context.attachments } : {}),
			route: { workspaceAlias: "main" },
		});
		await runtime.host.deliver(
			instanceId,
			peer,
			relayBody,
			messageId,
			context.userId ? { senderId: context.userId } : {},
			metadata as unknown as Record<string, unknown>,
		);
	}

	async #startGateway(): Promise<void> {
		try {
			this.#gateway = await startWebGateway(this.#options.gatewayPort);
			logger.info("Web Gateway started", { port: this.#gateway.port });
		} catch (err) {
			// In-process dispatch keeps working; only dev-mode rewrites lose
			// their target.
			logger.warn("Failed to start Web Gateway listener", {
				port: this.#options.gatewayPort,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	/** Available models grouped by provider, alphabetical (stable `!model` numbering). */
	async #listModels(): Promise<{ provider: string; models: string[] }[]> {
		const registry = await getSharedModelRegistry();
		const groups = new Map<string, string[]>();
		for (const model of registry.getAvailable()) {
			const list = groups.get(model.provider) ?? [];
			list.push(model.id);
			groups.set(model.provider, list);
		}
		return [...groups.entries()]
			.map(([provider, models]) => ({ provider, models: [...models].sort() }))
			.sort((a, b) => a.provider.localeCompare(b.provider));
	}

	/** `!model <provider> <id>` — switch the chat's target session (bot or relay). */
	async #setChatModel(
		channelId: ChannelId,
		peer: string,
		provider: string,
		modelId: string,
	): Promise<{ ok: true; provider: string; modelId: string } | { ok: false; error: string }> {
		const router = this.#router;
		const target = router ? await router.resolveChatTargetSession(channelId, peer) : null;
		if (!target?.ok) return { ok: false, error: target?.error ?? "No target session" };
		const registry = await getSharedModelRegistry();
		const model = registry.getAvailable().find(m => m.provider === provider && m.id === modelId);
		if (!model) return { ok: false, error: `Model ${provider}/${modelId} is not available` };
		await target.session.setModel(model);
		await this.#router?.setChatModel(channelId, peer, { provider, model: modelId });
		return { ok: true, provider, modelId };
	}

	/** Current model of the chat's target session (`!status`). */
	async #getChatModel(channelId: ChannelId, peer: string): Promise<{ provider: string; modelId: string } | null> {
		const router = this.#router;
		const target = router ? await router.resolveChatTargetSession(channelId, peer) : null;
		if (!target?.ok) return null;
		const model = target.session.model;
		return model ? { provider: model.provider, modelId: model.id } : null;
	}

	#createMainServer(): ReturnType<typeof Bun.serve> {
		const { port, statsPort } = this.#options;
		const webUiPort = this.#webUiPort;
		const webAppDir = this.#webAppDir;
		const pagesDir = this.#pagesDir;
		const webUiInternal = `http://127.0.0.1:${webUiPort}`;
		const statsInternal = `http://127.0.0.1:${statsPort}`;
		// The gateway dispatcher lives in-process; the standalone listener is
		// only for dev-mode Next access.
		const gatewayRunning = !this.#options.statsOnly;
		// Loopback by default; operators may explicitly expose the server to the
		// LAN (or WAN) via `--host`/`remote.host`/`ZETA_SERVE_HOSTNAME`. A
		// non-loopback bind MUST pair with a configured remote token or every
		// API request is rejected by the access gate, and the serve command
		// already refuses a plaintext exposure without an explicit opt-in.
		const hostname = this.#options.host;
		if (!isLoopbackHostname(hostname)) {
			logger.warn(
				this.#options.tls
					? "正在非 loopback 地址以 HTTPS 监听 —— 远程客户端必须携带 remote.token"
					: "正在非 loopback 地址以明文 HTTP 监听 —— 远程客户端必须携带 remote.token，且应通过 TLS 反向代理暴露",
				{ hostname },
			);
		}

		const server = Bun.serve<TerminalWsData>({
			port,
			hostname,
			// Built-in TLS: the certificate/key were validated by the serve
			// command before this point (both present, both readable).
			...(this.#options.tls
				? { tls: { cert: Bun.file(this.#options.tls.cert), key: Bun.file(this.#options.tls.key) } }
				: {}),
			// Agent streams are Server-Sent Events and may stay quiet between turns.
			idleTimeout: 0,
			// Terminal data plane (spec §15): the one WebSocket surface; auth
			// (loopback / one-time ticket) lives in handleTerminalWsUpgrade.
			websocket: {
				open(ws) {
					// Studio sockets are registered with the Studio host here too:
					// the main listener owns the renderer's same-origin `/api/v1`
					// events upgrade, and only the gateway used to attach them, so
					// every command.receipt was emitted into an empty socket map.
					if (ws.data.kind === "studio") {
						studioHost().attachSocket(ws.data.sessionId, ws);
						return;
					}
					terminalWebSocketHandler.open?.(ws);
				},
				message(ws, message) {
					if (ws.data.kind === "studio") return;
					terminalWebSocketHandler.message?.(ws, message);
				},
				close(ws) {
					if (ws.data.kind === "studio") {
						studioHost().detachSocket(ws.data.sessionId, ws);
						return;
					}
					terminalWebSocketHandler.close?.(ws, 1000, "");
				},
			},
			async fetch(req, srv) {
				const remoteAddr = srv?.requestIP(req)?.address;

				// Studio event sockets, then terminal WS upgrades, short-circuit
				// before classifyRequest: they are GETs that the REST handlers
				// cannot answer.
				if (isStudioWsUpgradeRequest(req)) {
					const response = await studioHost().upgrade(req, srv, remoteAddr);
					return response ?? new Response(null);
				}
				if (gatewayRunning && isTerminalWsUpgradeRequest(req)) {
					const response = await handleTerminalWsUpgrade(req, srv, remoteAddr);
					// Null means the socket was upgraded; the fetch result is moot.
					return response ?? new Response(null);
				}

				const route = classifyRequest(req, webUiPort, gatewayRunning, pagesDir !== null);

				switch (route.type) {
					case "stats": {
						// The stats dashboard is a separate service but shares the same
						// exposure: loopback passes, everyone else needs a live token and
						// hits the same rate-limited gate.
						const denied = hostIsLoopback(req, remoteAddr)
							? null
							: await checkRemoteAccess(req, remoteAddr ?? "unknown");
						return denied ?? proxyRequest(req, statsInternal);
					}
					case "gateway":
						return webGatewayFetch(req, remoteAddr);
					case "studio":
						return studioHost().handle(req, remoteAddr);
					case "webapp": {
						const pathname = new URL(req.url).pathname;
						const pagePath = pagesDir ? resolvePagesSurfacePath(pathname) : null;
						if (pagesDir && pagePath) {
							const rewritten = new URL(req.url);
							rewritten.pathname = pagePath;
							return serveStudioWebApp(
								new Request(rewritten.toString(), { method: req.method, headers: req.headers }),
								pagesDir,
							);
						}
						return new Response("Not found", { status: 404 });
					}
					case "webui":
						return proxyRequest(req, webUiInternal);
					case "unavailable":
						// A deliberate placeholder, not an outage: answer 200 so status
						// checks and the browser treat it as the page it is.
						return new Response(NO_WEB_UI_PAGE, {
							status: 200,
							headers: { "content-type": "text/html; charset=utf-8" },
						});
				}
				// Exhaustive above; a fallback keeps the handler's return type `Response`.
				return new Response("Not found", { status: 404 });
			},
		});

		return server;
	}

	/**
	 * 等待 Web UI 后端就绪（通过轮询健康检查）。
	 */
	async waitForWebUiReady(timeoutMs = 15000): Promise<boolean> {
		if (this.#webUiPort === 0) return false;
		const deadline = Date.now() + timeoutMs;
		const url = `http://127.0.0.1:${this.#webUiPort}`;

		while (Date.now() < deadline) {
			try {
				const res = await fetch(url);
				if (res.ok) return true;
			} catch {
				// Server not ready yet
			}
			await Bun.sleep(500);
		}
		return false;
	}
}

// ---------------------------------------------------------------------------
// Convenience: one-shot start matching the serve command pattern
// ---------------------------------------------------------------------------

export async function startZetaServer(options: ZetaServerOptions = {}): Promise<ZetaServerInstance> {
	const server = new ZetaServer(options);
	const instance = await server.start();

	// Wait for Web UI to be ready, then optionally open browser
	if (!options.statsOnly) {
		await server.waitForWebUiReady();
	}

	if (!options.noBrowser) {
		await Bun.sleep(500);
		if (!options.statsOnly) {
			openPath(instance.url);
		} else if (!options.webOnly) {
			openPath(instance.statsUrl);
		}
	}

	return instance;
}
