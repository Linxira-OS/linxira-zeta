/**
 * The six report shapes `present` supports. Each fixes the sections the
 * report must carry; the model picks one per call (`mode`) and the
 * `present.mode` setting supplies the fallback when a call omits it.
 */
export const PRESENT_MODES = ["audit", "status", "roadmap", "comparison", "review", "handoff"] as const;

export type PresentMode = (typeof PRESENT_MODES)[number];

export function isPresentMode(value: unknown): value is PresentMode {
	return typeof value === "string" && (PRESENT_MODES as readonly string[]).includes(value);
}
