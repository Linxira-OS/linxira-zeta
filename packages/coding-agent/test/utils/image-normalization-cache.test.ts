import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { getBundledModels } from "@linxiraos/pi-catalog/models";
import { memoryCacheStats, resetMemoryCaches } from "@linxiraos/pi-tui/memory-caches";
import { normalizeModelContextImages, resetImageNormalizationCaches } from "../../src/utils/image-loading";

// 1x1 red PNG seed, upscaled + re-encoded as WebP at test time so no binary
// fixture is checked in. Bun.Image sniffs format from bytes.
const RED_1X1_PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

const priorWebpEnv = Bun.env.ZETA_NO_WEBP;

beforeEach(() => {
	delete (Bun.env as Record<string, string | undefined>).ZETA_NO_WEBP;
});

afterEach(() => {
	if (priorWebpEnv === undefined) delete (Bun.env as Record<string, string | undefined>).ZETA_NO_WEBP;
	else Bun.env.ZETA_NO_WEBP = priorWebpEnv;
	resetMemoryCaches();
});

describe("image normalization cache reset", () => {
	it("releases normalized model-boundary image payloads", async () => {
		const [ollama] = getBundledModels("ollama-cloud");
		if (!ollama) throw new Error("Expected a bundled ollama-cloud model");
		const seed = Buffer.from(RED_1X1_PNG_BASE64, "base64");
		const webpBytes = await new Bun.Image(seed).resize(200, 200, { filter: "nearest" }).webp({ quality: 90 }).bytes();
		const webp = { type: "image" as const, data: Buffer.from(webpBytes).toBase64(), mimeType: "image/webp" };

		const normalized = await normalizeModelContextImages([webp], { model: ollama });
		expect(normalized).toHaveLength(1);
		expect(normalized![0]!.mimeType).not.toBe("image/webp");

		const cached = memoryCacheStats().find(cache => cache.name === "image-normalization");
		expect(cached).toBeDefined();
		expect(cached!.entries).toBeGreaterThan(0);
		expect(cached!.bytes).toBeGreaterThan(0);

		const released = resetImageNormalizationCaches();
		expect(released.entries).toBeGreaterThan(0);
		expect(released.bytes).toBeGreaterThan(0);
		const afterReset = memoryCacheStats().find(cache => cache.name === "image-normalization");
		expect(afterReset?.entries).toBe(0);
		expect(afterReset?.bytes).toBe(0);

		// Dropping derived payloads must not change the normalized result.
		const again = await normalizeModelContextImages([webp], { model: ollama });
		expect(again?.[0]?.mimeType).toBe(normalized![0]!.mimeType);
		expect(again?.[0]?.data).toBe(normalized![0]!.data);
	});
});
