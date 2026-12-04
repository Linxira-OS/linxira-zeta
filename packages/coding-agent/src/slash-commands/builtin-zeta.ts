import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getProjectTrackingDir } from "@linxiraos/pi-utils";
import type { Settings } from "../config/settings";
import { handleDesignCommand } from "../design/command";
import { parseInitTeamArgs, runInitTeamCommand } from "../team/bootstrap-command";
import { runTeamWorkerCommand } from "../team/engineer-worker";
import { runTeamSessionCommand } from "../team/session-commands";
import { createActiveTeamHubSource } from "../vibe/team-hub-data";
import { cfgLanguage } from "../zeta-settings";
import { cfgSessionTimeInjectEvery, cfgTrackingEnabled } from "../tools/settings";
import { currentLanguage, LANGUAGE_TAGS, languageLabel, M, setLanguage, type ZetaLanguage } from "../i18n";
import indexTemplate from "../prompts/tracking/index-template.md" with { type: "text" };
import { TRACKING_TOGGLE_NOTICE_TYPE } from "../session/todo-tracker";
import { readTrackingActionRows } from "../tools/tracking-actions-log";
import type { TrackingStatus } from "../tools/tracking";
import {
	activeModeId,
	buildDynamicToolNotice,
	buildTimeStatusLine,
	DYNAMIC_TOOL_NOTICE_TYPE,
	formatMessage,
	isDynamicToolEnabled,
	toggleDynamicTool,
} from "../tools/dynamic-tools";
import { commandConsumed, usage } from "./helpers/parse";
import type { ParsedSlashCommand, SlashCommandSpec } from "./types";

/**
 * Zeta-originated slash commands.
 *
 * Kept separate from the upstream builtin-*.ts files so upstream merges
 * cannot silently drop them: this module is re-exported from
 * `builtin-registry.ts` alongside the upstream command groups.
 */

export const BUILTIN_ZETA_SLASH_COMMANDS: ReadonlyArray<SlashCommandSpec> = [
	{
		name: "design",
		description: () => M.cmdDesign,
		icon: "extension",
		acpDescription: () => M.cmdDesignAcp,
		acpInputHint: "[status|enable|disable]",
		subcommands: [
			{ name: "status", description: () => M.cmdDesignStatus },
			{ name: "enable", description: () => M.cmdDesignEnable },
			{ name: "disable", description: () => M.cmdDesignDisable },
		],
		subcommandOptional: true,
		allowArgs: true,
		handle: handleDesignCommand,
	},
	{
		name: "initzetateam",
		hidden: true,
		description: () => M.cmdInitZetaTeam,
		icon: "agents",
		allowArgs: true,
		handle: async (command, runtime) => {
			try {
				const result = await runInitTeamCommand(parseInitTeamArgs(command.args));
				await runtime.output(result.text);
			} catch (error) {
				await runtime.output(error instanceof Error ? error.message : String(error));
				return { consumed: true, failed: true };
			}
			return commandConsumed();
		},
		handleTui: async (command, runtime) => {
			try {
				const result = await runInitTeamCommand(parseInitTeamArgs(command.args));
				runtime.ctx.showStatus(result.text);
			} catch (error) {
				runtime.ctx.showWarning(error instanceof Error ? error.message : String(error));
			}
			runtime.ctx.composer.setText("");
		},
	},
	{
		name: "teamworker",
		hidden: true,
		description: () => M.cmdTeamWorker,
		icon: "agents",
		allowArgs: true,
		inlineHint: "[on|off|status] [normal|vibe]",
		handle: async (command, runtime) => {
			try {
				await runtime.output(await runTeamWorkerCommand(runtime.session, runtime.cwd, command.args));
			} catch (error) {
				await runtime.output(error instanceof Error ? error.message : String(error));
				return { consumed: true, failed: true };
			}
			return commandConsumed();
		},
		handleTui: async (command, runtime) => {
			try {
				runtime.ctx.showStatus(
					await runTeamWorkerCommand(
						runtime.ctx.session,
						runtime.ctx.session.sessionManager.getCwd(),
						command.args,
					),
				);
			} catch (error) {
				runtime.ctx.showWarning(error instanceof Error ? error.message : String(error));
			}
			runtime.ctx.composer.setText("");
		},
	},
	{
		name: "team",
		description: () => M.cmdTeam,
		icon: "agents",
		inlineHint: "[status|on|off|hub|worker|init|persona|plan|profile|memory|identity]",
		subcommands: [
			{ name: "home", description: () => M.cmdTeamHome },
			{ name: "status", description: () => M.cmdTeamStatus },
			{ name: "worker", description: () => M.cmdTeamWorker },
			{ name: "init", description: () => M.cmdInitZetaTeam },
			{ name: "persona", description: () => M.cmdTeamPersona },
			{ name: "plan", description: () => M.cmdTeamPlan },
			{ name: "profile", description: () => M.cmdTeamProfile },
			{ name: "memory", description: () => M.cmdTeamMemory },
			{ name: "identity", description: () => M.cmdTeamIdentity },
			{ name: "hub", description: () => M.cmdTeamHub },
			{ name: "on", description: () => M.cmdTeamOn },
			{ name: "off", description: () => M.cmdTeamOff },
		],
		subcommandOptional: true,
		allowArgs: true,
		handle: async (command, runtime) => {
			const [sub = ""] = command.args.trim().split(/\s+/).filter(Boolean);
			const subName = sub.toLowerCase();
			if (subName === "help") {
				await runtime.output(M.teamHubUsage);
				return commandConsumed();
			}
			if (subName === "worker") {
				const rest = command.args.trim().replace(/^worker\b\s*/i, "");
				try {
					await runtime.output(await runTeamWorkerCommand(runtime.session, runtime.cwd, rest));
				} catch (error) {
					await runtime.output(error instanceof Error ? error.message : String(error));
					return { consumed: true, failed: true };
				}
				return commandConsumed();
			}
			if (subName === "init") {
				const rest = command.args.trim().replace(/^init\b\s*/i, "");
				try {
					const result = await runInitTeamCommand(parseInitTeamArgs(rest));
					await runtime.output(result.text);
				} catch (error) {
					await runtime.output(error instanceof Error ? error.message : String(error));
					return { consumed: true, failed: true };
				}
				return commandConsumed();
			}
			if (subName === "on" || subName === "off") {
				try {
					if (subName === "on") {
						const state = runtime.session.getTeamModeState();
						await runtime.session.enterTeamMode();
						await runtime.output(
							state?.enabled
								? "Team mode is already active."
								: "Team mode enabled: Vibe-backed workers, session-scoped tracking.",
						);
					} else {
						await runtime.session.exitTeamMode();
						await runtime.output("Team mode disabled.");
					}
				} catch (error) {
					await runtime.output(
						`Could not change Team mode: ${error instanceof Error ? error.message : String(error)}`,
					);
					return { consumed: true, failed: true };
				}
				return commandConsumed();
			}
			if (subName !== "hub") {
				if (subName === "home") {
					await runtime.output(M.teamHubUsage);
					return commandConsumed();
				}
				const result = await runTeamSessionCommand(runtime.cwd, command.args || "status");
				await runtime.output(result.text);
				return result.ok ? commandConsumed() : { consumed: true, failed: true };
			}
			try {
				if (!runtime.session.getTeamModeState()?.enabled) {
					await runtime.output("Enter /team before opening /team hub.");
					return commandConsumed();
				}
				const source = createActiveTeamHubSource({
					ownerId: runtime.session.getAgentId() ?? "Main",
					parentSessionId: runtime.sessionManager.getSessionId(),
					parentSessionFile: runtime.sessionManager.getSessionFile() ?? null,
				});
				const snapshot = await source.load();
				await runtime.output(
					[
						`Team · ${snapshot.label}`,
						...snapshot.agents.map(
							agent => `${agent.kind} ${agent.label} · ${agent.status} · ${agent.activity ?? "—"}`,
						),
						...snapshot.rooms.flatMap(room => [
							`#${room.name} · ${room.members.length} members · #${room.lastSeq}`,
							...room.events.map(event => `${event.seq} ${event.senderName}: ${event.body}`),
						]),
					].join("\n"),
				);
			} catch (error) {
				await runtime.output(`Team Hub unavailable: ${error instanceof Error ? error.message : String(error)}`);
				return { consumed: true, failed: true };
			}
			return commandConsumed();
		},
		handleTui: async (command, runtime) => {
			const sub = command.args.trim().split(/\s+/)[0]?.toLowerCase();
			if (sub === "help") {
				runtime.ctx.presentCommandOutput(() => M.teamHubUsage);
				runtime.ctx.composer.setText("");
				return;
			}
			if (sub === "worker") {
				const rest = command.args.trim().replace(/^worker\b\s*/i, "");
				try {
					runtime.ctx.showStatus(
						await runTeamWorkerCommand(runtime.ctx.session, runtime.ctx.session.sessionManager.getCwd(), rest),
					);
				} catch (error) {
					runtime.ctx.showWarning(error instanceof Error ? error.message : String(error));
				}
				runtime.ctx.composer.setText("");
				return;
			}
			if (sub === "init") {
				const rest = command.args.trim().replace(/^init\b\s*/i, "");
				try {
					const result = await runInitTeamCommand(parseInitTeamArgs(rest));
					runtime.ctx.showStatus(result.text);
				} catch (error) {
					runtime.ctx.showWarning(error instanceof Error ? error.message : String(error));
				}
				runtime.ctx.composer.setText("");
				return;
			}
			if (sub === "hub") {
				if (!runtime.ctx.showTeamHub) {
					runtime.ctx.showError("Team Hub is unavailable in this host build.");
					return;
				}
				runtime.ctx.showTeamHub();
				runtime.ctx.composer.setText("");
				return;
			}
			if (sub === "" || sub === "home") {
				if (!runtime.ctx.showTeamWorkspace) {
					runtime.ctx.showError("Team workspace is unavailable in this host build.");
					return;
				}
				runtime.ctx.showTeamWorkspace();
				runtime.ctx.composer.setText("");
				return;
			}
			if (sub === "on" || sub === "off") {
				if (!runtime.ctx.handleTeamModeCommand) {
					runtime.ctx.showError("Team mode is unavailable in this host build.");
					return;
				}
				await runtime.ctx.handleTeamModeCommand(sub === "on");
				runtime.ctx.composer.setText("");
				return;
			}
			const result = await runTeamSessionCommand(runtime.ctx.sessionManager.getCwd(), command.args);
			if (result.ok) runtime.ctx.presentCommandOutput(() => result.text);
			else runtime.ctx.showWarning(result.text);
			runtime.ctx.composer.setText("");
		},
	},
	{
		name: "language",
		description: () => M.cmdLanguage,
		icon: "globe",
		acpDescription: () => M.cmdSetTheCLIDisplayLanguage,
		acpInputHint: `[${LANGUAGE_TAGS.join("|")}]`,
		subcommands: LANGUAGE_TAGS.map(tag => ({ name: tag, description: () => languageLabel(tag) })),
		allowArgs: true,
		handle: async (command, runtime) => {
			const arg = command.args.trim().toLowerCase();
			if (!arg) {
				const rows = [
					M.languageCurrentFmt.replace("%s", currentLanguage()),
					...LANGUAGE_TAGS.map(tag => M.languageListRowFmt.replace("%s", tag).replace("%s", languageLabel(tag))),
				].join("\n");
				await runtime.output(rows);
				return commandConsumed();
			}
			if (!(LANGUAGE_TAGS as readonly string[]).includes(arg)) {
				return usage(M.languageUnknownFmt.replace("%s", arg), runtime);
			}
			const tag = arg as ZetaLanguage;
			runtime.settings.writeValue(cfgLanguage, tag, "global");
			setLanguage(tag);
			// Re-advertise the command list so clients that cache descriptions
			// (ACP's available_commands_update, RPC) pick up the new locale —
			// the same contract /mcp reload and /reload-plugins honour.
			await runtime.refreshCommands?.();
			// The `language` config option changed outside `session/set_config_option`;
			// push it so ACP clients (and the TSP chrome) follow without a restart.
			await runtime.notifyConfigChanged?.();
			await runtime.output(M.languageChangedFmt.replace("%s", tag));
			return commandConsumed();
		},
		handleTui: async (command, runtime) => {
			const arg = command.args.trim().toLowerCase();
			if (!arg) {
				const rows = [
					M.languageCurrentFmt.replace("%s", currentLanguage()),
					...LANGUAGE_TAGS.map(tag => M.languageListRowFmt.replace("%s", tag).replace("%s", languageLabel(tag))),
				].join("\n");
				runtime.ctx.showStatus(rows);
				runtime.ctx.composer.setText("");
				return;
			}
			if (!(LANGUAGE_TAGS as readonly string[]).includes(arg)) {
				runtime.ctx.showStatus(M.languageUnknownFmt.replace("%s", arg));
				runtime.ctx.composer.setText("");
				return;
			}
			const tag = arg as ZetaLanguage;
			runtime.ctx.settings.writeValue(cfgLanguage, tag, "global");
			setLanguage(tag);
			// Descriptions/snapshots for builtins re-resolve on the next
			// autocomplete rebuild; refresh immediately so the open editor
			// reflects the new locale without a restart.
			void runtime.ctx.refreshSlashCommandState();
			runtime.ctx.showStatus(M.languageChangedFmt.replace("%s", tag));
			runtime.ctx.composer.setText("");
		},
	},
	{
		name: "tracking",
		description: () => M.cmdTracking,
		icon: "eye",
		acpDescription: () => M.cmdTrackingAcp,
		acpInputHint: "<status|plan|log|index|start|on|off>",
		subcommands: [
			{ name: "status", description: () => M.cmdTrackingStatus },
			{ name: "on", description: () => M.cmdTrackingOn },
			{ name: "off", description: () => M.cmdTrackingOff },
			{ name: "plan", description: () => M.cmdTrackingPlan },
			{ name: "log", description: () => M.cmdTrackingLog },
			{ name: "index", description: () => M.cmdTrackingIndex },
			{ name: "start", description: () => M.cmdTrackingStart },
		],
		allowArgs: true,
		handle: async (command, runtime) => {
			const { text, notice, changed } = await resolveTrackingCommand(runtime.settings, command, runtime.cwd);
			if (changed === false) return commandConsumed();
			if (notice) {
				await runtime.session.sendCustomMessage(
					{ customType: TRACKING_TOGGLE_NOTICE_TYPE, content: notice, display: false },
					{ deliverAs: "nextTurn" },
				);
			}
			await runtime.output(text);
			return commandConsumed();
		},
		handleTui: async (command, runtime) => {
			const { text, notice, changed } = await resolveTrackingCommand(
				runtime.ctx.settings,
				command,
				runtime.ctx.sessionManager.getCwd(),
			);
			if (changed === false) {
				runtime.ctx.composer.setText("");
				return;
			}
			if (notice) {
				await runtime.ctx.session.sendCustomMessage(
					{ customType: TRACKING_TOGGLE_NOTICE_TYPE, content: notice, display: false },
					{ deliverAs: "nextTurn" },
				);
			}
			runtime.ctx.showStatus(text);
			runtime.ctx.composer.setText("");
		},
	},
	{
		name: "tool",
		description: () => M.cmdTool,
		acpDescription: () => M.cmdTool,
		acpInputHint: "<name> on|off",
		inlineHint: "<name> on|off",
		allowArgs: true,
		handle: async (command, runtime) => {
			const result = toggleDynamicTool(runtime.settings, command.args);
			if ("error" in result) return usage(result.error, runtime);
			// The settings write re-gates the session's built-ins (cfgSessionToolGates
			// reconcile); the notice teaches the model what just appeared or vanished.
			if (result.changed) {
				await runtime.session.sendCustomMessage(
					{
						customType: DYNAMIC_TOOL_NOTICE_TYPE,
						content: buildDynamicToolNotice(result.name, result.enabled, activeModeId(runtime.session)),
						display: false,
					},
					{ deliverAs: "nextTurn" },
				);
			}
			await runtime.output(`${result.name}: ${result.enabled ? "on" : "off"}`);
			return commandConsumed();
		},
	},
	{
		name: "time",
		description: () => M.cmdTime,
		acpDescription: () => M.cmdTime,
		acpInputHint: "[status|on|off|interval <n>]",
		inlineHint: "[status|on|off|interval <n>]",
		subcommands: [
			{ name: "status", description: () => M.cmdTimeStatus },
			{ name: "on", description: () => M.cmdTimeOn },
			{ name: "off", description: () => M.cmdTimeOff },
			{ name: "interval", description: () => M.cmdTimeInterval },
		],
		allowArgs: true,
		handle: async (command, runtime) => {
			const result = applyTimeCommand(runtime.settings, command.args);
			if ("error" in result) return usage(result.error, runtime);
			// on/off reuses the /tool toggle path: the same settings write and the
			// same model-visible notice, gated on an actual state change.
			if (result.changed) {
				await runtime.session.sendCustomMessage(
					{
						customType: DYNAMIC_TOOL_NOTICE_TYPE,
						content: buildDynamicToolNotice("time", result.enabled, activeModeId(runtime.session)),
						display: false,
					},
					{ deliverAs: "nextTurn" },
				);
			}
			await runtime.output(result.status);
			return commandConsumed();
		},
	},
];

/** Operator text plus the optional model notice for one `/tracking` invocation. */
interface TrackingCommandOutcome {
	/** Text either surface renders (status line, report, or disabled hint). */
	text: string;
	/** Model-visible notice; present only when `tracking.enabled` actually flipped. */
	notice?: string;
	/** `false` when `on`/`off` was already in that state: no notice and no output. */
	changed?: boolean;
}

/**
 * Resolve `/tracking <args>` into the text both surfaces render plus, on a real
 * flip of `tracking.enabled`, the model-visible notice to deliver. `on`/`off`
 * are handled before the enabled gate; all command logic lives here so the
 * text-mode and TUI handlers cannot drift.
 */
async function resolveTrackingCommand(
	settings: Settings,
	command: ParsedSlashCommand,
	cwd: string,
): Promise<TrackingCommandOutcome> {
	const arg = command.args.trim().toLowerCase();
	if (arg === "on" || arg === "off") {
		const enabled = arg === "on";
		if (cfgTrackingEnabled.get(settings) === enabled) {
			return { text: M.cmdTrackingUnchanged, changed: false };
		}
		settings.writeValue(cfgTrackingEnabled, enabled, "global");
		const dir = getProjectTrackingDir(cwd);
		return enabled
			? { text: M.cmdTrackingEnabledFmt.replace("%s", dir), notice: M.cmdTrackingNoticeOn }
			: { text: M.cmdTrackingDisabledFmt.replace("%s", dir), notice: M.cmdTrackingNoticeOff };
	}
	if (!cfgTrackingEnabled.get(settings)) {
		return { text: M.cmdTrackingDisabledHint };
	}
	return { text: await buildTrackingReport(command, cwd) };
}

type TimeCommandResult = { error: string } | { status: string; enabled: boolean; changed: boolean };

/**
 * Apply `/time [status|on|off|interval <n>]` to `settings`. Toggling delegates
 * to `toggleDynamicTool` so `/time on|off` and `/tool time on|off` share one
 * implementation; the caller owns the model notice, which needs the session's
 * active mode.
 */
function applyTimeCommand(settings: Settings, args: string): TimeCommandResult {
	const tokens = args.trim().split(/\s+/).filter(Boolean);
	const verb = (tokens[0] ?? "status").toLowerCase();
	const rest = tokens.slice(1);
	if (verb === "status" && rest.length === 0) {
		return { status: buildTimeStatusLine(settings), enabled: isDynamicToolEnabled(settings, "time"), changed: false };
	}
	if ((verb === "on" || verb === "off") && rest.length === 0) {
		const toggled = toggleDynamicTool(settings, `time ${verb}`);
		if ("error" in toggled) return { error: toggled.error };
		return { status: buildTimeStatusLine(settings), enabled: toggled.enabled, changed: toggled.changed };
	}
	if (verb === "interval" && rest.length === 1) {
		const raw = rest[0] as string;
		const value = Number(raw);
		if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1) {
			return { error: formatMessage(M.timeIntervalInvalidFmt, raw) };
		}
		settings.writeValue(cfgSessionTimeInjectEvery, value, "global");
		return { status: buildTimeStatusLine(settings), enabled: isDynamicToolEnabled(settings, "time"), changed: false };
	}
	return { error: M.timeUsage };
}

/**
 * Read the project tracking documents (<project>/.zeta/tracking) and render a
 * human-readable report. `start` prints the guidance that prompts the agent to
 * begin maintaining the tracking documents via the `tracking_update` tool.
 */
async function buildTrackingReport(command: ParsedSlashCommand, cwd: string): Promise<string> {
	const arg = command.args.trim().toLowerCase();
	const dir = getProjectTrackingDir(cwd);
	const statusPath = path.join(dir, "status.json");
	const indexPath = path.join(dir, "INDEX.md");
	const sessionsDir = path.join(dir, "sessions");

	const emptyHint = M.cmdTrackingEmptyHint;

	switch (arg) {
		case "start": {
			let seededNote: string;
			try {
				await fs.access(indexPath);
				seededNote = formatMessage(M.cmdTrackingStartSeededExistsFmt, indexPath);
			} catch {
				await Bun.write(indexPath, `${indexTemplate.replace("{{PROJECT}}", "Project Tracking")}\n`);
				seededNote = formatMessage(M.cmdTrackingStartSeededCreatedFmt, indexPath);
			}
			return formatMessage(M.cmdTrackingStartFmt, dir, seededNote);
		}
		case "status": {
			try {
				const parsed = JSON.parse(await Bun.file(statusPath).text()) as TrackingStatus;
				return formatMessage(
					M.cmdTrackingStatusReportFmt,
					parsed.phase || M.cmdTrackingUnset,
					parsed.progress || M.cmdTrackingUnset,
					parsed.blockers?.length ? parsed.blockers.join("; ") : M.cmdTrackingNone,
					parsed.decisions?.length ? parsed.decisions.join("; ") : M.cmdTrackingNone,
					parsed.lastUpdated || "—",
				);
			} catch {
				return formatMessage(M.cmdTrackingMissingStatusFmt, statusPath, emptyHint);
			}
		}
		case "index": {
			try {
				return await Bun.file(indexPath).text();
			} catch {
				return formatMessage(M.cmdTrackingMissingIndexFmt, indexPath, emptyHint);
			}
		}
		case "log": {
			const lines = await readTrackingActionRows(dir);
			if (lines.length === 0) return formatMessage(M.cmdTrackingEmptyLogFmt, dir, emptyHint);
			const rows = lines.slice(-10).map(line => {
				try {
					const entry = JSON.parse(line) as { timestamp?: string; action?: string; detail?: string };
					return `${entry.timestamp ?? "—"}  ${entry.action ?? ""}${entry.detail ? ` · ${entry.detail}` : ""}`;
				} catch {
					return line;
				}
			});
			return formatMessage(
				M.cmdTrackingRecentActionsFmt,
				String(rows.length),
				String(lines.length),
				rows.join("\n"),
			);
		}
		case "plan": {
			try {
				const entries = await fs.readdir(sessionsDir).catch(() => [] as string[]);
				const plans = entries.filter((name: string) => name.endsWith(".md"));
				if (plans.length === 0) return formatMessage(M.cmdTrackingNoPlansFmt, sessionsDir);
				return formatMessage(
					M.cmdTrackingPlansFmt,
					String(plans.length),
					plans.map((name: string) => `  - ${name}`).join("\n"),
				);
			} catch {
				return formatMessage(M.cmdTrackingNoPlansFmt, sessionsDir);
			}
		}
		default:
			return M.cmdTrackingUsage;
	}
}
