/**
 * Prompt history holds both free-form prompts and locally executed slash
 * commands (kept so Up Arrow recalls them). Analysis and scoring must only
 * count prompts the user actually wrote, so the two are separated at write
 * time and stored in their own column.
 */
export type HistoryKind = "prompt" | "command";

/** Slash invocation form: `/name`, `/name:sub`, or `/name` with arguments. */
const SLASH_COMMAND_RE = /^\/[A-Za-z][A-Za-z0-9_-]*(?::\S+)?(?=\s|$)/;
/** TUI shell cell (`!cmd`, `!!cmd`) or Python cell (`$ code`, `$$ code`). */
const CELL_COMMAND_RE = /^(?:!!?\S|\${1,2}\s+\S)/;

/** Classify a stored submission for the few call sites that do not pass a kind explicitly. */
export function classifyHistoryKind(text: string): HistoryKind {
	const trimmed = text.trimStart();
	return SLASH_COMMAND_RE.test(trimmed) || CELL_COMMAND_RE.test(trimmed) ? "command" : "prompt";
}

/** Normalize a value read back from SQLite (older rows default to `prompt`). */
export function normalizeHistoryKind(value: unknown): HistoryKind {
	return value === "command" ? "command" : "prompt";
}
