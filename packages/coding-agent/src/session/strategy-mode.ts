/**
 * User-selected strategy directives. A strategy changes how the model works,
 * never which tools it may call: prompt injection only.
 */
import { prompt } from "@linxiraos/pi-utils";
import strategyModePrompt from "../prompts/system/strategy-mode-active.md" with { type: "text" };

export const STRATEGY_PROFILES = ["review", "qa", "speed", "delete-half", "gremlin", "user", "taste", "learn"] as const;
export type StrategyProfile = (typeof STRATEGY_PROFILES)[number];

export interface StrategyModeSnapshot {
	readonly enabled: boolean;
	readonly profiles: readonly StrategyProfile[];
}

const PROFILE_SET = new Set<string>(STRATEGY_PROFILES);

export function isStrategyProfile(value: string): value is StrategyProfile {
	return PROFILE_SET.has(value);
}

/**
 * Parse `/strategy` arguments. `off`/empty disables; profile names may be
 * separated by commas or whitespace. Unknown names are rejected rather than
 * silently ignored.
 */
export function parseStrategyProfiles(args: string): { profiles: StrategyProfile[] } | { error: string } {
	const tokens = args
		.split(/[\s,]+/)
		.map(token => token.trim().toLowerCase())
		.filter(Boolean);
	if (tokens.length === 0 || tokens.includes("off")) return { profiles: [] };
	const unknown = tokens.filter(token => !isStrategyProfile(token));
	if (unknown.length > 0) {
		return { error: `Unknown strategy: ${unknown.join(", ")}. Use ${STRATEGY_PROFILES.join(", ")} or off.` };
	}
	return { profiles: [...new Set(tokens as StrategyProfile[])] };
}

/** Session-local strategy state and its prompt rendering. */
export class StrategyMode {
	#profiles = new Set<StrategyProfile>();

	get snapshot(): StrategyModeSnapshot {
		return { enabled: this.#profiles.size > 0, profiles: [...this.#profiles] };
	}

	set(profiles: readonly StrategyProfile[]): void {
		this.#profiles = new Set(profiles);
	}

	clear(): void {
		this.#profiles.clear();
	}

	/** Null when disabled or prompt injection was turned off by the user. */
	render(promptInjection: boolean): string | null {
		if (!promptInjection || this.#profiles.size === 0) return null;
		const active = new Set(this.#profiles);
		return prompt.render(strategyModePrompt, {
			profiles: this.snapshot.profiles.join(", "),
			review: active.has("review"),
			qa: active.has("qa"),
			speed: active.has("speed"),
			deleteHalf: active.has("delete-half"),
			gremlin: active.has("gremlin"),
			user: active.has("user"),
			taste: active.has("taste"),
			learn: active.has("learn"),
		});
	}
}
