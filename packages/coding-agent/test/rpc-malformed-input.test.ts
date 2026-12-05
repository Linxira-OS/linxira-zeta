import { describe, expect, test } from "bun:test";
import { MAX_RPC_REASSEMBLED_BYTES } from "@linxiraos/zeta/modes/rpc/rpc-frame";
import { readRpcInputFrames } from "@linxiraos/zeta/modes/rpc/rpc-input";

/**
 * Regression test for issue #5194: a non-JSON stdin line crashed the whole RPC
 * process with an uncaught parse error escaping the frame loop. A malformed
 * line must instead be reported and the reader must keep yielding later frames.
 */
describe("RPC mode malformed stdin", () => {
	test("reports a bad line and keeps reading subsequent commands", async () => {
		const input = new Blob([
			"this is not json\n",
			`${JSON.stringify({ type: "get_state", id: "probe" })}\n`,
			`${JSON.stringify({ type: "get_messages_page", id: "page-probe", limit: 1 })}\n`,
		]).stream();
		const frames: unknown[] = [];
		const parseErrors: string[] = [];

		await readRpcInputFrames(
			input,
			frame => frames.push(frame),
			message => parseErrors.push(message),
		);

		expect(parseErrors).toHaveLength(1);
		expect(parseErrors[0]).toContain("Failed to parse command");
		expect(frames).toEqual([
			{ type: "get_state", id: "probe" },
			{ type: "get_messages_page", id: "page-probe", limit: 1 },
		]);
	});

	test("reports an oversized line and keeps reading the next command", async () => {
		const encoder = new TextEncoder();
		const oversized = new Uint8Array(MAX_RPC_REASSEMBLED_BYTES + 1).fill(0x61);
		const nextCommand = encoder.encode(`\n${JSON.stringify({ type: "get_state", id: "after" })}\n`);
		const input = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(oversized);
				controller.enqueue(nextCommand);
				controller.close();
			},
		});
		const frames: unknown[] = [];
		const parseErrors: string[] = [];

		await readRpcInputFrames(
			input,
			frame => frames.push(frame),
			message => parseErrors.push(message),
		);

		expect(parseErrors).toHaveLength(1);
		expect(parseErrors[0]).toContain("line too long");
		expect(frames).toEqual([{ type: "get_state", id: "after" }]);
	}, 30_000);

	test("reports invalid UTF-8 instead of decoding a corrupted command", async () => {
		const encoder = new TextEncoder();
		const input = new Blob([
			encoder.encode('{"type":"get_state","id":"'),
			new Uint8Array([0xff]),
			encoder.encode('"}\n'),
			encoder.encode(`${JSON.stringify({ type: "get_state", id: "after" })}\n`),
		]).stream();
		const frames: unknown[] = [];
		const parseErrors: string[] = [];

		await readRpcInputFrames(
			input,
			frame => frames.push(frame),
			message => parseErrors.push(message),
		);

		expect(parseErrors).toHaveLength(1);
		expect(parseErrors[0]).toContain("UTF-8");
		expect(frames).toEqual([{ type: "get_state", id: "after" }]);
	});
});
