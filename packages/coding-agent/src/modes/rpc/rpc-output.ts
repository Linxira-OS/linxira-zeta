import * as fs from "node:fs";
import type { Writable } from "node:stream";
import { logger, TempDir, toError } from "@linxiraos/pi-utils";
import type { BunFile } from "bun";

const READ_BYTES = 64 * 1024;

/** Maximum undelivered bytes kept in the spool while the sink applies backpressure. */
export const MAX_RPC_OUTPUT_SPOOL_BYTES = 128 * 1024 * 1024;
/** How long {@link RpcOutputWriter.close} waits without write progress before failing. */
export const RPC_OUTPUT_CLOSE_STALL_MS = 30_000;

interface Spool {
	dir: TempDir;
	file: BunFile;
	fd: number;
	read: number;
	written: number;
}

/** Synchronous event producers spill to disk while the RPC reader applies backpressure. */
export class RpcOutputWriter {
	#spool: Spool | undefined;
	#blocked = false;
	#pumping = false;
	#pendingWrites = 0;
	#failure: Error | undefined;
	#closing = false;
	#stallTimer: NodeJS.Timeout | undefined;
	#completion: { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } | undefined;

	constructor(
		private readonly sink: Writable,
		private readonly onFailure: (error: Error) => void,
	) {
		sink.on("drain", this.#onDrain);
		sink.on("error", this.#onError);
		sink.on("close", this.#onClose);
		process.once("exit", this.#onExit);
	}

	write(frames: Iterable<string>): void {
		if (this.#failure || this.#closing) return;
		try {
			for (const line of frames) {
				if (this.#blocked || this.#pumping || this.#spool) this.#append(line);
				else this.#write(line);
			}
		} catch (error) {
			this.#fail(error);
		}
	}

	async close(): Promise<void> {
		this.#closing = true;
		try {
			if (this.#failure) throw this.#failure;
			if (this.#pendingWrites || this.#spool || this.#pumping) {
				this.#completion ??= Promise.withResolvers<void>();
				this.#armStallTimer();
				await this.#completion.promise;
			}
		} finally {
			this.#clearStallTimer();
			this.sink.off("drain", this.#onDrain);
			this.sink.off("error", this.#onError);
			this.sink.off("close", this.#onClose);
			process.off("exit", this.#onExit);
		}
	}

	#write(bytes: string | Uint8Array): void {
		this.#pendingWrites++;
		this.#blocked = !this.sink.write(bytes, error => {
			this.#pendingWrites--;
			if (error) {
				this.#fail(error);
			} else {
				this.#settle();
				this.#noteProgress();
			}
		});
	}

	#append(line: string): void {
		const undelivered = this.#spool ? this.#spool.written - this.#spool.read : 0;
		if (undelivered + Buffer.byteLength(line) > MAX_RPC_OUTPUT_SPOOL_BYTES) {
			throw new Error(`RPC output spool exceeded ${MAX_RPC_OUTPUT_SPOOL_BYTES} bytes`);
		}
		const bytes = Buffer.from(line);
		if (!this.#spool) {
			const dir = TempDir.createSync("@zeta-rpc-output-");
			try {
				const file = dir.join("output");
				const handle = Bun.file(file);
				const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
				this.#spool = { dir, file: handle, fd, read: 0, written: 0 };
			} catch (error) {
				dir.removeSync();
				throw error;
			}
		}
		const spool = this.#spool;
		let offset = 0;
		// Event callbacks cannot await a disk write without retaining an unbounded queue.
		while (offset < bytes.length) {
			const written = fs.writeSync(spool.fd, bytes, offset, bytes.length - offset, spool.written);
			if (written === 0) throw new Error("RPC output spool write made no progress");
			offset += written;
			spool.written += written;
		}
	}

	#onDrain = (): void => {
		this.#blocked = false;
		void this.#pump();
	};

	#armStallTimer(): void {
		this.#clearStallTimer();
		this.#stallTimer = setTimeout(() => {
			this.#stallTimer = undefined;
			this.#fail(new Error(`RPC output delivery made no write progress for ${RPC_OUTPUT_CLOSE_STALL_MS}ms`));
		}, RPC_OUTPUT_CLOSE_STALL_MS);
	}

	#clearStallTimer(): void {
		if (this.#stallTimer === undefined) return;
		clearTimeout(this.#stallTimer);
		this.#stallTimer = undefined;
	}

	#noteProgress(): void {
		if (!this.#closing || this.#failure) return;
		if (!this.#pendingWrites && !this.#spool && !this.#pumping) return;
		this.#armStallTimer();
	}

	#onError = (error: Error): void => this.#fail(error);
	#onClose = (): void => this.#fail(new Error("RPC output closed before delivery completed"));
	#onExit = (): void => {
		try {
			this.#removeSpool();
		} catch (error) {
			logger.warn("RPC output spool cleanup failed", { error: String(error) });
		}
	};

	async #pump(): Promise<void> {
		if (this.#pumping || this.#failure) return;
		this.#pumping = true;
		try {
			while (this.#spool && !this.#blocked && !this.#failure) {
				const spool = this.#spool;
				const end = Math.min(spool.written, spool.read + READ_BYTES);
				const bytes = await spool.file.slice(spool.read, end).bytes();
				if (this.#failure) break;
				if (bytes.length !== end - spool.read) throw new Error("RPC output spool ended before delivery completed");
				spool.read = end;
				this.#write(bytes);
				if (spool.read === spool.written) this.#removeSpool();
			}
		} catch (error) {
			this.#fail(error);
		} finally {
			this.#pumping = false;
			this.#settle();
		}
	}

	#removeSpool(): void {
		const spool = this.#spool;
		if (!spool) return;
		this.#spool = undefined;
		try {
			fs.closeSync(spool.fd);
		} finally {
			spool.dir.removeSync();
		}
	}

	#settle(): void {
		if (!this.#pendingWrites && !this.#spool && !this.#pumping && !this.#failure) {
			this.#clearStallTimer();
			this.#completion?.resolve();
		}
	}

	#fail(error: unknown): void {
		if (this.#failure) return;
		this.#failure = toError(error);
		this.#clearStallTimer();
		try {
			this.#removeSpool();
		} catch (cleanupError) {
			this.#failure = new AggregateError(
				[this.#failure, cleanupError],
				"RPC output failed and spool cleanup failed",
			);
		}
		this.#completion?.reject(this.#failure);
		process.off("exit", this.#onExit);
		this.onFailure(this.#failure);
	}
}
