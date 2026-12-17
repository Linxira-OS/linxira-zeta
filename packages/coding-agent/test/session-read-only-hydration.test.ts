import { describe, expect, it, spyOn } from "bun:test";
import * as path from "node:path";
import { BlobStore } from "@linxiraos/zeta/session/blob-store";
import type { CompactionEntry, FileEntry, SessionMessageEntry } from "@linxiraos/zeta/session/session-entries";
import { formatSessionHistoryMarkdown } from "@linxiraos/zeta/session/session-history-format";
import { loadSessionMessagesReadOnly, resolveBlobRefsInEntries } from "@linxiraos/zeta/session/session-loader";
import { TempDir } from "@linxiraos/pi-utils";
import * as snapcompact from "@linxiraos/zeta-compact";

const timestamp = new Date(0).toISOString();
const header = { type: "session", version: 3, id: "session", timestamp, cwd: "/tmp" };

function imageEntry(id: string, parentId: string | null, data: string): SessionMessageEntry {
	return {
		type: "message",
		id,
		parentId,
		timestamp,
		message: { role: "user", content: [{ type: "image", data, mimeType: "image/png" }], timestamp: 0 },
	};
}

describe("read-only session blob hydration", () => {
	it("hydrates every path message in a full-history transcript and preserves URL and missing-blob fallbacks", async () => {
		using dir = TempDir.createSync("@read-only-hydration-");
		const store = new BlobStore(path.join(dir.path(), "blobs"));
		const discarded = await store.put(Buffer.from("discarded"));
		const retained = await store.put(Buffer.from("retained"));
		const dataUrl = "data:image/png;base64,aW1hZ2U=";
		const url = await store.put(Buffer.from(dataUrl));
		const missing = `blob:sha256:${"0".repeat(64)}`;
		const visible = imageEntry("visible", "reset", retained.ref);
		if (visible.message.role !== "user") throw new Error("Expected user fixture");
		visible.message.providerPayload = {
			type: "openaiResponsesHistory",
			provider: "openai",
			items: [{ type: "message", role: "user", content: [{ type: "input_image", image_url: url.ref }] }],
		};
		const entries: FileEntry[] = [
			imageEntry("old", null, discarded.ref),
			{ type: "reset_boundary", id: "reset", parentId: "old", timestamp },
			imageEntry("sibling", "reset", discarded.ref),
			visible,
			imageEntry("missing", "visible", missing),
		];
		const file = path.join(dir.path(), "session.jsonl");
		await Bun.write(file, [header, ...entries].map(value => JSON.stringify(value)).join("\n"));
		const get = store.get.bind(store);
		const reads: string[] = [];
		const readSpy = spyOn(BlobStore.prototype, "get").mockImplementation(async hash => {
			reads.push(hash);
			return get(hash);
		});
		try {
			const messages = await loadSessionMessagesReadOnly(file);
			expect(reads.toSorted()).toEqual([discarded.hash, retained.hash, url.hash, "0".repeat(64)].toSorted());
			expect(messages).toHaveLength(3);
			expect(messages[0]).toMatchObject({
				content: [{ type: "image", data: Buffer.from("discarded").toString("base64") }],
			});
			expect(messages[1]).toMatchObject({
				content: [{ type: "image", data: Buffer.from("retained").toString("base64") }],
				providerPayload: { items: [{ content: [{ image_url: dataUrl }] }] },
			});
			expect(messages[2]).toMatchObject({ content: [{ type: "image", data: missing }] });
		} finally {
			readSpy.mockRestore();
		}
	});

	it("hydrates displayed pre-compaction images without eagerly reading archived snapcompact frames", async () => {
		using dir = TempDir.createSync("@read-only-compaction-");
		const store = new BlobStore(path.join(dir.path(), "blobs"));
		const displayed = await store.put(Buffer.from("archived"));
		const archivedFrame = await store.put(Buffer.from("archived-frame"));
		const compaction: CompactionEntry = {
			type: "compaction",
			id: "compact",
			parentId: "keep",
			timestamp,
			firstKeptEntryId: "keep",
			summary: "summary",
			tokensBefore: 1000,
			preserveData: {
				[snapcompact.PRESERVE_KEY]: {
					frames: [{ data: archivedFrame.ref, mimeType: "image/png", cols: 1, rows: 1, chars: 1 }],
					totalChars: 1,
					truncatedChars: 0,
					text: "archived source",
				},
			},
		};
		const file = path.join(dir.path(), "session.jsonl");
		await Bun.write(
			file,
			[
				header,
				imageEntry("old", null, displayed.ref),
				{
					type: "message",
					id: "keep",
					parentId: "old",
					timestamp,
					message: { role: "user", content: "keep", timestamp: 0 },
				},
				compaction,
			]
				.map(value => JSON.stringify(value))
				.join("\n"),
		);
		const get = store.get.bind(store);
		const reads: string[] = [];
		const readSpy = spyOn(BlobStore.prototype, "get").mockImplementation(async hash => {
			reads.push(hash);
			return get(hash);
		});
		try {
			const messages = await loadSessionMessagesReadOnly(file);
			expect(reads).toEqual([displayed.hash]);
			expect(reads).not.toContain(archivedFrame.hash);
			expect(messages).toHaveLength(3);
			expect(messages[0]).toMatchObject({
				role: "user",
				content: [{ type: "image", data: Buffer.from("archived").toString("base64") }],
			});
			expect(messages[1]).toMatchObject({ role: "user", content: "keep" });
			expect(messages[2]).toMatchObject({ role: "compactionSummary", summary: "summary" });
		} finally {
			readSpy.mockRestore();
		}
	});

	it("does not read images hidden in a remote-compaction replacement history", async () => {
		using dir = TempDir.createSync("@read-only-remote-compaction-");
		const store = new BlobStore(path.join(dir.path(), "blobs"));
		const hidden = await store.put(Buffer.from("data:image/png;base64,aGlkZGVu"));
		const generated = await store.put(Buffer.from("generated"));
		const compaction: CompactionEntry = {
			type: "compaction",
			id: "compact",
			parentId: "keep",
			timestamp,
			firstKeptEntryId: "keep",
			summary: "remote summary",
			tokensBefore: 1000,
			preserveData: {
				openaiRemoteCompaction: {
					provider: "openai-codex",
					replacementHistory: [
						{ type: "message", role: "user", content: [{ type: "input_image", image_url: hidden.ref }] },
						{ type: "image_generation_call", id: "ig_1", result: generated.ref },
					],
				},
			},
		};
		const file = path.join(dir.path(), "session.jsonl");
		await Bun.write(
			file,
			[
				header,
				{
					type: "message",
					id: "keep",
					parentId: null,
					timestamp,
					message: { role: "user", content: "keep", timestamp: 0 },
				},
				compaction,
			]
				.map(value => JSON.stringify(value))
				.join("\n"),
		);
		const get = store.get.bind(store);
		const reads: string[] = [];
		const readSpy = spyOn(BlobStore.prototype, "get").mockImplementation(async hash => {
			reads.push(hash);
			return get(hash);
		});
		try {
			const messages = await loadSessionMessagesReadOnly(file);
			expect(reads).toEqual([]);
			expect(messages.map(message => message.role)).toEqual(["user", "compactionSummary"]);
			expect(formatSessionHistoryMarkdown(messages)).toContain("[compaction] remote summary");
		} finally {
			readSpy.mockRestore();
		}
	});

	it("bounds simultaneous blob reads inside one large message", async () => {
		using dir = TempDir.createSync("@message-hydration-limit-");
		const store = new BlobStore(path.join(dir.path(), "blobs"));
		const blob = await store.put(Buffer.from("image"));
		const images = Array.from({ length: 48 }, () => ({
			type: "image" as const,
			data: blob.ref,
			mimeType: "image/png",
		}));
		const entry: SessionMessageEntry = {
			type: "message",
			id: "message",
			parentId: null,
			timestamp,
			message: { role: "user", content: images, timestamp: 0 },
		};
		const get = store.get.bind(store);
		let active = 0;
		let peak = 0;
		const readSpy = spyOn(store, "get").mockImplementation(async hash => {
			active++;
			peak = Math.max(peak, active);
			try {
				await Bun.sleep(1);
				return await get(hash);
			} finally {
				active--;
			}
		});
		try {
			await resolveBlobRefsInEntries([entry], store);
			expect(peak).toBeLessThanOrEqual(8);
			expect(images.map(image => image.data)).toEqual(Array(48).fill(Buffer.from("image").toString("base64")));
		} finally {
			readSpy.mockRestore();
		}
	});
});
