import { runExitCommand, runQuitCommand } from "../../modes/session-lifecycle";
import { clearSubmittedText } from "./draft";
import { commandConsumed } from "./parse";
import type { ParsedSlashCommand, SlashCommandResult, TuiSlashCommandRuntime } from "../types";

/** Shared `/exit`: end the session (terminate when attached) and exit. */
export const exitHandlerTui = async (
	_command: ParsedSlashCommand,
	runtime: TuiSlashCommandRuntime,
): Promise<SlashCommandResult> => {
	clearSubmittedText(runtime);
	await runExitCommand(runtime.ctx);
	return commandConsumed();
};

/** Shared `/quit` / `/q`: leave the TUI while the session keeps running (promotes in standalone). */
export const quitHandlerTui = async (
	_command: ParsedSlashCommand,
	runtime: TuiSlashCommandRuntime,
): Promise<SlashCommandResult> => {
	clearSubmittedText(runtime);
	await runQuitCommand(runtime.ctx);
	return commandConsumed();
};
