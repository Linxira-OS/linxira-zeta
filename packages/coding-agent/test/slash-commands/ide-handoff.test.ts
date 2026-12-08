import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { executeBuiltinSlashCommand } from "../../src/slash-commands/builtin-registry";
import { createInteractiveModeContext } from "../helpers/interactive-mode-context";

const windows = process.platform === "win32";
const scratch = path.resolve(import.meta.dir, "../../../../temp");

async function withCompanion(run: (root: TempDir) => Promise<void>): Promise<void> {
	await fs.mkdir(scratch, { recursive: true });
	await using root = await TempDir.create(path.join(scratch, "ide-handoff-"));
	const bin = root.join("suite bin");
	await fs.mkdir(bin);
	const command = path.join(bin, windows ? "zetaide.cmd" : "zetaide");
	await Bun.write(
		command,
		windows
			? '@echo off\r\nif "%~1"=="--ide" (\r\n> observed.txt echo %~4\r\nexit /b 0\r\n)\r\n> observed.txt echo %~1\r\nexit /b 23\r\n'
			: '#!/bin/sh\nif [ "$1" = --ide ]; then\n  printf "%s\\n" "$4" > observed.txt\n  exit 0\nfi\nprintf "%s\\n" "$1" > observed.txt\nexit 23\n',
	);
	if (!windows) await fs.chmod(command, 0o755);
	const prior = process.env.ZETA_BIN_DIR;
	process.env.ZETA_BIN_DIR = bin;
	try {
		await run(root);
	} finally {
		if (prior === undefined) delete process.env.ZETA_BIN_DIR;
		else process.env.ZETA_BIN_DIR = prior;
	}
}

describe("Agent to IDE handoff", () => {
	it("passes a file and position as one argument in the session workspace", async () => {
		await withCompanion(async root => {
			const ctx = createInteractiveModeContext({ sessionManager: { getCwd: () => root.absolute() } });
			const session = ctx.sessionManager.getSessionId();
			expect(await executeBuiltinSlashCommand("/ide src/file name.ts:12:4", { ctx })).toBe(true);
			expect((await Bun.file(root.join("observed.txt")).text()).trim()).toBe("src/file name.ts:12:4");
			expect(ctx.sessionManager.getSessionId()).toBe(session);
		});
	});

	it("returns terminal ownership before reporting a failing Markdown process", async () => {
		await withCompanion(async root => {
			const events: string[] = [];
			const ctx = createInteractiveModeContext({
				sessionManager: { getCwd: () => root.absolute() },
				async suspend<R>(run: () => Promise<R>): Promise<R> {
					events.push("suspended");
					try {
						return await run();
					} finally {
						events.push("resumed");
					}
				},
				showError: error => {
					events.push(String(error));
				},
			});
			await executeBuiltinSlashCommand("/markdown -my notes.md", { ctx });
			expect((await Bun.file(root.join("observed.txt")).text()).trim()).toBe("--view-markdown=-my notes.md");
			expect(events).toEqual(["suspended", "resumed", expect.stringContaining("23")]);
		});
	});
});
