import { afterEach, describe, expect, it } from "bun:test";
import {
	blobRegistryStats,
	clearBlobRegistry,
	configureBlobRegistry,
	DEFAULT_BLOB_REGISTRY_MAX_BYTES,
	getBlob,
	registerBlob,
	releaseBlob,
	releaseBlobs,
	resetBlobRegistryBudget,
} from "../../src/native/blobs";

function bytes(size: number, fill: number): Uint8Array {
	return new Uint8Array(size).fill(fill);
}

afterEach(() => {
	clearBlobRegistry();
	resetBlobRegistryBudget();
});

describe("native blob registry budget", () => {
	it("evicts the least-recently-used blob when the byte budget is exceeded", () => {
		configureBlobRegistry({ maxBytes: 10 });
		const a = registerBlob(bytes(4, 1), "image/png");
		const b = registerBlob(bytes(4, 2), "image/png");
		// Paint `a` before registering `c`: `b` is now the least recently used.
		expect(getBlob(a)).toBeDefined();
		const c = registerBlob(bytes(4, 3), "image/png");
		expect(getBlob(b)).toBeUndefined();
		expect(getBlob(a)).toBeDefined();
		expect(getBlob(c)).toBeDefined();
		expect(blobRegistryStats()).toEqual({ entries: 2, bytes: 8, maxBytes: 10 });
	});

	it("treats re-registration as a use, without double-counting bytes", () => {
		configureBlobRegistry({ maxBytes: 8 });
		const a = registerBlob(bytes(4, 1), "image/png");
		const idAgain = registerBlob(bytes(4, 1), "image/png");
		expect(idAgain).toBe(a);
		expect(blobRegistryStats()).toEqual({ entries: 1, bytes: 4, maxBytes: 8 });
	});

	it("keeps one over-budget blob until a newer registration evicts it", () => {
		configureBlobRegistry({ maxBytes: 4 });
		const big = registerBlob(bytes(8, 9), "image/png");
		expect(getBlob(big)).toBeDefined();
		expect(blobRegistryStats().entries).toBe(1);
		const small = registerBlob(bytes(2, 7), "image/png");
		expect(getBlob(big)).toBeUndefined();
		expect(getBlob(small)).toBeDefined();
		expect(blobRegistryStats()).toEqual({ entries: 1, bytes: 2, maxBytes: 4 });
	});

	it("release drops bytes and a later registration restores the same content address", () => {
		const id = registerBlob(bytes(16, 5), "image/jpeg");
		expect(getBlob(id)?.mime).toBe("image/jpeg");
		releaseBlob(id);
		expect(getBlob(id)).toBeUndefined();
		expect(blobRegistryStats()).toEqual({ entries: 0, bytes: 0, maxBytes: DEFAULT_BLOB_REGISTRY_MAX_BYTES });
		// Releasing an unknown id is a no-op, exactly like a terminal that never
		// asked for the blob.
		expect(() => releaseBlob(id)).not.toThrow();
		const restored = registerBlob(bytes(16, 5), "image/jpeg");
		expect(restored).toBe(id);
		expect(getBlob(restored)).toBeDefined();
	});

	it("releases a batch and ignores unknown ids", () => {
		const a = registerBlob(bytes(2, 1), "image/png");
		const b = registerBlob(bytes(2, 2), "image/png");
		expect(releaseBlobs([a, "missing", b])).toBe(2);
		expect(blobRegistryStats()).toEqual({ entries: 0, bytes: 0, maxBytes: DEFAULT_BLOB_REGISTRY_MAX_BYTES });
	});

	it("a lowered budget evicts immediately", () => {
		const a = registerBlob(bytes(4, 1), "image/png");
		const b = registerBlob(bytes(4, 2), "image/png");
		expect(configureBlobRegistry({ maxBytes: 5 })).toBe(1);
		// `b` was most recent; `a` is the eviction.
		expect(getBlob(a)).toBeUndefined();
		expect(getBlob(b)).toBeDefined();
	});
});
