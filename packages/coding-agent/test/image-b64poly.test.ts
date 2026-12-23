import { describe, expect, it } from "bun:test";
import * as path from "node:path";

const PACKAGE_DIR = path.join(import.meta.dir, "..");

async function runProbe(script: string): Promise<Record<string, unknown>> {
	const proc = Bun.spawn([process.execPath, "-e", script], {
		cwd: PACKAGE_DIR,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	expect(stderr).toBe("");
	expect(exitCode).toBe(0);
	return JSON.parse(stdout) as Record<string, unknown>;
}

describe("Buffer.toBase64 polyfill", () => {
	it("does not overwrite an existing implementation when @linxiraos/zeta is imported", async () => {
		const result = await runProbe(`
			const custom = function () { return "custom-base64"; };
			Buffer.prototype.toBase64 = custom;
			await import("@linxiraos/zeta");
			console.log(JSON.stringify({
				preserved: Buffer.prototype.toBase64 === custom,
				value: Buffer.from("Hello, world!").toBase64(),
			}));
		`);

		expect(result).toEqual({ preserved: true, value: "custom-base64" });
	});

	it("installs a working fallback when the implementation is absent", async () => {
		const result = await runProbe(`
			Buffer.prototype.toBase64 = undefined;
			await import("@linxiraos/zeta/utils/image-resize");
			console.log(JSON.stringify({
				type: typeof Buffer.prototype.toBase64,
				value: Buffer.from("Hello, world!").toBase64(),
				view: Buffer.from("xxHello, world!yy").subarray(2, -2).toBase64(),
			}));
		`);

		expect(result).toEqual({
			type: "function",
			value: "SGVsbG8sIHdvcmxkIQ==",
			view: "SGVsbG8sIHdvcmxkIQ==",
		});
	});
});
