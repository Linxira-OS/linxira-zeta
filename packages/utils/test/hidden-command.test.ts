import { afterEach, describe, expect, test, vi } from "bun:test";
import { runHiddenCommand } from "../src/hidden-command";

afterEach(() => {
	vi.restoreAllMocks();
});

describe("runHiddenCommand", () => {
	test("captures output and forces windowsHide on the spawned process", async () => {
		const spawn = vi.spyOn(Bun, "spawn");
		const result = await runHiddenCommand([
			process.execPath,
			"-e",
			"process.stdout.write('out\\n'); process.stderr.write('err\\n'); process.exit(3);",
		]);

		expect(result).toEqual({ exitCode: 3, stdout: "out\n", stderr: "err\n" });
		expect(spawn).toHaveBeenCalledTimes(1);
		const options = spawn.mock.calls[0]?.[1] as unknown as {
			windowsHide?: boolean;
			stdin?: unknown;
			stdout?: unknown;
			stderr?: unknown;
		};
		expect(options.windowsHide).toBe(true);
		expect(options.stdin).toBe("ignore");
		expect(options.stdout).toBe("pipe");
		expect(options.stderr).toBe("pipe");
	});

	test("reports a missing executable as a non-zero result like Bun shell nothrow", async () => {
		const result = await runHiddenCommand(["definitely-missing-command-xyz"]);
		expect(result.exitCode).toBe(1);
		expect(result.stdout).toBe("");
		expect(result.stderr.length).toBeGreaterThan(0);
	});

	test("honors cwd and env overrides", async () => {
		const result = await runHiddenCommand([process.execPath, "-e", "console.log(process.env.HIDDEN_COMMAND_TEST)"], {
			cwd: process.cwd(),
			env: { ...process.env, HIDDEN_COMMAND_TEST: "value" },
		});
		expect(result.exitCode).toBe(0);
		expect(result.stdout.trim()).toBe("value");
	});
});
