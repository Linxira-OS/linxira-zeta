/**
 * `/pages [home|resume|team|rooms|im|models|board|plugins|settings|remote]` — open a scoped HTML page hosted
 * by the registered local `zetacode serve` in the system browser.
 *
 * `/team home` and `/team hub` remain TUI views; this command is the browser
 * surface. Discovery and URL resolution reuse `openServePage`.
 */
import { isPageName, openServePage, PAGE_NAMES, type PageName } from "../cli/pages-cli";
import { M } from "../i18n";
import { clearSubmittedText } from "./helpers/draft";
import { commandConsumed, errorMessage, usage } from "./helpers/parse";
import type { SlashCommandSpec } from "./types";

/** Bare `/pages` opens the Team Home page. */
export const DEFAULT_PAGES_PAGE: PageName = "home";

/** Parse the page argument for `/pages`; invalid names return `undefined`. */
export function parsePagesPage(args: string): PageName | undefined {
	const arg = args.trim().toLowerCase();
	if (arg === "") return DEFAULT_PAGES_PAGE;
	return isPageName(arg) ? arg : undefined;
}

export const BUILTIN_PAGES_SLASH_COMMAND: SlashCommandSpec = {
	name: "pages",
	description: () => M.cmdPages,
	icon: "globe",
	inlineHint: `[${PAGE_NAMES.join("|")}]`,
	allowArgs: true,
	subcommandOptional: true,
	subcommands: [
		{ name: "home", description: () => M.cmdPagesHome },
		{ name: "resume", description: () => M.cmdPagesResume },
		{ name: "team", description: () => M.cmdPagesTeam },
		{ name: "rooms", description: () => M.cmdPagesRooms },
		{ name: "im", description: () => M.cmdPagesIm },
		{ name: "models", description: () => M.cmdPagesModels },
		{ name: "board", description: () => M.cmdPagesBoard },
		{ name: "plugins", description: () => M.cmdPagesPlugins },
		{ name: "settings", description: () => M.cmdPagesSettings },
		{ name: "remote", description: () => M.cmdPagesRemote },
	],
	handle: async (command, runtime) => {
		const page = parsePagesPage(command.args);
		if (!page) return usage(M.pagesUsageFmt.replace("%s", PAGE_NAMES.join("|")), runtime);
		try {
			const result = await openServePage(page);
			await runtime.output(M.pagesOpenedFmt.replace("%s", result.url));
			return commandConsumed();
		} catch (error) {
			await runtime.output(errorMessage(error));
			return commandConsumed({ failed: true });
		}
	},
	handleTui: async (command, runtime) => {
		const page = parsePagesPage(command.args);
		if (!page) {
			runtime.ctx.showWarning(M.pagesUsageFmt.replace("%s", PAGE_NAMES.join("|")));
			clearSubmittedText(runtime);
			return;
		}
		try {
			const result = await openServePage(page);
			runtime.ctx.showStatus(M.pagesOpenedFmt.replace("%s", result.url));
		} catch (error) {
			runtime.ctx.showError(errorMessage(error));
		}
		clearSubmittedText(runtime);
	},
};
