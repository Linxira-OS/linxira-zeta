import { afterEach, expect, it, mock, spyOn, vi } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Writable } from "node:stream";
import { TempDir } from "@linxiraos/pi-utils";
import { RpcFrameDecoder, RpcFrameEncoder } from "../src/modes/rpc/rpc-frame";
import { MAX_RPC_OUTPUT_SPOOL_BYTES, RPC_OUTPUT_CLOSE_STALL_MS, RpcOutputWriter } from "../src/modes/rpc/rpc-output";

afterEach(() => {
	mock.restore();
});

it("drains RPC command responses after stdin EOF while the real stdout pipe is backpressured", async () => {
	const child = Bun.spawn(
		[
			process.execPath,
			path.join(import.meta.dir, "../src/cli.ts"),
			"--mode",
			"rpc",
			"--no-extensions",
			"--no-skills",
			"--no-tools",
			"--no-session",
			"--provider",
			"anthropic",
			"--model",
			"claude-sonnet-4-5",
		],
		{
			cwd: import.meta.dir,
			env: { ...process.env, PI_NO_TITLE: "1" },
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const stderr = new Response(child.stderr).text();
	const reader = child.stdout.getReader();
	const chunks: Uint8Array[] = [];
	try {
		const ready = await reader.read();
		if (ready.done) throw new Error(`RPC exited before ready: ${await stderr}`);
		chunks.push(ready.value);
		for (let id = 0; id < 128; id++) {
			child.stdin.write(`${JSON.stringify({ type: "get_state", id: `${id}:${"x".repeat(32768)}` })}\n`);
		}
		await child.stdin.flush();
		child.stdin.end();
		await Bun.sleep(300);
		while (true) {
			const next = await reader.read();
			if (next.done) break;
			chunks.push(next.value);
		}
		const output = Buffer.concat(chunks).toString();
		const replies: { id: string; type: string; success?: boolean }[] = output
			.trimEnd()
			.split("\n")
			.map(line => JSON.parse(line));
		expect(replies.filter(reply => reply.type === "response").map(reply => reply.id.split(":")[0])).toEqual(
			Array.from({ length: 128 }, (_, id) => String(id)),
		);
		expect(await child.exited).toBe(0);
	} finally {
		reader.releaseLock();
		child.kill();
		await child.exited.catch(() => {});
		await stderr;
	}
}, 30_000);

it("delivers ordered v1 and chunked v2 frames through a slow sink before close completes", async () => {
	const chunks: Buffer[] = [];
	const sink = new Writable({
		highWaterMark: 1024,
		write(chunk, _encoding, callback) {
			chunks.push(Buffer.from(chunk));
			void Bun.sleep(1).then(() => callback());
		},
	});
	const errors: Error[] = [];
	const writer = new RpcOutputWriter(sink, error => errors.push(error));
	const encoder = new RpcFrameEncoder();
	const expected: object[] = [{ type: "ready" }, { type: "response", command: "negotiate_protocol", success: true }];
	for (const frame of expected) writer.write(encoder.encodeFrames(frame));
	encoder.setProtocolVersion(2);
	for (let id = 0; id < 32; id++) {
		const frame = { type: "response", id, data: `${id}:${"🌍".repeat(id === 4 ? 300_000 : 8192)}` };
		expected.push(frame);
		writer.write(encoder.encodeFrames(frame));
	}
	const final = { type: "agent_end", messages: [] };
	expected.push(final);
	writer.write(encoder.encodeFrames(final));
	await writer.close();
	const decoder = new RpcFrameDecoder();
	const actual = Buffer.concat(chunks)
		.toString()
		.trimEnd()
		.split("\n")
		.map(line => decoder.push(JSON.parse(line)))
		.filter(frame => frame !== undefined);
	expect(actual).toEqual(expected);
	expect(errors).toEqual([]);
});

it("fails promptly and removes spilled output when the reader disconnects", async () => {
	await using dir = await TempDir.create("@rpc-output-disconnect-");
	spyOn(TempDir, "createSync").mockReturnValue(dir);
	const sink = new Writable({ highWaterMark: 1, write() {} });
	const failure = Promise.withResolvers<Error>();
	const writer = new RpcOutputWriter(sink, failure.resolve);
	writer.write(["first\n", "pending\n"]);
	const closed = writer.close();
	sink.destroy(new Error("reader disconnected"));
	await expect(closed).rejects.toThrow("reader disconnected");
	expect((await failure.promise).message).toBe("reader disconnected");
	expect(await Bun.file(dir.join("output")).exists()).toBe(false);
});

it("reports disk exhaustion and removes the partial spool instead of silently dropping accepted output", async () => {
	await using dir = await TempDir.create("@rpc-output-enospc-");
	spyOn(TempDir, "createSync").mockReturnValue(dir);
	spyOn(fs, "writeSync").mockImplementation(() => {
		throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
	});
	const sink = new Writable({ highWaterMark: 1, write() {} });
	const failures: Error[] = [];
	const writer = new RpcOutputWriter(sink, error => failures.push(error));
	writer.write(["first\n", "pending\n"]);
	await expect(writer.close()).rejects.toThrow("disk full");
	expect(failures.map(error => error.message)).toEqual(["disk full"]);
	expect(await Bun.file(dir.join("output")).exists()).toBe(false);
	sink.destroy();
});

it("reports a truncated spool during delivery instead of completing a partial protocol stream", async () => {
	await using dir = await TempDir.create("@rpc-output-truncated-");
	spyOn(TempDir, "createSync").mockReturnValue(dir);
	let release: (() => void) | undefined;
	const sink = new Writable({
		highWaterMark: 1,
		write(_chunk, _encoding, callback) {
			release = callback;
		},
	});
	const failures: Error[] = [];
	const writer = new RpcOutputWriter(sink, error => failures.push(error));
	writer.write(["first\n", "pending\n"]);
	const closed = writer.close();
	fs.truncateSync(dir.join("output"), 0);
	release?.();
	await expect(closed).rejects.toThrow("spool ended before delivery completed");
	expect(failures.map(error => error.message)).toEqual(["RPC output spool ended before delivery completed"]);
	expect(await Bun.file(dir.join("output")).exists()).toBe(false);
	sink.destroy();
});

it("fails and removes the spool when backpressured output exceeds the spool cap", async () => {
	await using dir = await TempDir.create("@rpc-output-cap-");
	spyOn(TempDir, "createSync").mockReturnValue(dir);
	const sink = new Writable({ highWaterMark: 1, write() {} });
	const failures: Error[] = [];
	const writer = new RpcOutputWriter(sink, error => failures.push(error));
	writer.write(["first\n", "pending\n"]);
	const chunk = "x".repeat(1024 * 1024);
	const chunks = Math.ceil(MAX_RPC_OUTPUT_SPOOL_BYTES / chunk.length);
	for (let written = 0; written < chunks; written++) writer.write([chunk]);
	expect(failures).toHaveLength(1);
	expect(failures[0]!.message).toContain("spool exceeded");
	await expect(writer.close()).rejects.toThrow("spool exceeded");
	expect(await Bun.file(dir.join("output")).exists()).toBe(false);
	sink.destroy();
}, 30_000);

it("fails close after the stall timeout without write progress", async () => {
	await using dir = await TempDir.create("@rpc-output-stall-");
	spyOn(TempDir, "createSync").mockReturnValue(dir);
	const sink = new Writable({ highWaterMark: 1, write() {} });
	const failures: Error[] = [];
	const writer = new RpcOutputWriter(sink, error => failures.push(error));
	writer.write(["first\n", "pending\n"]);
	vi.useFakeTimers();
	try {
		const closed = writer.close().then(
			() => undefined,
			(error: unknown) => error as Error,
		);
		vi.advanceTimersByTime(RPC_OUTPUT_CLOSE_STALL_MS - 1);
		await Promise.resolve();
		expect(failures).toHaveLength(0);
		vi.advanceTimersByTime(1);
		const error = await closed;
		if (!(error instanceof Error)) throw new Error("expected close to reject");
		expect(error.message).toContain("no write progress");
		expect(failures.map(failure => failure.message)).toEqual([error.message]);
		expect(await Bun.file(dir.join("output")).exists()).toBe(false);
	} finally {
		vi.useRealTimers();
		sink.destroy();
	}
}, 30_000);

it("restarts the close stall timeout whenever a pending write completes", async () => {
	const callbacks: Array<(error?: Error | null) => void> = [];
	const sink = new Writable({ highWaterMark: 1024, write() {} });
	// Take over write() so both chunks stay pending without a real stream queue.
	sink.write = ((_chunk: unknown, encodingOrCallback: unknown, callback?: (error?: Error | null) => void) => {
		const done =
			typeof encodingOrCallback === "function" ? (encodingOrCallback as (error?: Error | null) => void) : callback;
		if (done) callbacks.push(done);
		return true;
	}) as typeof sink.write;
	const failures: Error[] = [];
	const writer = new RpcOutputWriter(sink, error => failures.push(error));
	writer.write(["first\n", "second\n"]);
	vi.useFakeTimers();
	try {
		const closed = writer.close();
		vi.advanceTimersByTime(RPC_OUTPUT_CLOSE_STALL_MS - 1_000);
		callbacks[0]!();
		expect(failures).toHaveLength(0);
		vi.advanceTimersByTime(RPC_OUTPUT_CLOSE_STALL_MS - 1_000);
		expect(failures).toHaveLength(0);
		callbacks[1]!();
		await closed;
		expect(failures).toHaveLength(0);
	} finally {
		vi.useRealTimers();
		sink.destroy();
	}
}, 30_000);
