/**
 * Two processes racing to create the broker token on first start must agree on
 * one bearer token; the loser re-reads the winner's exclusive-create instead of
 * overwriting it and returning a different token that later gets rejected.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { runAuthBrokerCommand } from "@linxiraos/zeta/cli/auth-broker-cli";
import { getConfigRootDir, refreshDirsFromEnv, TempDir } from "@linxiraos/pi-utils";

describe("auth-broker token creation", () => {
	let tempDir: TempDir;
	let originalStdout: typeof process.stdout.write;

	beforeEach(() => {
		tempDir = TempDir.createSync("@zeta-auth-broker-token-");
		originalStdout = process.stdout.write;
		vi.spyOn(os, "homedir").mockReturnValue(tempDir.path());
		refreshDirsFromEnv();
	});

	afterEach(() => {
		process.stdout.write = originalStdout;
		vi.restoreAllMocks();
		refreshDirsFromEnv();
		tempDir.removeSync();
	});

	it("shares one token across concurrent first starts", async () => {
		let captured = "";
		process.stdout.write = ((chunk: string | Uint8Array) => {
			captured += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
			return true;
		}) as typeof process.stdout.write;

		const runs = 12;
		await Promise.all(
			Array.from({ length: runs }, () => runAuthBrokerCommand({ action: "token", flags: { json: true } })),
		);

		const tokens = captured
			.trim()
			.split("\n")
			.map(line => {
				const parsed: unknown = JSON.parse(line);
				if (!parsed || typeof parsed !== "object" || !("token" in parsed) || typeof parsed.token !== "string") {
					throw new Error(`unexpected auth-broker token output: ${line}`);
				}
				return parsed.token;
			});
		const tokenPath = path.join(getConfigRootDir(), "auth-broker.token");
		const fileToken = (await fs.readFile(tokenPath, "utf8")).trim();

		expect(tokens).toHaveLength(runs);
		expect(new Set(tokens)).toEqual(new Set([fileToken]));
		expect(fileToken.length).toBeGreaterThan(20);
	});
});
