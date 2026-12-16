import { describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createModelManager } from "@linxiraos/pi-catalog/model-manager";
import { getBundledModels } from "@linxiraos/pi-catalog/models";
import { minimaxModelManagerOptions } from "@linxiraos/pi-catalog/provider-models/openai-compat";
import type { FetchImpl } from "@linxiraos/pi-catalog/types";

describe("MiniMax media catalog", () => {
	test("static media seeds merge with bundled chat models offline", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pi-catalog-minimax-"));
		try {
			const bundledIds = getBundledModels("minimax").map(model => model.id);
			const { models } = await createModelManager({
				...minimaxModelManagerOptions(),
				cacheDbPath: path.join(dir, "models.db"),
			}).refresh("offline");
			const byId = new Map(models.map(model => [model.id, model]));
			for (const id of bundledIds) expect(byId.has(id)).toBe(true);
			expect(byId.get("speech-2.8-hd")).toMatchObject({
				kind: "tts",
				api: "minimax-speech",
				baseUrl: "https://api.minimax.io",
			});
			expect(byId.get("MiniMax-H3")).toMatchObject({
				kind: "video",
				api: "minimax-video",
				baseUrl: "https://api.minimax.io",
			});
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	test("dynamic /v1/models discovery yields chat rows plus media seeds", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pi-catalog-minimax-live-"));
		try {
			const calls: string[] = [];
			const fetch: FetchImpl = async (input, init) => {
				calls.push(String(input));
				expect(new Headers(init?.headers).get("authorization")).toBe("Bearer mm-test");
				return Response.json({
					object: "list",
					data: [
						{ id: "MiniMax-M4", object: "model" },
						{ id: "MiniMax-M4-Highspeed", object: "model" },
					],
				});
			};
			const options = minimaxModelManagerOptions({ apiKey: "mm-test", fetch });
			const { models } = await createModelManager({
				...options,
				cacheDbPath: path.join(dir, "models.db"),
			}).refresh("online");
			expect(calls).toEqual(["https://api.minimax.io/v1/models"]);
			const byId = new Map(models.map(model => [model.id, model]));
			expect(byId.get("MiniMax-M4")).toMatchObject({
				api: "anthropic-messages",
				baseUrl: "https://api.minimax.io/anthropic",
			});
			expect(byId.get("MiniMax-M4-Highspeed")).toBeDefined();
			expect(byId.get("speech-2.8-hd")).toMatchObject({ kind: "tts", api: "minimax-speech" });
			expect(byId.get("speech-2.8-turbo")).toMatchObject({ kind: "tts", api: "minimax-speech" });
			expect(byId.get("MiniMax-H3")).toMatchObject({ kind: "video", api: "minimax-video" });
			expect(byId.get("MiniMax-H3-Highspeed")).toMatchObject({ kind: "video", api: "minimax-video" });
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	test("uses a custom discovery root derived from an /anthropic base URL", async () => {
		const calls: string[] = [];
		const fetch: FetchImpl = async input => {
			calls.push(String(input));
			return Response.json({ data: [] });
		};
		await minimaxModelManagerOptions({
			apiKey: "mm-test",
			baseUrl: "https://api.minimaxi.com/anthropic",
			fetch,
		}).fetchDynamicModels?.();
		expect(calls).toEqual(["https://api.minimaxi.com/v1/models"]);
	});
});
