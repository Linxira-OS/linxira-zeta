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
	isBunTestRuntime,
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
	isOutboundPeerAllowed,
	outboundPeerDeniedMessage,
	PendingPlanApprovals,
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
import { approveRemotePlan, type PlanApprovalScope, type PlanApproveMode } from "../channels/plan-approval";
import { renderPlanToPng } from "../channels/plan-image";
import { type ChannelToolContext, type ImDeliveryContext, SessionRouter } from "../channels/session-router";
import { buildImUserMessageMetadata } from "../session/session-im";
import { normalizeFullWidth, routeWorkspaceCommand } from "../channels/workspace-router";
import { Settings } from "../config/settings";
import { WebConfig } from "../config/web-config";
import { defaultCoordinatorWorkspace, initializeDefaultWorkspace } from "../default-workspace";
import { IrcBus } from "../irc/bus";
import { bindHostAgentMesh } from "../irc/mesh";
import { MeshNode } from "../mesh/mesh-node";
import { getMeshNode, setMeshNode } from "../mesh/global";
import { currentLanguage } from "../i18n";
import { humanizePlanTitle, planFileUrlForSlug, planSlugFromSupplied } from "../plan-mode/approved-plan";
import type { PlanWorkflow } from "../plan-mode/state";
import type { AgentSession } from "../session/agent-session";
import { AgentRegistry } from "../registry/agent-registry";
import { cfgTaskCrossInstance } from "../task/settings";
import { SessionManager } from "../session/session-manager";
import { openPath } from "../utils/open";
import {
	claimServeOwnership,
	clearServeRegistration,
	releaseServeOwnership,
	writeServeInstanceRegistration,
	writeServeRegistration,
	type ServeOwnerRecord,
} from "./serve-registry";
import type { ServeTlsPaths } from "./serve-access";
import { clearActiveServeListener, setActiveServeListener } from "./auth/endpoint-identity";
import { startWebGateway, webGatewayFetch, type WebGatewayInstance } from "./web-gateway";
import { checkRemoteAccess, isGenuinelyLocalRequest } from "./web-gateway/remote-access";
import { handleStatsRequest, isStatsApiPath, isStatsProxyPath } from "./stats-proxy";

export { normalizeProxiedResponse } from "./stats-proxy";
import { classifySendError, registerChannelSend } from "./web-gateway/channels";
import {
	handleTerminalWsUpgrade,
	isTerminalWsUpgradeRequest,
	terminalWebSocketHandler,
	type TerminalWsData,
} from "./web-gateway/terminal";
import { registerServeInstanceUrls } from "./web-gateway/identity";
import { PAGES_DIRECT_ENTRY_PATHS, resolvePagesDir, resolvePagesSurfacePath, servePagesWebApp } from "./pages-web-app";
import { isPagesRequest, isPagesWsUpgradeRequest, pagesHost } from "./pages-host";
import { shutdownPagesEvaluations } from "./pages-host/services/evaluation-runtime";
import { shutdownComputerPrivateResources } from "./pages-host/services/computer-runtime";
import { shutdownPredictionPrivateResources } from "./pages-host/services/prediction-runtime";
import { shutdownPagesMedia } from "./pages-host/services/media-runtime.js";
import { sessions, startRpcSession } from "./web-gateway/agents";
import { cleanupSessionWorktreesOnShutdown } from "./pages-host/services/session-worktrees-runtime";
import { serveSessionClient } from "./web-gateway/desktop";
import { getSharedModelRegistry } from "./web-gateway/auth";
import { setBotSessionDispose } from "./web-gateway/running-sessions";
import { pagesPrivateResources } from "./pages-host/private-resources.js";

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
	type: "stats" | "gateway" | "pages" | "pages-static" | "unavailable";
}

/**
 * What a browser sees when the fallback-pages bundle is absent. Reaching this
 * page proves the backend is alive; the terminal, gateway and stats surfaces
 * keep working. It never offers a retired Work Studio renderer.
 */
export const NO_PAGES_PAGE = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Linxira Zeta · Pages</title>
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
<h1>兜底页面未构建 · Pages build not found</h1>
<p class="sub">旧 Work Studio 渲染器已退役（ADR-0100），不再构建或随包发布。请使用终端、
     Gateway、Stats，或构建 Team/Rooms/IM/Models/Board/Plugins 兜底页面。</p>
<div class="card">
<p>现在可以继续使用：</p>
<ul>
<li>终端 · Terminal：<code>zetacode</code> 连接到此后端（与本页面同一套会话）。</li>
<li>网关 · Gateway：同一端口下的 <code>/api/*</code> 与 RPC WebSocket。</li>
<li>统计 · Stats：<code>zetacode stats</code> 打开本地统计面板。</li>
</ul>
</div>
</main></html>`;

/**
 * Classify an incoming request based on its URL path.
 * Extracted as a standalone function so routing logic can be tested without
 * a running Bun.serve server.
 */
export function classifyRequest(req: Request, gatewayRunning = false, pagesAvailable = false): ZetaServerRoute {
	const path = new URL(req.url).pathname;

	// The Pages host owns `/health` and the whole `/api/v1/*` surface the
	// fallback pages speak; no other route may answer them.
	if (isPagesRequest(req)) {
		return { type: "pages" };
	}

	// Same-origin Stats Dashboard ingress (ADR-0183) wins over page/gateway
	// fallbacks and shares the legacy API route classification.
	if (isStatsProxyPath(path) || isStatsApiPath(path)) {
		return { type: "stats" };
	}

	if (path.startsWith("/api/") || path === "/plugins/view" || path.startsWith("/plugins/view/")) {
		return gatewayRunning ? { type: "gateway" } : { type: "unavailable" };
	}

	// Only scoped page entries are served from disk. The retired Work Studio
	// renderer is never served; there is no Next child.
	const directPath = path.length > 1 ? path.replace(/\/+$/, "") : path;
	if (
		pagesAvailable &&
		(path === "/" ||
			path.startsWith("/pages/") ||
			path === "/zeta-pages" ||
			path.startsWith("/zeta-pages/") ||
			PAGES_DIRECT_ENTRY_PATHS[directPath] === true)
	) {
		return { type: "pages-static" };
	}

	return { type: "unavailable" };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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
/** Reply options sent with a delivered plan; a user reply maps to a mode. */
const PLAN_APPROVAL_INSTRUCTIONS = "回复 1 执行 / 2 压缩后执行 / 3 新会话执行 / 4 取消";

export { parsePlanApprovalReply } from "../channels/plan-approval";

/**
 * Whether a consumed chat command changes the chat's target/session binding.
 * A pending remote plan is tied to the session that proposed it, so any
 * binding/session change expires it instead of letting a stale reply execute
 * against the old target.
 */
function isBindingChangeCommand(body: string): boolean {
	const lower = normalizeFullWidth(body).trim().toLowerCase();
	if (lower.startsWith("*")) return true;
	if (!/^[@!](workspace|session|agent|draft|work)\b/i.test(lower)) return false;
	if (/^[@!]draft\b/i.test(lower) || /^[@!]work\b/i.test(lower)) return true;
	if (/^[@!]workspace\s*$/i.test(lower) || /^[@!]agent\s*$/i.test(lower)) return false;
	return /(^|\s)(use|confirm|bind|unbind|relay|back|main|new|project|close|rename|delete)(\s|$)/i.test(lower);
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
	/** Daemon agents-room presence for every serve-hosted root session. */
	#agentMesh: (() => void) | null = null;
	#agentMeshSettingsUnlisten: (() => void) | null = null;
	/** Remote plan-approval pending state, bound to instance+chat+thread+sender.
	 *  The plan is approved against the session that produced it (relay
	 *  coordinator or a bot session). */
	#pendingPlanApprovals = new PendingPlanApprovals();

	/** Upper bound a remote plan waits for an approval reply before expiring. */
	static readonly PLAN_APPROVAL_TTL_MS = 30 * 60_000;
	readonly #pagesDir = resolvePagesDir();
	#running = false;
	/** True when this instance owns the profile's single-Serve lock. */
	#ownsMachine = false;

	constructor(options: ZetaServerOptions = {}) {
		this.#options = {
			port: options.port ?? ZETA_WEB_PORT,
			host: options.host ?? process.env.ZETA_SERVE_HOSTNAME ?? "127.0.0.1",
			tls: options.tls ?? null,
			allowPlainHttp: options.allowPlainHttp ?? false,
			statsPort: options.statsPort ?? ZETA_STATS_PORT,
			// 默认不打开系统浏览器：服务仅监听端口，由 UI 壳（Terminal/pages）消费。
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
		// Single-Serve ownership (ADR-0180): one ordinary Serve owns this
		// machine profile. Claim before any listener binds so a concurrent
		// launch cannot start beside us; isolated `--own-instance` runtimes
		// are explicit exceptions with their own ports and runtime root.
		const startedAt = new Date();
		if (!this.#options.instanceRoot) {
			const owner: ServeOwnerRecord = {
				pid: process.pid,
				version: VERSION,
				startedAt: startedAt.toISOString(),
				webUrl: this.url,
				statsUrl: this.statsUrl,
				gatewayUrl: this.#options.statsOnly ? null : formatServerUrl("127.0.0.1", this.#options.gatewayPort),
				cwd: process.cwd(),
			};
			const claim = claimServeOwnership(owner);
			if (!claim.ok) throw new Error(claim.message);
			this.#ownsMachine = true;
		}
		this.#running = true;

		try {
			const { statsPort, webOnly, statsOnly } = this.#options;
			const statsEnabled = statsOnly || !webOnly;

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

			// The pairing surface displays and records the endpoint's own TLS SPKI.
			// Snapshot the listener's material and origins here: a later in-place
			// certificate rotation must not change the pin the listener actually
			// serves, and a plaintext listener must never inherit `remote.tls`.
			setActiveServeListener({
				tls: this.#options.tls,
				host: this.#options.host,
				port: this.#options.port,
				scheme: this.scheme,
			});

			// 1. Start the Stats Dashboard unless --web-only disabled it. `--stats-only`
			//    is explicitly stats (no front door); the default starts both.
			if (statsEnabled) {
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
				this.#startAgentMesh(globalSettings ?? null);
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
			const urls = { webUrl: this.url, statsUrl: this.statsUrl, gatewayUrl: this.#gateway?.url ?? null };
			if (!statsOnly) {
				// Stats-only mode serves no HTTP front door or identity endpoint, so it
				// neither binds the main listener nor publishes a registration that no
				// probe could ever confirm.
				registerServeInstanceUrls(urls, startedAt);
				this.#server = this.#createMainServer();
				const registration = {
					pid: process.pid,
					...urls,
					version: VERSION,
					startedAt: startedAt.toISOString(),
					cwd: process.cwd(),
					// Only a desktop-spawned instance has an open bridge; a reusing
					// shell adopts this to validate the tokens the gateway issues.
					desktopOpenSecret: process.env.ZETA_DESKTOP_OPEN_SECRET || undefined,
					pagesPrivate: await pagesPrivateResources(),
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
		try {
			await this.#shutdownResources();
		} finally {
			// Release the single-Serve lock only after listeners are down, so a
			// successor cannot claim the profile and race our sockets.
			if (this.#ownsMachine) {
				this.#ownsMachine = false;
				releaseServeOwnership(process.pid);
			}
		}
	}

	async #shutdownResources(): Promise<void> {
		this.#running = false;
		clearActiveServeListener();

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
		await Promise.all([shutdownPagesEvaluations(), shutdownComputerPrivateResources(), shutdownPagesMedia()]);

		await this.#stopChannelRuntime();
		registerRestartChannels(null);
		registerMainSessionId(null);
		this.#channelCoordinator = null;
		this.#agentMeshSettingsUnlisten?.();
		this.#agentMeshSettingsUnlisten = null;
		this.#agentMesh?.();
		this.#agentMesh = null;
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
			// never a personal coding session in Pages/History/resume.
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
				// gateway (Pages/TUI). A live non-IM runtime cannot be re-owned
				// under a binding profile; fail explicitly rather than running two
				// writers or silently claiming the existing runtime.
				if (entry.reusesExistingTranscript) {
					const live = sessions.get(entry.nativeSessionId ?? entry.id);
					const origin = live?.isAlive() ? live.getSession().sessionManager?.getOrigin() : undefined;
					if (live?.isAlive() && origin?.kind !== "im") {
						throw new Error(
							`Conversation "${entry.name}" is live in the TUI/Web pages. Close it there before using it from IM.`,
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

	/** Join the daemon agents room for every serve-hosted root session. */
	#startAgentMesh(settings: Settings | null): void {
		// Unit tests start ZetaServer in-process with isolated homes; do not
		// spawn a machine daemon just to advertise a fixture host. Production
		// serve always joins the room.
		if (isBunTestRuntime()) return;
		const apply = (enabled: boolean) => {
			if (enabled) {
				if (this.#agentMesh) return;
				try {
					this.#agentMesh = bindHostAgentMesh(defaultCoordinatorWorkspace());
				} catch (error) {
					logger.warn("agent-mesh: not joined (continuing standalone)", {
						error: error instanceof Error ? error.message : String(error),
					});
				}
				return;
			}
			this.#agentMesh?.();
			this.#agentMesh = null;
		};
		if (!settings) {
			apply(true);
			return;
		}
		try {
			this.#agentMeshSettingsUnlisten = cfgTaskCrossInstance.listen(settings, apply);
		} catch (error) {
			logger.warn("agent-mesh: setting listener failed", {
				error: error instanceof Error ? error.message : String(error),
			});
		}
		apply(cfgTaskCrossInstance.get(settings));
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
			setChatModel: (channelId, peer, provider, modelId, context) =>
				this.#setChatModel(channelId, peer, provider, modelId, context),
			getChatModel: (channelId, peer, context) => this.#getChatModel(channelId, peer, context),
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
		this.#pendingPlanApprovals.clear();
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
					// approval on THIS instance+chat+thread+sender, an exact
					// "1"-"4" reply resolves it instead of reaching the session.
					// A reply from another sender or thread is not an approval and
					// falls through to normal routing.
					const planScope: PlanApprovalScope = {
						instanceId,
						peer,
						...(context?.threadId ? { threadId: context.threadId } : {}),
						...(context?.userId ? { userId: context.userId } : {}),
					};
					const approval = this.#pendingPlanApprovals.take(planScope, body, {
						isValid: entry => entry.session.getPlanModeState()?.enabled === true,
					});
					if (approval) {
						void this.#executePendingPlanApproval(
							instanceId,
							peer,
							approval.planFilePath,
							approval.mode,
							runtime,
							approval.session,
						);
						return;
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
				// platform updates are dropped instead of answered twice. The
				// host/session are recorded in the machine-wide account leases.
				{
					stateDir: path.dirname(webConfig.path),
					host: "serve",
					sessionId: coordinator.sessionManager.getSessionId(),
				},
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
			// Same bound/allowed peer policy as the in-process channel_send tool:
			// an arbitrary platform id is refused even for the gateway operator.
			const instance = webConfig.getChannelInstance(instanceId);
			if (!instance) {
				return { ok: false, kind: "unknown-channel", message: `Channel instance not enabled: ${instanceId}` };
			}
			if (!isOutboundPeerAllowed(instance, to, webConfig.getImBindings())) {
				return { ok: false, kind: "unpaired", message: outboundPeerDeniedMessage(instanceId, to) };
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
		scope?: PlanApprovalScope,
	): Promise<void> {
		const router = this.#router;
		const coordinator = this.#channelCoordinator;
		if (!router || !coordinator) {
			await runtime.sendText(channelId, peer, "会话尚未就绪，请稍后再试。");
			return;
		}
		const approvalScope: PlanApprovalScope = scope ?? { instanceId: channelId, peer };
		const target = await router.resolveChatTargetSession(channelId, peer, {
			...(approvalScope.threadId ? { threadId: approvalScope.threadId } : {}),
			...(approvalScope.userId ? { userId: approvalScope.userId } : {}),
		});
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
			this.#handleRemotePlanProposal(channelId, peer, proposedTitle, session, runtime, approvalScope),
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
		scope: PlanApprovalScope = { instanceId: channelId, peer },
	): Promise<AgentToolResult<unknown>> {
		const result = await session.preparePlanForReview(proposedTitle);
		const state = session.getPlanModeState();
		const planFilePath = result.details?.planFilePath ?? state?.planFilePath ?? "local://PLAN.md";
		const title = result.details?.title ?? proposedTitle;
		if (state) {
			session.setPlanModeState({ ...state, planFilePath });
		}
		this.#pendingPlanApprovals.register(scope, {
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
		const commandScope = {
			...(context.threadId ? { threadId: context.threadId } : {}),
			...(context.userId ? { userId: context.userId } : {}),
		};
		const consumed = await routeWorkspaceCommand(body, peer, {
			router,
			channelId: instanceId,
			instanceId,
			peer,
			...commandScope,
			...(messageId ? { messageId } : {}),
			sendText: (text, options) => runtime.sendText(instanceId, peer, text, options),
			planRequest: (title, workflow) =>
				this.#startRemotePlanRequest(instanceId, peer, title, runtime, workflow, {
					instanceId,
					peer,
					...commandScope,
				}),
			fallback: async () => {},
			channelStatus: () => getChannelStatus(),
			listModels: () => this.#listModels(),
			setChatModel: (provider, modelId, scope) => this.#setChatModel(instanceId, peer, provider, modelId, scope),
			getChatModel: scope => this.#getChatModel(instanceId, peer, scope),
		});
		if (consumed) {
			if (isBindingChangeCommand(body)) {
				this.#pendingPlanApprovals.clearScope({ instanceId, peer, ...commandScope });
			}
			return;
		}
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
		context: { threadId?: string; userId?: string } = {},
	): Promise<{ ok: true; provider: string; modelId: string } | { ok: false; error: string }> {
		const router = this.#router;
		const target = router ? await router.resolveChatTargetSession(channelId, peer, context) : null;
		if (!target?.ok) return { ok: false, error: target?.error ?? "No target session" };
		const registry = await getSharedModelRegistry();
		const model = registry.getAvailable().find(m => m.provider === provider && m.id === modelId);
		if (!model) return { ok: false, error: `Model ${provider}/${modelId} is not available` };
		await target.session.setModel(model);
		await this.#router?.setChatModel(channelId, peer, { provider, model: modelId }, context);
		return { ok: true, provider, modelId };
	}

	/** Current model of the chat's target session (`!status`). */
	async #getChatModel(
		channelId: ChannelId,
		peer: string,
		context: { threadId?: string; userId?: string } = {},
	): Promise<{ provider: string; modelId: string } | null> {
		const router = this.#router;
		const target = router ? await router.resolveChatTargetSession(channelId, peer, context) : null;
		if (!target?.ok) return null;
		const model = target.session.model;
		return model ? { provider: model.provider, modelId: model.id } : null;
	}

	#createMainServer(): ReturnType<typeof Bun.serve> {
		const { port, statsPort, webOnly, statsOnly } = this.#options;
		const pagesDir = this.#pagesDir;
		// The dashboard binds loopback; this is the origin identity.statsUrl
		// publishes for a normal local serve, kept loopback so a wildcard/LAN
		// public Host is never dialed or forwarded to the dashboard.
		const statsInternal = `http://127.0.0.1:${statsPort}`;
		const statsEnabled = statsOnly || !webOnly;
		// The gateway dispatcher lives in-process; there is no second UI child.
		// The main listener only exists when the front door is enabled (!statsOnly).
		const gatewayRunning = !statsOnly;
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
					// Pages sockets are registered with the Pages host here too:
					// the main listener owns the renderer's same-origin `/api/v1`
					// events upgrade, and only the gateway used to attach them, so
					// every command.receipt was emitted into an empty socket map.
					if (ws.data.kind === "pages") {
						pagesHost().attachSocket(ws.data.sessionId, ws);
						return;
					}
					terminalWebSocketHandler.open?.(ws);
				},
				message(ws, message) {
					if (ws.data.kind === "pages") return;
					terminalWebSocketHandler.message?.(ws, message);
				},
				close(ws) {
					if (ws.data.kind === "pages") {
						pagesHost().detachSocket(ws.data.sessionId, ws);
						return;
					}
					terminalWebSocketHandler.close?.(ws, 1000, "");
				},
			},
			async fetch(req, srv) {
				const remoteAddr = srv?.requestIP(req)?.address;

				// Pages event sockets, then terminal WS upgrades, short-circuit
				// before classifyRequest: they are GETs that the REST handlers
				// cannot answer.
				if (isPagesWsUpgradeRequest(req)) {
					const response = await pagesHost().upgrade(req, srv, remoteAddr);
					return response ?? new Response(null);
				}
				if (gatewayRunning && isTerminalWsUpgradeRequest(req)) {
					const response = await handleTerminalWsUpgrade(req, srv, remoteAddr);
					// Null means the socket was upgraded; the fetch result is moot.
					return response ?? new Response(null);
				}

				const route = classifyRequest(req, gatewayRunning, pagesDir !== null);

				switch (route.type) {
					case "stats": {
						// The Stats Dashboard shares the same exposure as every other
						// surface: a genuine loopback caller passes, everyone else
						// (including a forwarded request behind a local proxy) needs a
						// live credential and hits the same rate-limited gate.
						const local = isGenuinelyLocalRequest(req, remoteAddr);
						const denied = local ? null : await checkRemoteAccess(req, remoteAddr ?? "unknown");
						if (denied) return denied;
						// `/stats`, `/stats/*` and the `/api/stats*` family all proxy to the
						// loopback Stats Dashboard. `--web-only` answers an explicit
						// `stats_disabled` error instead of dialing an unbound port.
						return handleStatsRequest(req, { enabled: statsEnabled, origin: statsInternal });
					}
					case "gateway":
						return webGatewayFetch(req, remoteAddr);
					case "pages":
						return pagesHost().handle(req, remoteAddr);
					case "pages-static": {
						const pathname = new URL(req.url).pathname;
						const pagePath = pagesDir ? resolvePagesSurfacePath(pathname) : null;
						if (pagesDir && pagePath) {
							const rewritten = new URL(req.url);
							rewritten.pathname = pagePath;
							return servePagesWebApp(
								new Request(rewritten.toString(), { method: req.method, headers: req.headers }),
								pagesDir,
							);
						}
						return new Response("Not found", { status: 404 });
					}
					case "unavailable":
						// A deliberate placeholder, not an outage: answer 200 so status
						// checks and the browser treat it as the page it is.
						return new Response(NO_PAGES_PAGE, {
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
}

// ---------------------------------------------------------------------------
// Convenience: one-shot start matching the serve command pattern
// ---------------------------------------------------------------------------

export async function startZetaServer(options: ZetaServerOptions = {}): Promise<ZetaServerInstance> {
	const server = new ZetaServer(options);
	const instance = await server.start();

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
