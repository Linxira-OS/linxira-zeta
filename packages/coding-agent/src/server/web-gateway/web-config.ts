/**
 * Web Gateway — `/api/web-config` handlers for the independent web layer
 * config (`~/.zeta/agent/web.yml`). Mirrors the `/api/settings` GET/PUT
 * pattern; secrets are masked on GET and never revealed.
 */

import { logger } from "@linxiraos/pi-utils";
import { triggerRestartChannels } from "../../channels";
import { isKnownWebConfigPath, WebConfig } from "../../config/web-config";
import { publishStateInvalidation } from "../state-invalidation";

function json(data: unknown, status = 200): Response {
	return Response.json(data, { status });
}

/** Tray/app-menu labels localized for the desktop shell (en/zh-CN). */
const DESKTOP_LABELS: Record<string, Record<string, string>> = {
	en: {
		showWindow: "Show Window",
		home: "Home",
		statsDashboard: "Stats Dashboard",
		imChannels: "IM Channels",
		security: "Identity & Devices",
		openSettings: "Open Settings",
		quit: "Quit",
		webUi: "Web pages",
		reload: "Reload",
		notifications: "Notifications",
		help: "Help",
		license: "License",
		thirdPartyNotices: "Third-Party Notices",
		about: "About Zeta",
	},
	"zh-CN": {
		showWindow: "显示主窗口",
		home: "主页",
		statsDashboard: "统计面板",
		imChannels: "IM 渠道",
		security: "身份与设备",
		openSettings: "打开设置",
		quit: "退出",
		webUi: "Web pages",
		reload: "重新加载",
		notifications: "通知",
		help: "帮助",
		license: "许可证",
		thirdPartyNotices: "第三方声明",
		about: "关于 Zeta",
	},
};

/** GET /api/web-config — full merged structure with secrets masked. */
export async function handleWebConfigGet(req: Request): Promise<Response> {
	try {
		// One instance per process: the PUT handler mutates this same snapshot,
		// and `reload` picks up writes made by another process (CLI, adapters).
		const config = await WebConfig.shared();
		await config.reload();
		const masked = config.getMasked();
		// The desktop shell passes its Electron locale (e.g. `zh-CN`) so the tray
		// and app menu can be localized through the same gateway it already
		// reads tray preferences from. Unknown/absent → English fallback.
		const header = req.headers.get("x-zeta-locale") ?? "";
		const desktopLocale = Object.hasOwn(DESKTOP_LABELS, header) ? header : "en";
		return json({
			...masked,
			desktopLocale,
			desktopLabels: DESKTOP_LABELS[desktopLocale],
		});
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, 500);
	}
}

/**
 * PUT /api/web-config — body `{ path, value }` with a dot path such as
 * `channels.wechat.enabled`. Unknown paths or mistyped values are 400.
 */
export async function handleWebConfigPut(req: Request): Promise<Response> {
	try {
		const body = (await req.json()) as { path?: unknown; value?: unknown };
		if (!isKnownWebConfigPath(body.path)) {
			return json({ error: `Unknown web config path: ${String(body.path)}` }, 400);
		}
		// `set` is a read-modify-write under the config lock, so a concurrent
		// adapter write (peer tokens, credentials) is not erased and a stale
		// snapshot cannot resurrect a rotated token.
		const config = await WebConfig.shared();
		try {
			await config.set(body.path, body.value);
		} catch (error) {
			return json({ error: error instanceof Error ? error.message : String(error) }, 400);
		}
		// A channel toggle/credential change must take effect on the running
		// serve process immediately (QR login included), not after a restart.
		// The zeta-server registers this hook in #maybeStartChannels; if no
		// ZetaServer is running the hook is null and the change is a no-op.
		if (typeof body.path === "string" && body.path.startsWith("channels.")) {
			void triggerRestartChannels()?.catch(error => {
				logger.warn("Channel restart after config change failed", {
					error: error instanceof Error ? error.message : String(error),
				});
			});
		}
		publishStateInvalidation({
			domain: "web-config",
			...(typeof body.path === "string" ? { detail: body.path } : {}),
		});
		return json({ ok: true });
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, 500);
	}
}
