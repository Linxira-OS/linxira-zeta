import { describe, expect, test } from "bun:test";
import { agySpawnOptions } from "../src/providers/antigravity-cli/spawn-options";

describe("agySpawnOptions", () => {
	test("forces windowsHide while preserving the caller's process options", () => {
		const env = { PATH: "/bin", AGY_CLI_DISABLE_AUTO_UPDATE: "1" };
		expect(
			agySpawnOptions({
				cwd: "/work",
				stdin: "pipe",
				stdout: "pipe",
				stderr: "ignore",
				env,
			}),
		).toEqual({
			cwd: "/work",
			stdin: "pipe",
			stdout: "pipe",
			stderr: "ignore",
			env,
			windowsHide: true,
		});
	});
});
