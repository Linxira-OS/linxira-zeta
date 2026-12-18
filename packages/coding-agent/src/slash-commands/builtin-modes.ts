import { clearSubmittedText, runWithDetachedDraft } from "./helpers/draft";
import { M } from "../i18n";
import * as path from "node:path";
import { AgentBusyError } from "@linxiraos/pi-agent-core";
import { errorMessage, prompt } from "@linxiraos/pi-utils";
import {
	formatModelString,
	getModelMatchPreferences,
	type ResolveCliModelResult,
	resolveCliModel,
} from "../config/model-resolver";
import type { Settings } from "../config/settings";
import {
	applyModelPreset,
	deleteModelPreset,
	formatModelPresetSwitch,
	getModelPresetNames,
	isCleanModelPresetSwitch,
	isValidModelPresetName,
	type ModelPresetSession,
	modelPresetSavedMessage,
	saveModelPreset,
} from "../config/model-presets";
import { describeLoopCondition } from "../modes/loop-condition";
import { describeLoopLimitRuntime } from "../modes/loop-limit";
import type { InteractiveModeContext } from "../modes/types";
import ratchetKickoffPrompt from "../prompts/ratchet-kickoff.md" with { type: "text" };
import type { AgentSession } from "../session/agent-session";
import { modelMentionSelector } from "../session/model-mention-syntax";
import { CLI_THINKING_LEVELS, getConfiguredThinkingLevelMetadata } from "../thinking/levels";
import { noThinkingMessage, resolveThinkingArgument } from "./helpers/effort";
import { commandConsumed, usage } from "./helpers/parse";
import { handleSecurityCommand } from "./helpers/security";
import type { SlashCommandSpec } from "./types";
import { cfgComputerEnabled, cfgRatchetEnabled } from "../tools/settings";
import { cfgStrategyPromptInjection } from "../modes/settings";
import { parseStrategyProfiles, STRATEGY_PROFILES } from "../session/strategy-mode";
import { cfgPrewalkFrom, cfgPrewalkInto, cfgSkillful } from "../session/settings";
import { formatSlowModeResetClock } from "../session/anthropic-slow-mode";
import { cfgExtendedContext } from "../session/context-settings";
import { cfgGoalEnabled } from "../goals/settings";
import { cfgPlanEnabled } from "../plan-mode/settings";
import { formatKeyHint } from "../ui/keys/hints";

export function refreshStatusLine(ctx: InteractiveModeContext): void {
	ctx.statusLine.refresh();
}

/**
 * Resolve a `/model` / `/switch` / `/prewalk` selector the way `zetacode bench` and
 * `--model` do: exact `provider/id`, fuzzy ids (`opus`), role aliases (`@smol`,
 * `smol`), and `:level` thinking suffixes. A leading `^` (the composer's model
 * mention completion) is accepted. Unqualified selectors prefer the session's
 * `--models` scope, else the authenticated set, before the full catalog.
 */
async function resolveSessionModelSelector(
	selector: string,
	session: AgentSession,
	settings: Settings,
): Promise<ResolveCliModelResult> {
	// A selector may name a provider/model added to models.yml after this
	// session loaded it. Reload the static layer once before resolving, so
	// `/model`, `/switch`, and `/prewalk` see the same catalog the backend's
	// `set_model` path does. The mtime check is a no-op when unchanged.
	await session.modelRegistry.reloadModelsConfigIfChanged?.();
	const scoped = session.scopedModels.map(entry => entry.model);
	return resolveCliModel({
		cliModel: modelMentionSelector(selector),
		modelRegistry: session.modelRegistry,
		availableModels: scoped.length > 0 ? scoped : undefined,
		settings,
		preferences: getModelMatchPreferences(settings),
	});
}

function modeToggleTarget(arg: string, enabled: boolean): boolean | undefined {
	switch (arg) {
		case "":
			return !enabled;
		case "on":
			return true;
		case "off":
			return false;
	}
}

/** Fast and Ultrafast toggle their own tier; the legacy `/fast ultra` always enables Ultrafast. */
function speedToggle(name: "fast" | "ultrafast"): SlashCommandSpec {
	const hint = M.cmdSpeedUsageFmt.replace("%s", name);
	function toggle(args: string, session: AgentSession): string | undefined {
		const arg = args.toLowerCase();
		const legacyUltra = name === "fast" && arg === "ultra";
		const ultra = name === "ultrafast" || legacyUltra;
		const label = ultra ? "Ultrafast" : "Fast";
		const ultrafastEnabled = session.isUltrafastModeEnabled();
		const enabled = ultra ? ultrafastEnabled : !ultrafastEnabled && session.isFastModeEnabled();
		const enable = modeToggleTarget(legacyUltra ? "on" : arg, enabled);
		if (enable === undefined) return undefined;
		const applied = ultra
			? (!enable && !ultrafastEnabled) || session.setUltrafastMode(enable)
			: session.setFastMode(enable);
		if (!applied) return M.cmdSpeedUnavailableFmt.replace("%s", label);
		if (ultra && enable && !session.isUltrafastModeEnabled()) {
			return M.cmdUltrafastFallbackFast;
		}
		return (enable ? M.cmdSpeedEnabledFmt : M.cmdSpeedDisabledFmt).replace("%s", label);
	}
	return {
		name,
		icon: name === "ultrafast" ? "rocket" : "fast",
		description: () => (name === "ultrafast" ? M.cmdUltrafast : M.cmdFast),
		allowArgs: true,
		handle: async (command, runtime) => {
			const message = toggle(command.args, runtime.session);
			if (message === undefined) return usage(hint, runtime);
			await runtime.output(message);
			return commandConsumed();
		},
		handleTui: (command, runtime) => {
			const message = toggle(command.args, runtime.ctx.session);
			if (message !== undefined) refreshStatusLine(runtime.ctx);
			runtime.ctx.showStatus(message ?? hint);
			clearSubmittedText(runtime);
		},
	};
}

/**
 * `/slow [on|off|status]` for the active model: the `flex` service tier on
 * OpenAI/Google, subscription low priority (`providers.anthropic.slowMode`
 * `auto`/`off`) on Anthropic. Bare invocation toggles. Returns the user-facing
 * reply, or `undefined` for an unknown argument.
 */
function runSlowCommand(arg: string, session: AgentSession): string | undefined {
	if (arg !== "" && arg !== "toggle" && arg !== "on" && arg !== "off" && arg !== "status") return undefined;
	const anthropic = session.model?.provider === "anthropic";
	if (arg === "status") {
		const label = anthropic ? session.getAnthropicSlowModeLabel() : undefined;
		if (!session.isSlowModeEnabled()) {
			return label ? M.bmSlowOffLabelFmt.replace("%s", label) : M.bmSlowOff;
		}
		if (!anthropic) return M.bmSlowOnFlex;
		return label ? M.bmSlowOnLabelFmt.replace("%s", label) : M.bmSlowOnLowPriority;
	}
	const enabled = arg === "on" || (arg !== "off" && !session.isSlowModeEnabled());
	if (!session.setSlowMode(enabled)) return M.bmSlowUnsupported;
	if (!session.isSlowModeEnabled()) {
		return anthropic ? M.bmSlowOffAllowance : M.bmSlowOff;
	}
	if (!anthropic) return M.bmSlowOnFlexFmt;
	const resetsAtSec = session.getAnthropicSlowModeLane()?.activeResetsAtSec();
	return resetsAtSec !== undefined
		? M.bmSlowOnLowPriorityUntilFmt.replace("%s", formatSlowModeResetClock(resetsAtSec))
		: M.bmSlowOnLowPriorityFmt;
}

/** `/extended-context status` label for the premium long-context window setting. */
function formatExtendedContextStatus(settings: Settings): string {
	return cfgExtendedContext.get(settings) ? M.stateOn : M.stateOff;
}

/** Applies an `/extended-context` argument and returns its operator feedback. */
function applyExtendedContextCommand(settings: Settings, args: string): string | undefined {
	const arg = args.trim().toLowerCase();
	const current = cfgExtendedContext.get(settings);
	if (!arg || arg === "toggle") {
		const enabled = !current;
		cfgExtendedContext.set(settings, enabled);
		return enabled ? M.bmExtendedContextEnabled : M.bmExtendedContextDisabled;
	}
	if (arg === "on") {
		cfgExtendedContext.set(settings, true);
		return M.bmExtendedContextEnabled;
	}
	if (arg === "off") {
		cfgExtendedContext.set(settings, false);
		return M.bmExtendedContextDisabled;
	}
	if (arg === "status") return M.bmExtendedContextStatusFmt.replace("%s", formatExtendedContextStatus(settings));
	return undefined;
}

/**
 * Apply a session-scoped computer-use toggle; the session's setting listener
 * reconciles the prompt without a mid-session cache-busting rebuild.
 * The override is never persisted to settings.json.
 */
function applyComputerUseCommand(args: string, session: AgentSession): string | undefined {
	const previous = cfgComputerEnabled.get(session.settings);
	const enable = modeToggleTarget(args.toLowerCase(), previous);
	if (enable === undefined) return undefined;
	cfgComputerEnabled.override(session.settings, enable);
	if (enable && !session.getEvalPreludes().some(definition => definition.name === "computer")) {
		cfgComputerEnabled.override(session.settings, previous);
		return "Computer use is unavailable in this session.";
	}
	return `Computer use ${enable ? "enabled" : "disabled"} for this session.`;
}

/** Tools the ratchet loop needs: the eval kernel hosts `ratchet()`, `task` runs its analyzer. */
const RATCHET_REQUIRED_TOOLS = ["eval", "task"] as const;

/**
 * Arm `/ratchet`: enable the ratchet prelude for this session (override, never persisted) and
 * render the kickoff prompt carrying the user's request as data.
 */
function prepareRatchet(session: AgentSession, request: string): { kickoff: string } | { error: string } {
	const tools = session.getEnabledToolNames();
	const missing = RATCHET_REQUIRED_TOOLS.filter(tool => !tools.includes(tool));
	if (missing.length > 0) return { error: `/ratchet needs the ${missing.join(" and ")} tool active.` };
	const previous = cfgRatchetEnabled.get(session.settings);
	if (!previous) cfgRatchetEnabled.override(session.settings, true);
	if (!session.getEvalPreludes().some(definition => definition.name === "ratchet")) {
		if (!previous) cfgRatchetEnabled.override(session.settings, previous);
		return { error: "The ratchet eval prelude is unavailable in this session." };
	}
	const kickoff = prompt.render(ratchetKickoffPrompt, { request: request.trim() || undefined, tools }).trim();
	return { kickoff };
}

const AUTOCOMPLETE_DETAIL_LIMIT = 48;

function shortDetail(value: string, limit = AUTOCOMPLETE_DETAIL_LIMIT): string {
	const singleLine = value.replace(/\s+/g, " ").trim();
	return singleLine.length <= limit ? singleLine : `${singleLine.slice(0, limit - 1)}…`;
}

function localizedThinkingDescription(level: (typeof CLI_THINKING_LEVELS)[number]): string {
	switch (String(level)) {
		case "off":
			return M.cmdEffortOff;
		case "minimal":
			return M.cmdEffortMinimal;
		case "low":
			return M.cmdEffortLow;
		case "medium":
			return M.cmdEffortMedium;
		case "high":
			return M.cmdEffortHigh;
		case "xhigh":
			return M.cmdEffortXHigh;
		case "max":
			return M.cmdEffortMax;
		case "auto":
			return M.cmdEffortAuto;
		case "inherit":
			return M.cmdEffortInherit;
		default:
			return getConfiguredThinkingLevelMetadata(level).description;
	}
}

export function formatTokenCount(value: number): string {
	return value.toLocaleString();
}

export const BUILTIN_MODE_SLASH_COMMANDS: ReadonlyArray<SlashCommandSpec> = [
	{
		name: "security",
		icon: "shield",
		description: "Plan, run, inspect, import, and compare Zeta-native security scans",
		allowArgs: true,
		acpInputHint: "<plan|scan|status|cancel|scans|show|import|export|validate|compare|disposition>",
		subcommands: [
			{ name: "plan", description: "Create an immutable security scan plan" },
			{ name: "scan", description: "Start a planned or newly planned native scan" },
			{ name: "status", description: "Show native scan operation status" },
			{ name: "cancel", description: "Cancel a running native scan" },
			{ name: "scans", description: "List stored project security scans" },
			{ name: "show", description: "Render a scan or security:// resource" },
			{ name: "import", description: "Import SARIF or a Codex Security bundle" },
			{ name: "export", description: "Export a canonical bundle, SARIF, or report" },
			{ name: "validate", description: "Validate one finding with Zeta-native tools" },
			{ name: "compare", description: "Compare finding lineage across two scans" },
			{ name: "disposition", description: "Set a finding disposition with rationale" },
		],
		handle: handleSecurityCommand,
	},
	{
		name: "settings",
		icon: "settings",
		description: "Open settings menu",
		handleTui: (_command, runtime) => {
			runtime.ctx.showSettingsSelector();
			clearSubmittedText(runtime);
		},
	},
	{
		name: "setup",
		aliases: ["providers"],
		icon: "gear",
		description: "Open provider setup",
		allowArgs: true,
		subcommands: [{ name: "providers", description: "Configure sign-in and web search providers" }],
		handleTui: async (command, runtime) => {
			const args = command.args.trim().toLowerCase();
			const opensProviders = args === "" || args === "providers";
			if (opensProviders) {
				await runtime.ctx.showProviderSetup();
			} else {
				runtime.ctx.showWarning(`Usage: /${command.name} [providers]`);
			}
			clearSubmittedText(runtime);
		},
	},
	{
		name: "strategy",
		icon: "compass",
		description: () => M.cmdStrategy,
		inlineHint: "[" + STRATEGY_PROFILES.join("|") + "|off|status|prompt on|off]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const state = runtime.ctx.session.getStrategyModeState();
			const injection = cfgStrategyPromptInjection.get(runtime.ctx.settings);
			if (!state.enabled) return M.acStrategyOff;
			const template = injection ? M.acStrategyOnFmt : M.acStrategyOnPromptOffFmt;
			return template.replace("%s", state.profiles.join(", "));
		},
		handleTui: async (command, runtime) => {
			const args = command.args.trim().toLowerCase();
			if (args === "status") {
				const state = runtime.ctx.session.getStrategyModeState();
				runtime.ctx.showStatus(
					state.enabled ? M.acStrategyOnFmt.replace("%s", state.profiles.join(", ")) : M.acStrategyOff,
					{
						toast: false,
						key: "strategy-status",
					},
				);
				clearSubmittedText(runtime);
				return;
			}
			if (args === "prompt on" || args === "prompt off") {
				cfgStrategyPromptInjection.set(runtime.ctx.settings, args === "prompt on");
				if (args === "prompt off") runtime.ctx.session.clearStrategyModeContext();
				runtime.ctx.showStatus(
					M.cmdStrategyPromptInjectionFmt.replace("%s", args === "prompt on" ? M.stateOn : M.stateOff),
				);
				clearSubmittedText(runtime);
				return;
			}
			const parsed = parseStrategyProfiles(args);
			if ("error" in parsed) {
				runtime.ctx.showWarning(parsed.error);
				clearSubmittedText(runtime);
				return;
			}
			runtime.ctx.session.setStrategyMode(parsed.profiles);
			runtime.ctx.showStatus(
				parsed.profiles.length > 0
					? M.acStrategyOnFmt.replace("%s", parsed.profiles.join(", "))
					: M.acStrategyOff,
			);
			clearSubmittedText(runtime);
		},
	},
	{
		name: "plan",
		icon: "plan",
		description: "Toggle plan mode (agent plans before executing)",
		inlineHint: "[prompt]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			if (!cfgPlanEnabled.get(runtime.ctx.settings)) return M.acPlanDisabledInSettings;
			if (runtime.ctx.planModeEnabled) {
				const planFile = runtime.ctx.planModePlanFilePath;
				return M.acPlanOnFmt.replace("%s", planFile ? ` (${path.basename(planFile)})` : "");
			}
			if (runtime.ctx.goalModeEnabled) return M.acPlanBlockedByGoalMode;
			return M.acPlanOff;
		},
		handleTui: async (command, runtime) => {
			await runWithDetachedDraft(command, runtime, () =>
				runtime.ctx.handlePlanModeCommand(command.args || undefined, runtime.input),
			);
		},
	},
	{
		name: "plan-review",
		icon: "plan",
		description: "Re-open the plan review for the latest plan (plan mode only)",
		getTuiAutocompleteDescription: runtime =>
			runtime.ctx.planModeEnabled ? M.acPlanReviewAvailable : M.acPlanReviewInactive,
		handleTui: async (_command, runtime) => {
			await runtime.ctx.openPlanReview();
			clearSubmittedText(runtime);
		},
	},
	{
		name: "vibe",
		icon: "wave",
		description: "Toggle vibe mode (direct persistent fast/good worker sessions; read-only toolset)",
		inlineHint: "[prompt]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			if (runtime.ctx.vibeModeEnabled) return M.acVibeOn;
			if (runtime.ctx.planModeEnabled) return M.acVibeBlockedByPlanMode;
			if (runtime.ctx.goalModeEnabled) return M.acVibeBlockedByGoalMode;
			return M.acVibeOff;
		},
		handleTui: async (command, runtime) => {
			await runWithDetachedDraft(command, runtime, () =>
				runtime.ctx.handleVibeModeCommand(command.args || undefined, runtime.input),
			);
		},
	},
	{
		name: "goal",
		icon: "goal",
		description: "Toggle goal mode (persistent autonomous objective for this session)",
		subcommands: [
			{ name: "set", description: "Set or replace the goal", usage: "<objective>" },
			{ name: "show", description: "Show current goal details" },
			{ name: "pause", description: "Pause the current goal" },
			{ name: "resume", description: "Resume a paused goal" },
			{ name: "drop", description: "Drop the current goal" },
			{ name: "budget", description: "Adjust the token budget", usage: "<N|off>" },
		],
		inlineHint: "[objective]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			if (!cfgGoalEnabled.get(runtime.ctx.settings)) return M.acGoalDisabledInSettings;
			if (runtime.ctx.planModeEnabled) return M.acGoalBlockedByPlanMode;
			const state = runtime.ctx.session.getGoalModeState();
			return state
				? M.acGoalOnFmt
						.replace("%s", state.goal.status)
						.replace("%s", shortDetail(state.goal.objective))
				: M.acGoalOff;
		},
		handleTui: async (command, runtime) => {
			await runWithDetachedDraft(command, runtime, () =>
				runtime.ctx.handleGoalModeCommand(command.args || undefined, runtime.input),
			);
		},
	},
	{
		name: "guided-goal",
		icon: "compass",
		description: "Have the agent interview you in chat, then set up goal mode",
		inlineHint: "[rough objective]",
		allowArgs: true,
		handleTui: async (command, runtime) => {
			await runWithDetachedDraft(command, runtime, () =>
				runtime.ctx.handleGuidedGoalCommand(command.args || undefined, runtime.input),
			);
		},
	},
	{
		name: "loop",
		icon: "loop",
		get description() {
			return M.cmdLoop.replace("Esc", formatKeyHint("escape"));
		},
		inlineHint: "[count|duration] [--while|--until '<cmd>'] [prompt]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			if (!runtime.ctx.loopModeEnabled) return M.acLoopOff;
			if (runtime.ctx.loopModePaused) return M.acLoopPaused;
			const bounds = [
				runtime.ctx.loopLimit ? describeLoopLimitRuntime(runtime.ctx.loopLimit) : undefined,
				runtime.ctx.loopCondition ? describeLoopCondition(runtime.ctx.loopCondition) : undefined,
			].filter((part): part is string => part !== undefined);
			if (bounds.length > 0) return M.acLoopOnLimitFmt.replace("%s", bounds.join(", "));
			if (runtime.ctx.loopPrompt) return M.acLoopOnRepeating;
			return M.acLoopOnWaiting;
		},
		handleTui: async (command, runtime) => {
			const prompt = await runtime.ctx.handleLoopCommand(command.args);
			clearSubmittedText(runtime);
			// Surface any inline prompt so the dispatcher returns it and the normal
			// submit flow runs the first loop iteration (recording it as the loop prompt).
			if (prompt) return { prompt };
		},
	},
	{
		name: "queue",
		icon: "inbox",
		description: "Queue a message for after the agent yields",
		inlineHint: "<message>",
		allowArgs: true,
		handleTui: async (command, runtime) => {
			await runtime.ctx.handleQueueCommand(
				command.args,
				runtime.draftDetached ? { ...runtime.input, text: command.text } : undefined,
			);
		},
	},
	{
		name: "model",
		aliases: ["models"],
		icon: "model",
		description: "Switch model for this session",
		acpDescription: "Show current model selection",
		getTuiAutocompleteDescription: runtime => {
			const model = runtime.ctx.viewSession.model;
			return model ? M.acModelFmt.replace("%s", model.provider).replace("%s", model.id) : M.acModelNone;
		},
		handle: async (command, runtime) => {
			if (command.args) {
				const selector = command.args.trim();
				const resolved = await resolveSessionModelSelector(selector, runtime.session, runtime.settings);
				const match = resolved.model;
				if (!match) {
					return usage(
						`Unknown model: ${selector}. Use ACP \`session/setModel\` for picker-driven selection or list available models with /model.`,
						runtime,
					);
				}
				try {
					await runtime.session.setModel(match);
					if (resolved.thinkingLevel !== undefined) runtime.session.setThinkingLevel(resolved.thinkingLevel);
					await runtime.output(`Model set to ${match.provider}/${match.id}.`);
					await runtime.notifyTitleChanged?.();
					await runtime.notifyConfigChanged?.();
					return commandConsumed();
				} catch (err) {
					return usage(`Failed to set model: ${errorMessage(err)}`, runtime);
				}
			}

			const model = runtime.session.model;
			await runtime.output(
				model ? `Current model: ${model.provider}/${model.id}` : "No model is currently selected.",
			);
			return commandConsumed();
		},
		handleTui: (_command, runtime) => {
			runtime.ctx.showModelSelector();
			clearSubmittedText(runtime);
		},
	},
	{
		name: "switch",
		icon: "swap",
		get description() {
			return M.cmdSwitchModelWithSelectors.replace("alt+p", formatKeyHint("alt+p"));
		},
		acpDescription: "Switch model for this session only",
		acpInputHint: "[model]",
		inlineHint: "[model]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const model = runtime.ctx.viewSession.model;
			return model ? M.acModelFmt.replace("%s", model.provider).replace("%s", model.id) : M.acModelNone;
		},
		handle: async (command, runtime) => {
			const selector = command.args.trim();
			if (!selector) {
				const model = runtime.session.model;
				await runtime.output(
					model ? `Current model: ${model.provider}/${model.id}` : "No model is currently selected.",
				);
				return commandConsumed();
			}
			const resolved = await resolveSessionModelSelector(selector, runtime.session, runtime.settings);
			if (!resolved.model) return usage(`Unknown model: ${selector}`, runtime);
			try {
				await runtime.session.setModelTemporary(resolved.model, resolved.thinkingLevel);
				await runtime.output(`Session-only model: ${formatModelString(resolved.model)}.`);
				await runtime.notifyTitleChanged?.();
				await runtime.notifyConfigChanged?.();
				return commandConsumed();
			} catch (err) {
				return usage(`Failed to switch model: ${errorMessage(err)}`, runtime);
			}
		},
		handleTui: async (command, runtime) => {
			clearSubmittedText(runtime);
			const selector = command.args.trim();
			if (!selector) {
				runtime.ctx.showModelSelector({ temporaryOnly: true });
				return;
			}
			const resolved = await resolveSessionModelSelector(selector, runtime.ctx.session, runtime.ctx.settings);
			if (!resolved.model) {
				runtime.ctx.showError(`Unknown model: ${selector}`);
				return;
			}
			if (resolved.warning) runtime.ctx.showStatus(resolved.warning);
			await runtime.ctx.switchSessionModel(resolved.model, resolved.thinkingLevel);
		},
	},
	speedToggle("fast"),
	speedToggle("ultrafast"),
	{
		name: "slow",
		icon: "fast",
		description:
			"Toggle slow mode: flex tier on OpenAI/Google; on Anthropic, continue at low priority after the Claude session limit",
		acpDescription: "Toggle slow mode",
		acpInputHint: "[on|off|status]",
		subcommands: [
			{ name: "on", description: "Flex tier, or Anthropic low priority at the session limit (auto)" },
			{ name: "off", description: "Standard service; stop Anthropic low priority" },
			{ name: "status", description: "Show slow mode status" },
		],
		allowArgs: true,
		getTuiAutocompleteDescription: runtime =>
			M.acSlowFmt.replace("%s", runtime.ctx.session.isSlowModeEnabled() ? M.stateOn : M.stateOff),
		handle: async (command, runtime) => {
			const message = runSlowCommand(command.args.trim().toLowerCase(), runtime.session);
			if (message === undefined) return usage(M.bmSlowUsage, runtime);
			await runtime.output(message);
			return commandConsumed();
		},
		handleTui: (command, runtime) => {
			const message = runSlowCommand(command.args.trim().toLowerCase(), runtime.ctx.session);
			refreshStatusLine(runtime.ctx);
			runtime.ctx.showStatus(message ?? M.bmSlowUsage);
			clearSubmittedText(runtime);
		},
	},
	{
		name: "skillful",
		icon: "compass",
		description: "Toggle listing available skills in the system prompt (session only)",
		acpDescription: "Toggle skill listing",
		acpInputHint: "[on|off|status]",
		subcommands: [
			{ name: "on", description: "List skills in the prompt for this session" },
			{ name: "off", description: "Omit the skills listing for this session" },
			{ name: "status", description: "Show skill listing status" },
		],
		allowArgs: true,
		getTuiAutocompleteDescription: runtime =>
			M.acSkillfulFmt.replace("%s", cfgSkillful.get(runtime.ctx.session.settings) ? M.stateOn : M.stateOff),
		handle: async (command, runtime) => {
			const arg = command.args.trim().toLowerCase();
			if (arg === "status") {
				await runtime.output(
					M.bmSkillListingFmt.replace(
						"%s",
						cfgSkillful.get(runtime.session.settings) ? M.stateOn : M.stateOff,
					),
				);
				return commandConsumed();
			}
			if (!arg || arg === "toggle" || arg === "on" || arg === "off") {
				const enabled =
					arg === "on"
						? await runtime.session.setSkillful(true)
						: arg === "off"
							? await runtime.session.setSkillful(false)
							: await runtime.session.toggleSkillful();
				await runtime.output(
					M.bmSkillListingToggledFmt.replace("%s", enabled ? M.stateEnabled : M.stateDisabled),
				);
				return commandConsumed();
			}
			return usage(M.bmSkillfulUsage, runtime);
		},
		handleTui: async (command, runtime) => {
			const arg = command.args.trim().toLowerCase();
			if (arg === "status") {
				runtime.ctx.showStatus(
					M.bmSkillListingFmt.replace(
						"%s",
						cfgSkillful.get(runtime.ctx.session.settings) ? M.stateOn : M.stateOff,
					),
				);
				clearSubmittedText(runtime);
				return;
			}
			if (!arg || arg === "toggle" || arg === "on" || arg === "off") {
				const enabled =
					arg === "on"
						? await runtime.ctx.session.setSkillful(true)
						: arg === "off"
							? await runtime.ctx.session.setSkillful(false)
							: await runtime.ctx.session.toggleSkillful();
				runtime.ctx.showStatus(
					M.bmSkillListingToggledFmt.replace("%s", enabled ? M.stateEnabled : M.stateDisabled),
				);
				clearSubmittedText(runtime);
				return;
			}
			runtime.ctx.showStatus(M.bmSkillfulUsage);
			clearSubmittedText(runtime);
		},
	},
	{
		name: "extended-context",
		icon: "expand",
		description: "Toggle extended context windows",
		acpDescription: "Toggle extended context",
		acpInputHint: "[on|off|status]",
		subcommands: [
			{ name: "on", description: "Enable larger context windows" },
			{ name: "off", description: "Use default or standard-pricing context windows" },
			{ name: "status", description: "Show extended context status" },
		],
		allowArgs: true,
		getTuiAutocompleteDescription: runtime =>
			M.acExtendedContextFmt.replace("%s", formatExtendedContextStatus(runtime.ctx.settings)),
		handle: async (command, runtime) => {
			const output = applyExtendedContextCommand(runtime.settings, command.args);
			if (!output) return usage(M.bmExtendedContextUsage, runtime);
			await runtime.output(output);
			return commandConsumed();
		},
		handleTui: (command, runtime) => {
			const output = applyExtendedContextCommand(runtime.ctx.settings, command.args);
			refreshStatusLine(runtime.ctx);
			runtime.ctx.showStatus(output ?? M.bmExtendedContextUsage);
			clearSubmittedText(runtime);
		},
	},
	{
		name: "computer",
		icon: "computer",
		description: () => M.cmdComputerToggle,
		allowArgs: true,
		handle: async (command, runtime) => {
			const message = applyComputerUseCommand(command.args, runtime.session);
			if (message === undefined)
				return usage("Usage: /computer [on|off]\nCheck status with /session info.", runtime);
			await runtime.output(message);
			return commandConsumed();
		},
	},
	{
		name: "ratchet",
		icon: "loop",
		description: "Build (or reuse) an eval for an LLM flow, then hillclimb it unattended",
		inlineHint: "[flow and goal]",
		allowArgs: true,
		handle: (command, runtime) => {
			const armed = prepareRatchet(runtime.session, command.args);
			if ("error" in armed) return usage(armed.error, runtime);
			return { prompt: armed.kickoff };
		},
		handleTui: async (command, runtime) => {
			const { session } = runtime.ctx;
			const armed = prepareRatchet(session, command.args);
			clearSubmittedText(runtime);
			if ("error" in armed) {
				runtime.ctx.showWarning(armed.error);
				return;
			}
			// Same delivery as /guided-goal: the kickoff is a hidden developer message queued behind
			// any in-flight run; the agent's batched `ask` is the first thing the user sees.
			const images = runtime.input?.images?.length ? runtime.input.images : undefined;
			if (session.isStreaming) {
				await session.followUp(armed.kickoff, images, { synthetic: true });
				return;
			}
			try {
				await session.prompt(armed.kickoff, images ? { synthetic: true, images } : { synthetic: true });
			} catch (error) {
				if (!(error instanceof AgentBusyError)) throw error;
				await session.followUp(armed.kickoff, images, { synthetic: true });
			}
		},
	},
	{
		name: "prewalk",
		icon: "prewalk",
		description: () => M.cmdPrewalk,
		allowArgs: true,
		acpDescription: "Arm, restart, or cancel prewalk",
		acpInputHint: "[into] | restart [from] [into] | off",
		subcommands: [
			{
				name: "restart",
				description: () => M.cmdPrewalkReturn,
				usage: "[from] [into]",
			},
			{ name: "off", description: () => M.cmdPrewalkOff },
		],
		handle: async (command, runtime) => {
			const [verb, ...rest] = command.args.trim().split(/\s+/).filter(Boolean);
			const keyword = verb?.toLowerCase();
			const restart = keyword === "restart";
			const args = restart || keyword === "off" ? rest : verb ? [verb, ...rest] : [];
			if (args.length > (restart ? 2 : keyword === "off" ? 0 : 1)) {
				return usage("Usage: /prewalk [into] | restart [from] [into] | off", runtime);
			}
			if (keyword === "off") {
				const armed = runtime.session.getPrewalkState() !== undefined;
				runtime.session.disarmPrewalk();
				await runtime.output(
					armed
						? "Prewalk off: canceled this session's pending handoff; keeping the active model."
						: "Prewalk already off for this session; keeping the active model.",
				);
				return commandConsumed();
			}
			const into = (restart ? args[1] : args[0]) ?? cfgPrewalkInto.get(runtime.settings);
			const target = await resolveSessionModelSelector(into, runtime.session, runtime.settings);
			if (target.error || !target.model) {
				return usage(target.error ?? `Model "${into}" not found`, runtime);
			}
			if (!runtime.session.modelRegistry.hasConfiguredAuth(target.model)) {
				return usage(`No API key for ${target.model.provider}/${target.model.id}`, runtime);
			}
			const targetLabel = `${into} (${target.model.provider}/${target.model.id})`;
			if (restart) {
				const from = args[0] ?? cfgPrewalkFrom.get(runtime.settings);
				const source = await resolveSessionModelSelector(from, runtime.session, runtime.settings);
				if (source.error || !source.model) {
					return usage(source.error ?? `Model "${from}" not found`, runtime);
				}
				if (!runtime.session.modelRegistry.hasConfiguredAuth(source.model)) {
					return usage(`No API key for ${source.model.provider}/${source.model.id}`, runtime);
				}
				const result = await runtime.session.restartPrewalk(
					source.model,
					source.thinkingLevel,
					target.model,
					target.thinkingLevel,
				);
				if (result === "rejected") return commandConsumed();
				const sourceLabel = `${from} (${source.model.provider}/${source.model.id})`;
				await runtime.output(
					result === "armed"
						? `Prewalk restarted: using ${sourceLabel} for planning, then switching to ${targetLabel} at the next edit/write (todo-gated).`
						: `Prewalk reset: using ${sourceLabel}; ${into} resolves to the same model and thinking level, so no handoff was armed.`,
				);
				return commandConsumed();
			}
			const armed = runtime.session.armPrewalk(target.model, target.thinkingLevel);
			if (armed) {
				await runtime.output(
					`Prewalk on: switching to ${target.model.provider}/${target.model.id} at the next edit/write (todo-gated).`,
				);
			}
			return commandConsumed();
		},
	},
	{
		name: "modelpreset",
		icon: "model",
		description: "Save and switch model presets (role models + thinking level)",
		acpDescription: "Manage model presets",
		acpInputHint: "[list|save|switch|delete] [name]",
		inlineHint: "[save|switch|delete|list] [name]",
		subcommands: [
			{ name: "list", description: "List saved presets" },
			{ name: "save", description: "Save the current role models and thinking level", usage: "<name>" },
			{ name: "switch", description: "Apply a saved preset", usage: "<name>" },
			{ name: "delete", description: "Delete a saved preset", usage: "<name>" },
		],
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const count = getModelPresetNames(runtime.ctx.settings).length;
			return count > 0 ? M.acModelpresetSavedFmt.replace("%s", String(count)) : M.acModelpresetNone;
		},
		handle: async (command, runtime) => {
			const outcome = await runPresetsCommand(command.args, runtime.settings, runtime.session);
			if (outcome.usage) return usage(outcome.message, runtime);
			await runtime.output(outcome.message);
			if (outcome.switched) await runtime.notifyTitleChanged?.();
			if (outcome.changedConfig) await runtime.notifyConfigChanged?.();
			return commandConsumed();
		},
		handleTui: async (command, runtime) => {
			clearSubmittedText(runtime);
			const { ctx } = runtime;
			let args = command.args;
			if (!args.trim()) {
				const names = getModelPresetNames(ctx.settings);
				if (names.length === 0) {
					ctx.showStatus(NO_PRESETS_MESSAGE);
					return;
				}
				const picked = await ctx.showHookSelector("Switch to model preset", names);
				if (picked === undefined) return;
				args = `switch ${picked}`;
			}
			const outcome = await runPresetsCommand(args, ctx.settings, ctx.session);
			if (outcome.switched) {
				ctx.statusLine.refresh();
				ctx.updateEditorBorderColor();
			}
			if (outcome.failed || outcome.usage) ctx.showWarning(outcome.message);
			else ctx.showStatus(outcome.message);
		},
	},
	{
		name: "effort",
		icon: "gauge",
		get description() {
			return M.cmdEffortFmt.replace("%s", formatKeyHint("shift+tab"));
		},
		acpDescription: "Set or show reasoning effort (thinking level, intelligence)",
		acpInputHint: "[level]",
		inlineHint: "[level]",
		allowArgs: true,
		subcommands: CLI_THINKING_LEVELS.map(level => ({
			name: level,
			description: () => localizedThinkingDescription(level),
		})),
		getTuiAutocompleteDescription: runtime =>
			M.acThinkingFmt.replace(
				"%s",
				runtime.ctx.viewSession.configuredThinkingLevel() ?? M.acThinkingModelDefault,
			),
		handle: async (command, runtime) => {
			const session = runtime.session;
			if (!command.args.trim()) {
				await runtime.output(
					session.model?.reasoning
						? `${M.acThinkingFmt.replace("%s", session.configuredThinkingLevel() ?? M.acThinkingModelDefault)}\nAvailable: ${session.getAvailableEffortSelectors().join(", ")}`
						: noThinkingMessage(session),
				);
				return commandConsumed();
			}
			const resolved = resolveThinkingArgument(session, command.args);
			if ("error" in resolved) return usage(resolved.error, runtime);
			session.setThinkingLevel(resolved.level);
			await runtime.output(M.bmThinkingSetFmt.replace("%s", resolved.level));
			// `setThinkingLevel` emits `thinking_level_changed`, which hosts with a
			// session-lifetime subscription (ACP) already turn into a config push.
			await runtime.notifyConfigChanged?.({ handledBySessionEvent: true });
			return commandConsumed();
		},
		handleTui: (command, runtime) => {
			clearSubmittedText(runtime);
			const { ctx } = runtime;
			const session = ctx.viewSession;
			if (!command.args.trim()) {
				if (session.model?.reasoning) ctx.showThinkingSelector();
				else ctx.showStatus(noThinkingMessage(session));
				return;
			}
			const resolved = resolveThinkingArgument(session, command.args);
			if ("error" in resolved) {
				ctx.showError(resolved.error);
				return;
			}
			// thinking_level_changed refreshes the status line and editor border.
			session.setThinkingLevel(resolved.level);
			ctx.showStatus(M.bmThinkingSetFmt.replace("%s", resolved.level));
		},
	},
];

const PRESETS_USAGE = "Usage: /modelpreset [list | save <name> | switch <name> | delete <name>]";
const NO_PRESETS_MESSAGE = "No model presets saved. Use /modelpreset save <name> to create one.";

interface PresetsCommandOutcome {
	message: string;
	usage?: boolean;
	failed?: boolean;
	switched?: boolean;
	changedConfig?: boolean;
}

/** Shared by the ACP and TUI handlers of `/modelpreset`; `args` is everything after the command name. */
async function runPresetsCommand(
	args: string,
	settings: Settings,
	session: ModelPresetSession,
): Promise<PresetsCommandOutcome> {
	const [sub = "list", ...rest] = args.trim().split(/\s+/).filter(Boolean);
	const name = rest.join(" ");
	switch (sub) {
		case "list": {
			const names = getModelPresetNames(settings);
			return { message: names.length > 0 ? `Model presets: ${names.join(", ")}` : NO_PRESETS_MESSAGE };
		}
		case "save": {
			if (!name) return { message: "Usage: /modelpreset save <name>", usage: true };
			if (!isValidModelPresetName(name)) {
				return {
					message: `Invalid preset name "${name}": use a letter, then letters, digits, - or _`,
					usage: true,
				};
			}
			saveModelPreset(settings, name);
			return { message: modelPresetSavedMessage(settings, name), changedConfig: true };
		}
		case "switch": {
			if (!name) return { message: "Usage: /modelpreset switch <name>", usage: true };
			await session.modelRegistry.reloadModelsConfigIfChanged?.();
			const result = await applyModelPreset(settings, session, name);
			const message = formatModelPresetSwitch(name, result);
			const wroteRoles = result.kind === "switched" || result.kind === "failed";
			return {
				message,
				failed: !isCleanModelPresetSwitch(result),
				switched: result.kind === "switched",
				changedConfig: wroteRoles,
			};
		}
		case "delete": {
			if (!name) return { message: "Usage: /modelpreset delete <name>", usage: true };
			const result = deleteModelPreset(settings, name);
			if (result === "deleted") return { message: `Deleted model preset "${name}"`, changedConfig: true };
			if (result === "project") {
				return {
					message: `Preset "${name}" is defined by a project or --config file; remove it there`,
					failed: true,
				};
			}
			return { message: `Preset not found: ${name}`, failed: true };
		}
		default:
			return { message: PRESETS_USAGE, usage: true };
	}
}
