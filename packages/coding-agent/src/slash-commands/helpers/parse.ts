import type { ParsedSlashCommand, SlashCommandResult, SlashCommandRuntime } from "../types";
export { errorMessage } from "@linxiraos/pi-utils";

export interface ParsedSubcommand {
	verb: string;
	rest: string;
}

export type ConfigScope = "user" | "project";

export interface NamedScopeArgs {
	name?: string;
	scope: ConfigScope;
	error?: string;
}

/** Slash-command prefixes accepted at the start of a submission. */
const COMMAND_PREFIXES = new Set(["/", "／", "、"]);

/** Whether `char` opens a slash command when it is the first non-whitespace character. */
export function isCommandPrefixChar(char: string | undefined): boolean {
	return char !== undefined && COMMAND_PREFIXES.has(char);
}

/**
 * Normalize a leading full-width slash or ideographic comma to `/`.
 *
 * This is lexical only: callers must still check that the result names a
 * registered command before treating it as a command instead of prose.
 */
export function normalizeCommandPrefix(text: string): string {
	const trimmed = text.trimStart();
	const offset = text.length - trimmed.length;
	if (!isCommandPrefixChar(text[offset]) || text[offset] === "/") return text;
	return `${text.slice(0, offset)}/${text.slice(offset + 1)}`;
}

/**
 * Normalize a leading alias prefix only when the result names a command the
 * caller recognizes. Unknown aliases remain ordinary prose.
 */
export function normalizeKnownCommandInput(
	text: string,
	isCommand: (name: string, commandText: string) => boolean,
): string {
	const candidate = normalizeCommandPrefix(text);
	if (candidate === text) return text;
	const commandText = candidate.trimStart();
	const parsed = parseSlashCommand(commandText);
	return parsed && isCommand(parsed.name, commandText) ? candidate : text;
}

/**
 * Parse a slash-invocation string into `name`/`args`.
 *
 * The separator is the earliest whitespace or `:` character so that both
 * `/foo bar` and `/foo:bar` map to `{ name: "foo", args: "bar" }`.
 */
export function parseSlashCommand(text: string): ParsedSlashCommand | null {
	if (!text.startsWith("/")) return null;
	const body = text.slice(1);
	if (!body) return null;
	const firstWhitespace = body.search(/\s/);
	const firstColon = body.indexOf(":");
	const firstSeparator =
		firstWhitespace === -1 ? firstColon : firstColon === -1 ? firstWhitespace : Math.min(firstWhitespace, firstColon);
	if (firstSeparator === -1) return { name: body, args: "", text };
	return {
		name: body.slice(0, firstSeparator),
		args: body.slice(firstSeparator + 1).trim(),
		text,
	};
}

/**
 * Mark a command as fully consumed in the ACP shape.
 *
 * Pass `agentInvoked` when the command scheduled a real agent turn whose events
 * will stream after it returns (e.g. `/retry`). RPC hosts use that marker to
 * tell local-only commands apart from work that starts a turn, so reporting
 * `agentInvoked: false` there would have them finalize the request while the
 * agent is still running.
 *
 * Pass `failed` when the command consumed the input but did not accomplish
 * what was asked (usage error, unknown server, refused operation): interactive
 * hosts ignore it, print mode turns it into a nonzero exit code so `zetacode -p`
 * automation does not treat a failed builtin as success.
 */
export function commandConsumed(options?: { agentInvoked?: boolean; failed?: boolean }): {
	consumed: true;
	agentInvoked?: boolean;
	failed?: boolean;
} {
	return {
		consumed: true,
		...(options?.agentInvoked ? { agentInvoked: true } : {}),
		...(options?.failed ? { failed: true } : {}),
	};
}

/**
 * Emit a usage/error message and consume the command as failed: the command
 * consumed the input but did not accomplish what was asked. Interactive hosts
 * ignore the marker; print mode turns it into a nonzero exit code so `zetacode -p`
 * automation does not treat a failed builtin as success.
 */
export async function usage(text: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	await runtime.output(text);
	return commandConsumed({ failed: true });
}

export interface DeleteCommandArgs {
	/** The explicit confirmation token (`yes`) is present. */
	readonly confirmed: boolean;
	/** Advanced flag: also erase the session's retained usage history. */
	readonly purgeUsage: boolean;
	/** First unknown token, when the invocation is malformed. */
	readonly error?: string;
}

/**
 * Parse `/delete` arguments: `yes` confirms, `--purge` selects the advanced
 * full erase (content + retained usage). Unknown tokens are an error; the
 * default stays the safe delete that keeps usage.
 */
export function parseDeleteArgs(args: string): DeleteCommandArgs {
	let confirmed = false;
	let purgeUsage = false;
	for (const token of args.trim().split(/\s+/).filter(Boolean)) {
		if (token === "yes") confirmed = true;
		else if (token === "--purge") purgeUsage = true;
		else return { confirmed, purgeUsage, error: `Unknown option: ${token}` };
	}
	return { confirmed, purgeUsage };
}

/** Split `<verb> <rest>` on the first whitespace; lowercases `verb`. */
export function parseSubcommand(input: string): ParsedSubcommand {
	const trimmed = input.trim();
	if (!trimmed) return { verb: "", rest: "" };
	const spaceIdx = trimmed.search(/\s/);
	if (spaceIdx === -1) return { verb: trimmed.toLowerCase(), rest: "" };
	return { verb: trimmed.slice(0, spaceIdx).toLowerCase(), rest: trimmed.slice(spaceIdx + 1).trim() };
}

/**
 * Parse `<name?> [--scope project|user]`-style argument strings used by
 * remove/rm-style subcommands. `name` is optional so callers can surface
 * "name required" diagnostics with their own messaging.
 */
export function parseNamedScopeArgs(rest: string, invalidScopeMessage: string): NamedScopeArgs {
	const tokens = rest.split(/\s+/).filter(Boolean);
	let name: string | undefined;
	let scope: ConfigScope = "project";
	let i = 0;
	if (tokens.length > 0 && !tokens[0]!.startsWith("-")) {
		name = tokens[0];
		i = 1;
	}
	while (i < tokens.length) {
		const token = tokens[i]!;
		if (token !== "--scope") return { scope, error: `Unknown option: ${token}` };
		const value = tokens[i + 1];
		if (!value || (value !== "project" && value !== "user")) return { scope, error: invalidScopeMessage };
		scope = value;
		i += 2;
	}
	return { name, scope };
}
