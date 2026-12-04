/**
 * Content-addressed blobs (image bytes) shared by both backends.
 *
 * A program registers bytes once and puts the returned id (the sha256 hex of
 * the bytes, as Tern names blobs) in an `image` node's `blob` prop or an
 * editor decoration. The native backend uploads each blob a terminal does not
 * hold before or alongside the frame that first references it; the terminal
 * backend reads the bytes back by id.
 *
 * The registry is a byte-budgeted LRU, not a process-lifetime map: transcript,
 * tool-result, composer and figure images would otherwise pin every image the
 * process ever drew. `getBlob` (paint, upload, link) refreshes an entry, so
 * images on screen survive while old ones are evicted. Eviction is only a
 * cache miss for a later paint — a caller that still holds `bytes` can
 * register them again — and a terminal that already received a blob keeps its
 * own copy, so releasing one never corrupts an in-flight frame.
 */

/** A registered blob. */
export interface BlobEntry {
	readonly bytes: Uint8Array;
	readonly mime: string;
}

/** Default budget for all registered image bytes: enough for a screenful of large images. */
export const DEFAULT_BLOB_REGISTRY_MAX_BYTES = 64 * 1024 * 1024;

interface StoredBlob {
	readonly bytes: Uint8Array;
	readonly mime: string;
	/** Monotonic use counter; the smallest value is evicted first. */
	used: number;
}

const registry = new Map<string, StoredBlob>();
let maxBytes = DEFAULT_BLOB_REGISTRY_MAX_BYTES;
let totalBytes = 0;
let useClock = 0;

function touch(id: string, blob: StoredBlob): void {
	blob.used = ++useClock;
	// Re-insert at the tail, the eviction order's newest position.
	registry.delete(id);
	registry.set(id, blob);
}

function evictToBudget(keep?: string): void {
	if (totalBytes <= maxBytes) return;
	for (const [id, blob] of registry) {
		if (totalBytes <= maxBytes) break;
		// The entry just registered is the one a caller is about to reference;
		// keep it even when it alone exceeds the budget (soft cap), evicting
		// everything older instead.
		if (id === keep) continue;
		registry.delete(id);
		totalBytes -= blob.bytes.byteLength;
	}
}

/** Register `bytes` and return their content address. Registering the same bytes again is a no-op (and refreshes it). */
export function registerBlob(bytes: Uint8Array, mime: string): string {
	const id = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
	const existing = registry.get(id);
	if (existing) {
		touch(id, existing);
		return id;
	}
	const blob: StoredBlob = { bytes, mime, used: ++useClock };
	registry.set(id, blob);
	totalBytes += bytes.byteLength;
	evictToBudget(id);
	return id;
}

/** The bytes registered under `id`, if any. Looking a blob up refreshes its eviction order. */
export function getBlob(id: string): BlobEntry | undefined {
	const blob = registry.get(id);
	if (!blob) return undefined;
	touch(id, blob);
	return blob;
}

/** Forget the bytes of `id` (a terminal that loses the blob can no longer get it back). */
export function releaseBlob(id: string): void {
	const blob = registry.get(id);
	if (!blob) return;
	registry.delete(id);
	totalBytes -= blob.bytes.byteLength;
}

/** Forget several blobs (a dropped transcript image batch). Unknown ids are ignored. */
export function releaseBlobs(ids: Iterable<string>): number {
	let released = 0;
	for (const id of ids) {
		const before = registry.size;
		releaseBlob(id);
		if (registry.size !== before) released++;
	}
	return released;
}

/** Current registry accounting, for soak measurements and tests. */
export function blobRegistryStats(): { entries: number; bytes: number; maxBytes: number } {
	return { entries: registry.size, bytes: totalBytes, maxBytes };
}

/**
 * Change the byte budget. Evicts least-recently-used entries immediately.
 * Returns the number of entries dropped. A single blob larger than the budget
 * stays (the one just registered) until something newer evicts it.
 */
export function configureBlobRegistry(options: { maxBytes: number }): number {
	if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1) {
		throw new RangeError("Blob registry maxBytes must be a positive integer");
	}
	maxBytes = options.maxBytes;
	const before = registry.size;
	evictToBudget();
	return before - registry.size;
}

/** Drop every registered blob (process teardown, tests). */
export function clearBlobRegistry(): void {
	registry.clear();
	totalBytes = 0;
}

/** Restore the default byte budget (tests that configured a small one). */
export function resetBlobRegistryBudget(): void {
	maxBytes = DEFAULT_BLOB_REGISTRY_MAX_BYTES;
	evictToBudget();
}
