/**
 * `zeta` is the standalone product bin; its npm shim loses the invoked name,
 * so the entry passes the name explicitly and the resolver must make every
 * launch shape standalone without breaking meta flags or subcommands.
 */
import { describe, expect, test } from "bun:test";
import { resolveInvokedArgv } from "../src/cli";
import { resolveCliArgv } from "../src/cli-commands";

describe("resolveInvokedArgv makes every zeta launch standalone", () => {
	test("a bare zeta invocation is standalone", () => {
		expect(resolveInvokedArgv("zeta", [])).toEqual(["--standalone"]);
	});

	test("a prompt is standalone, not a backend attach", () => {
		expect(resolveInvokedArgv("zeta", ["fix", "the", "bug"])).toEqual(["--standalone", "fix", "the", "bug"]);
	});

	test("launch flags and print mode are standalone", () => {
		expect(resolveInvokedArgv("zeta", ["--model", "gpt", "-p", "hello"])).toEqual([
			"--standalone",
			"--model",
			"gpt",
			"-p",
			"hello",
		]);
	});

	test("an explicit standalone flag is not duplicated", () => {
		expect(resolveInvokedArgv("zeta", ["--standalone", "hello"])).toEqual(["--standalone", "hello"]);
		expect(resolveInvokedArgv("zeta", ["--local", "hello"])).toEqual(["--local", "hello"]);
	});

	test("meta flags reach the runner untouched", () => {
		expect(resolveInvokedArgv("zeta", ["--help"])).toEqual(["--help"]);
		expect(resolveInvokedArgv("zeta", ["-h"])).toEqual(["-h"]);
		expect(resolveInvokedArgv("zeta", ["--version"])).toEqual(["--version"]);
		expect(resolveInvokedArgv("zeta", ["--license"])).toEqual(["--license"]);
		expect(resolveInvokedArgv("zeta", ["--smoke-test"])).toEqual(["--smoke-test"]);
		expect(resolveInvokedArgv("zeta", ["help"])).toEqual(["--help"]);
	});

	test("a subcommand still routes after the standalone flag is stripped", () => {
		expect(resolveCliArgv(resolveInvokedArgv("zeta", ["serve"]))).toEqual({ argv: ["serve"] });
		expect(resolveCliArgv(resolveInvokedArgv("zeta", ["backend", "on"]))).toEqual({
			argv: ["backend", "on"],
		});
	});

	test("zetacode is untouched", () => {
		expect(resolveInvokedArgv("zetacode", ["fix", "the", "bug"])).toEqual(["fix", "the", "bug"]);
		expect(resolveInvokedArgv("zetacode", [])).toEqual([]);
	});

	test("the compiled zeta binary name is recognized", () => {
		expect(resolveInvokedArgv("zeta.exe", ["hello"])).toEqual(["--standalone", "hello"]);
	});
});
