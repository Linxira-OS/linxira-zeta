/**
 * `/channels` — operator entry for the IM runtime from inside the TUI.
 *
 * The command reads and writes the frozen ADR-IM-0007 shape only:
 * `channels.instances` and `remote.imBindings`. Legacy `channels.<platform>` is
 * not synthesized or toggled here — migration is a one-time backend step. If
 * `web.yml` has not been migrated, the page says so and shows no rows.
 *
 * The default command opens the same nested runtime settings as /settings.
 * Explicit status commands remain redacted. Secrets are accepted only inside
 * the transient settings editor, never printed into the transcript.
 */

import {
	formatChannelsAdmin,
	parseAdminBindings,
	type AdminTarget,
	type ChannelsAdminSnapshot,
} from "../channels/admin-view";
import { collectChannelStatus, setChannelEnabled } from "../channels/channel-status";
import { formatCredentialIdentity } from "../channels/credential-login";
import { runSlackOAuthLogin } from "../channels/slack-oauth";
import { WebConfig } from "../config/web-config";
import { M } from "../i18n";
import { requestSettingsPage } from "../ui/overlays/settings/page-request";
import { commandConsumed } from "./helpers/parse";
import type { ParsedSlashCommand, SlashCommandSpec } from "./types";

const SUBCOMMANDS = [
	{ name: "status", description: () => M.cmdChannelsStatus },
	{ name: "instances", description: () => M.cmdChannelsInstances },
	{ name: "login", description: "Slack OAuth browser login for an instance: login <instance-id>" },
	{ name: "enable-instance", description: () => M.cmdChannelsEnableInstance },
	{ name: "disable-instance", description: () => M.cmdChannelsDisableInstance },
] as const;

const USAGE = [
	"Usage: /channels [status|instances|login|enable-instance|disable-instance] [id]",
	"",
	"  /channels status                 instances, targets and bindings (redacted)",
	"  /channels login <instance-id>    Slack browser OAuth (uses options.slackOAuth in web.yml)",
	"  /channels enable-instance <id>   per-instance switch (channels.instances)",
	"  /channels disable-instance <id>",
	"",
	"Open /channels for nested settings. Credentials are entered only in its temporary editor; status output stays redacted.",
].join("\n");

/** Build the redacted admin page from web.yml + the live runtime (v2 only). */
async function collectAdminSnapshot(webConfig: WebConfig): Promise<ChannelsAdminSnapshot> {
	const data = webConfig.getData();
	const rich = await collectChannelStatus(webConfig);
	const instances = rich.instances.map(instance => ({
		id: instance.id,
		platform: instance.platform,
		label: instance.label,
		enabled: instance.enabled,
		configured: instance.configured,
		running: instance.running,
		...(instance.agentProfileLabel !== "" ? { agentProfile: instance.agentProfileLabel } : {}),
		...(instance.targetDisplay !== "" ? { targetDisplay: instance.targetDisplay } : {}),
		targetAvailable: instance.targetAvailable,
		...(instance.targetReason !== undefined ? { targetReason: instance.targetReason } : {}),
	}));
	const parsedBindings = parseAdminBindings(data);
	const bindings = parsedBindings ?? [];
	const seen = new Set<string>();
	const targets: AdminTarget[] = [];
	for (const binding of bindings) {
		if (binding.targetDisplay === undefined || seen.has(binding.targetDisplay)) continue;
		seen.add(binding.targetDisplay);
		targets.push({
			display: binding.targetDisplay,
			kind: "binding",
			available: binding.targetAvailable !== false && binding.needsReview !== true,
			...(binding.targetReason !== undefined ? { reason: binding.targetReason } : {}),
		});
	}
	const runtime = rich.runtime;
	const host = runtime.hosting
		? `hosted by pid ${runtime.pid} (${runtime.host}, started ${runtime.startedAt})`
		: runtime.stale
			? `stale lock from pid ${runtime.pid}; no live host`
			: "no live host";
	return { configPath: rich.configPath, host, instances, bindings, targets };
}

/** The TUI context has no language accessor; the page follows the env. */
function adminLanguageIsChinese(): boolean {
	return (process.env.ZETA_LANG ?? process.env.LANG ?? "").toLowerCase().startsWith("zh");
}

async function showAdmin(ctx: { presentCommandOutput: (factory: () => string) => void }): Promise<void> {
	const webConfig = await WebConfig.load();
	const snapshot = await collectAdminSnapshot(webConfig);
	ctx.presentCommandOutput(() => formatChannelsAdmin(snapshot, adminLanguageIsChinese()));
}

async function setInstanceEnabledById(
	ctx: { showStatus: (message: string) => void },
	webConfig: WebConfig,
	id: string,
	enabled: boolean,
): Promise<void> {
	const known = webConfig.getChannelInstances?.().some(instance => instance.id === id) ?? true;
	if (!known) {
		ctx.showStatus(`Unknown instance: ${id}`);
		return;
	}
	try {
		await setChannelEnabled(webConfig, id, enabled);
	} catch (error) {
		ctx.showStatus(`Could not update ${id}: ${error instanceof Error ? error.message : String(error)}`);
		return;
	}
	// `zetacode serve` is the only IM runtime owner; this session never starts
	// channel adapters. Point the operator at the live host's IM page or a
	// serve restart instead of claiming a nonexistent CLI host.
	ctx.showStatus(
		`${id} ${enabled ? "enabled" : "disabled"} in ${webConfig.path}. Apply it in \`zetacode serve\` (IM runtime page or restart serve).`,
	);
}

interface ChannelsLoginContext {
	showStatus(message: string): void;
	showError(message: string): void;
	presentCommandOutput(factory: () => string): void;
}

export interface ChannelsLoginDeps {
	runSlackOAuthLogin?: typeof runSlackOAuthLogin;
	webConfig?: WebConfig;
}

/** `/channels login <instance-id>` — Slack browser OAuth without printing secrets. */
export async function runChannelsLoginAction(
	ctx: ChannelsLoginContext,
	args: readonly string[],
	deps: ChannelsLoginDeps = {},
): Promise<void> {
	const instanceId = args.find(arg => !arg.startsWith("-"));
	if (!instanceId) {
		ctx.showError("Usage: /channels login <instance-id> [--oauth]");
		return;
	}
	const webConfig = deps.webConfig ?? (await WebConfig.load());
	const instance = webConfig.getChannelInstance(instanceId);
	if (!instance) {
		ctx.showError(`Unknown instance: ${instanceId}`);
		return;
	}
	if (instance.platform !== "slack") {
		ctx.showError(
			`/channels login supports Slack browser OAuth; use \`zetacode channels login ${instanceId}\` for ${instance.platform}.`,
		);
		return;
	}
	const stored = instance.options?.slackOAuth ?? {};
	if (!stored.clientId || (!stored.clientSecret && stored.pkce !== true)) {
		ctx.showError(
			`Slack OAuth for ${instanceId} needs options.slackOAuth.clientId and clientSecret (or pkce: true) in web.yml, or run \`zetacode channels login ${instanceId} --oauth --client-id … --client-secret …\`.`,
		);
		return;
	}
	ctx.showStatus(`Opening Slack authorization for ${instanceId}…`);
	try {
		const result = await (deps.runSlackOAuthLogin ?? runSlackOAuthLogin)({
			webConfig,
			instanceId,
			openBrowser: true,
			timeoutMs: 180_000,
			onAuth: info => {
				ctx.presentCommandOutput(() => `Slack authorization URL (opened in your browser):\n${info.url}`);
				ctx.showStatus(`Waiting for Slack authorization for ${instanceId} in your browser…`);
			},
			onProgress: message => ctx.showStatus(message),
		});
		if (result.state === "connected") {
			const who = formatCredentialIdentity(result.identity);
			const next = result.appTokenRequired && result.nextStep ? ` ${result.nextStep}` : "";
			ctx.showStatus(
				`Slack instance ${instanceId} connected${who ? ` as ${who}` : ""}. Credentials saved to ${webConfig.path}.${next}`,
			);
		} else {
			ctx.showError(
				`Slack login ${result.state === "timeout" ? "timed out" : "failed"}: ${result.error ?? "unknown error"}`,
			);
		}
	} catch (error) {
		ctx.showError(`Slack login failed: ${error instanceof Error ? error.message : String(error)}`);
	}
}

export const BUILTIN_CHANNELS_SLASH_COMMAND: SlashCommandSpec = {
	name: "channels",
	aliases: ["im"],
	icon: "broadcast",
	description: () => M.cmdChannels,
	allowArgs: true,
	hidden: false,
	subcommands: SUBCOMMANDS.map(subcommand => ({ ...subcommand })),
	handleTui: async (command: ParsedSlashCommand, runtime) => {
		const ctx = runtime.ctx;
		if (!command.args.trim()) {
			requestSettingsPage("im");
			ctx.showSettingsSelector();
			return commandConsumed();
		}
		const [action = "status", ...rest] = command.args.trim().split(/\s+/).filter(Boolean);
		switch (action.toLowerCase()) {
			case "status":
			case "instances":
			case "targets":
			case "bindings":
				await showAdmin(ctx);
				return commandConsumed();
			case "enable-instance":
			case "disable-instance": {
				const id = rest[0]?.trim();
				if (!id) {
					ctx.showError(`Usage: /channels ${action} <instance-id>`);
					return commandConsumed();
				}
				const webConfig = await WebConfig.load();
				await setInstanceEnabledById(ctx, webConfig, id, action.toLowerCase() === "enable-instance");
				return commandConsumed();
			}

			case "login":
				await runChannelsLoginAction(ctx, rest);
				return commandConsumed();

			case "help":
				ctx.presentCommandOutput(() => USAGE);
				return commandConsumed();
			default:
				ctx.showError(USAGE);
				return commandConsumed();
		}
	},
};
