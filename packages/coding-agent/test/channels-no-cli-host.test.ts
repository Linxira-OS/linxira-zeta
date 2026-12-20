/**
 * CH-1: `serve` is the only IM runtime owner. The dead normal-session CLI host
 * is gone, `/channels enable-instance` no longer promises a next-session host,
 * and tool/docs copy no longer advertises a nonexistent launch `--channels`
 * path.
 */
import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

const packageRoot = path.resolve(import.meta.dir, "..");
const srcRoot = path.join(packageRoot, "src");

function sourceFiles(dir: string): string[] {
	const files: string[] = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name === "dist") continue;
		const target = path.join(dir, entry.name);
		if (entry.isDirectory()) files.push(...sourceFiles(target));
		else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) files.push(target);
	}
	return files;
}

describe("serve is the only IM channel host", () => {
	test("the dead CLI session-host module and every startSessionChannels caller are gone", () => {
		expect(fs.existsSync(path.join(srcRoot, "channels", "session-host.ts"))).toBe(false);
		const offenders: string[] = [];
		for (const file of sourceFiles(srcRoot)) {
			const text = fs.readFileSync(file, "utf8");
			if (text.includes("startSessionChannels") || text.includes("channels/session-host")) {
				offenders.push(path.relative(packageRoot, file));
			}
		}
		expect(offenders).toEqual([]);
	});

	test("slash command copy points at serve instead of a next-session host", () => {
		const slash = fs.readFileSync(path.join(srcRoot, "slash-commands", "builtin-channels.ts"), "utf8");
		expect(slash).not.toContain("next session will start");
		expect(slash).not.toContain("restartSessionChannels");
		expect(slash).toContain("zetacode serve");
	});

	test("channel_send tool/prompt docs do not claim a standalone --channels host", () => {
		const tool = fs.readFileSync(path.join(srcRoot, "tools", "channel-send.ts"), "utf8");
		const prompt = fs.readFileSync(path.join(srcRoot, "prompts", "tools", "channel-send.md"), "utf8");
		expect(tool).not.toContain("normal session started with `--channels`");
		expect(prompt).not.toContain("zetacode --channels");
		expect(prompt).toContain("zetacode serve");
	});
});
