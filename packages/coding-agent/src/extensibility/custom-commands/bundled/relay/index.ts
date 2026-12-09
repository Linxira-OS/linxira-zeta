import { mkdirSync } from "node:fs";
import * as path from "node:path";
import { prompt } from "@linxiraos/pi-utils";
import type { CustomCommand, CustomCommandAPI } from "../../../../extensibility/custom-commands/types";
import type { HookCommandContext } from "../../../../extensibility/hooks/types";
import { M } from "../../../../i18n";
import relayRequestTemplate from "../../../../prompts/relay-request.md" with { type: "text" };

/**
 * `/relay [focus]` — write one handoff document for a new conversation.
 *
 * The path is decided here, not by the model: the document must outlive this
 * session, so it goes under the project's `.zeta/relay/` rather than a
 * session-scoped `local://` directory the next session cannot read.
 */
export class RelayCommand implements CustomCommand {
	name = "relay";
	description = () => M.cmdRelay;

	constructor(private api: CustomCommandAPI) {}

	async execute(args: string[], ctx: HookCommandContext): Promise<string | undefined> {
		// The document must describe a settled conversation: a streaming turn would hand
		// over a half-written answer and could be rewritten under the summary.
		if (!ctx.isIdle()) {
			ctx.ui.notify("Wait for the current turn to finish before /relay.", "warning");
			return undefined;
		}
		const focus = args.join(" ").trim();
		const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
		const directory = path.join(this.api.cwd, ".zeta", "relay");
		mkdirSync(directory, { recursive: true });
		const target = path.join(directory, `${timestamp}.md`);
		return prompt.render(relayRequestTemplate, { path: target, cwd: this.api.cwd, timestamp, focus });
	}
}
