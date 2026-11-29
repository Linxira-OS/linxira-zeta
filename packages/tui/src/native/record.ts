/**
 * Optional JSONL recorder for TSP traffic. `PI_TUI_TSP_RECORD` names a file;
 * every message this process sends or receives is appended with its wall-clock
 * time, direction, verb, parameters and body. It is intentionally opt-in and
 * write-through: a TSP failure can be compared with the terminal's snapshot
 * without guessing which side dropped a message.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { RawTspMessage } from "./apc";

const MAX_BODY = 64 * 1024;

export interface TspRecord {
	readonly ts: string;
	readonly dir: "send" | "recv";
	readonly verb: string;
	readonly params: Readonly<Record<string, string>>;
	readonly body: string;
	readonly truncated?: true;
}

export interface TspRecorder {
	record(dir: TspRecord["dir"], message: RawTspMessage): void;
	close(): void;
}

/** Build the recorder named by `PI_TUI_TSP_RECORD`; null when it is unset. */
export function createTspRecorder(file = process.env.PI_TUI_TSP_RECORD): TspRecorder | null {
	if (!file) return null;
	fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
	const fd = fs.openSync(file, "a");
	let closed = false;
	return {
		record(dir, message) {
			const body = message.body.length > MAX_BODY ? message.body.slice(0, MAX_BODY) : message.body;
			const entry: TspRecord = {
				ts: new Date().toISOString(),
				dir,
				verb: message.verb,
				params: message.params,
				body,
				...(body.length === message.body.length ? {} : { truncated: true }),
			};
			fs.writeSync(fd, `${JSON.stringify(entry)}\n`);
		},
		close() {
			if (closed) return;
			closed = true;
			fs.closeSync(fd);
		},
	};
}
