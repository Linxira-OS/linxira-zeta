import { type CompactionSettings, resolveThresholdTokens } from "@linxiraos/pi-agent-core/compaction";
import type { Model } from "@linxiraos/pi-ai";
import {
	computeCompactionBoundaries,
	computeContextBreakdown,
	type CompactionBoundaries,
	type ContextBreakdown,
	type ContextSavingsEstimate,
	type ContextUsageSession,
} from "./context-usage";
import type { ScopeLike } from "../config/registry";
import { resolveSpeculationMethod } from "./compaction-methods";
import { estimateInlineSavings } from "./snapcompact-inline";
import { resolveModelCompactionSettings } from "./model-compaction-threshold";
import { resolveSessionCompactionSettings } from "./session-compaction";
import type { CustomEntry } from "./session-entries";
import { resolveSpeculationLeadTokens } from "./speculation-lead";

import { cfgSnapcompactShape, cfgSnapcompactSystemPrompt, cfgSnapcompactToolResults } from "./context-settings";

/** Session surface the context breakdown reads; main and focused-view sessions satisfy it structurally. */
export interface ContextBreakdownSession extends ContextUsageSession {
	readonly settings: ScopeLike;
	readonly sessionManager: {
		getSessionId(): string;
		getEntries(): readonly unknown[];
	};
	readonly agent: ContextUsageSession["agent"] & {
		prunesToolDescriptions?(model: Model | undefined): boolean;
	};
}

/** Resolve session policy before handing pure boundary arithmetic to the UI. */
export function getSessionCompactionBoundaries(
	settings: ScopeLike,
	contextWindow: number,
	model?: Model | null,
): CompactionBoundaries | null {
	if (!(contextWindow > 0)) return null;
	const configured = resolveModelCompactionSettings(settings, model);
	const compaction: CompactionSettings = configured;
	if (!compaction.enabled || compaction.strategy === "off") return null;
	const threshold = resolveThresholdTokens(contextWindow, compaction);
	if (!(threshold > 0) || threshold > contextWindow) return null;
	const speculates = configured.asyncEnabled !== false && resolveSpeculationMethod(model, configured) !== undefined;
	return computeCompactionBoundaries(
		compaction,
		contextWindow,
		speculates ? resolveSpeculationLeadTokens(threshold) : undefined,
	);
}

/** Only custom entries can carry the conversation compaction override. */
function isCustomEntry(entry: unknown): entry is CustomEntry {
	return (
		typeof entry === "object" &&
		entry !== null &&
		"type" in entry &&
		entry.type === "custom" &&
		"id" in entry &&
		typeof entry.id === "string" &&
		"parentId" in entry &&
		(entry.parentId === null || typeof entry.parentId === "string") &&
		"timestamp" in entry &&
		typeof entry.timestamp === "string" &&
		"customType" in entry &&
		typeof entry.customType === "string"
	);
}

/** Read host settings and optionally run the provider's inline-image planner. */
export function computeSessionContextBreakdown(
	session: ContextBreakdownSession,
	options?: { snapcompactSavings?: boolean },
): ContextBreakdown {
	let snapcompact: ContextSavingsEstimate | undefined;
	if (options?.snapcompactSavings) {
		const renderSystemPrompt = cfgSnapcompactSystemPrompt.get(session.settings);
		const renderToolResults = cfgSnapcompactToolResults.get(session.settings);
		if (renderSystemPrompt !== "none" || renderToolResults) {
			snapcompact = estimateInlineSavings({
				options: { renderSystemPrompt, renderToolResults, shape: cfgSnapcompactShape.get(session.settings) },
				model: session.model,
				systemPrompt: session.systemPrompt ?? [],
				messages: session.messages ?? [],
			});
		}
	}
	return computeContextBreakdown(session, {
		compaction: resolveSessionCompactionSettings(session.settings, session.model, {
			getSessionId: () => session.sessionManager.getSessionId(),
			getEntries: () => session.sessionManager.getEntries().filter(isCustomEntry),
		}),
		sourceRevision: "settings" in session.settings ? session.settings.settings.revision : session.settings.revision,
		snapcompact,
	});
}
