import { describe, expect, spyOn, test } from "bun:test";
import { type CliConfig, type CommandCtor, type CommandMetadata, renderRootHelp } from "@linxiraos/pi-utils/cli";
import { buildSpec, generateCompletion, type Shell } from "../src/cli/completion-gen";
import Plugin from "../src/commands/plugin";
import Launch from "../src/commands/launch";
import { launchHelp } from "../src/commands/launch-help";

const SHELLS: Shell[] = ["bash", "zsh", "fish"];

function captureStdout(render: () => void): string {
	const chunks: string[] = [];
	const spy = spyOn(process.stdout, "write").mockImplementation(chunk => {
		chunks.push(String(chunk));
		return true;
	});
	try {
		render();
	} finally {
		spy.mockRestore();
	}
	return chunks.join("");
}

describe("CLI help and completion surface", () => {
	test("root help advertises backend/attach/plugin-dir flags from launch metadata", () => {
		const metadata = new Map<string, CommandMetadata>([
			["launch", launchHelp],
			["plugin", Plugin],
		]);
		const config: CliConfig<CommandMetadata> = { bin: "zetacode", version: "test", commands: metadata };
		const help = captureStdout(() => renderRootHelp(config));
		for (const flag of [
			"--standalone",
			"--attach",
			"--attach-session",
			"--attach-new",
			"--backend",
			"--backend-url",
			"--backend-own",
			"--plugin-dir",
		]) {
			expect(help).toContain(flag);
		}
	});

	test("completions include the flags and new plugin actions for every shell", () => {
		const commands = new Map<string, CommandCtor>([
			["launch", Launch],
			["plugin", Plugin],
		]);
		const spec = buildSpec(
			{ bin: "zetacode", version: "test", commands },
			"launch",
			new Map([["plugin", ["plugins"]]]),
		);
		for (const shell of SHELLS) {
			const script = generateCompletion(shell, spec);
			for (const flag of [
				"standalone",
				"attach",
				"attach-session",
				"attach-new",
				"backend",
				"backend-url",
				"backend-own",
				"plugin-dir",
				"session",
			]) {
				const needle = shell === "fish" ? `-l ${flag}` : `--${flag}`;
				expect(script, `${shell} completion should advertise ${needle}`).toContain(needle);
			}
			for (const action of ["promote", "export", "dev", "panel"]) {
				expect(script, `${shell} completion should advertise plugin ${action}`).toContain(action);
			}
		}
	});
});
