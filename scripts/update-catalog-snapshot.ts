#!/usr/bin/env bun
/**
 * Refresh the pinned models.dev snapshot used by `gen:models` and no-network
 * discovery. The snapshot is data, not a runtime download: update it explicitly,
 * review the generated catalog diff, and commit both. `--check` fetches the live
 * snapshot, compares its decompressed payload, and exits 1 on drift.
 */
import * as fs from "node:fs";
import * as path from "node:path";

const url = "https://catalog.stencil.so/models.json.zstd";
const target = path.resolve(import.meta.dir, "../packages/catalog/src/provider-models/catalog-snapshot.json.zst");
const check = process.argv.includes("--check");

const response = await fetch(url, { headers: { Accept: "application/zstd, application/json" } });
if (!response.ok) throw new Error(`catalog fetch failed: HTTP ${response.status}`);
const live = new Uint8Array(await response.arrayBuffer());
let parsed: unknown;
try {
	const text = new TextDecoder().decode(Bun.zstdDecompressSync(live));
	parsed = JSON.parse(text);
} catch (error) {
	throw new Error(`catalog body is not zstd JSON: ${String(error)}`);
}
if (!parsed || typeof parsed !== "object" || !("openai" in parsed) || !("anthropic" in parsed)) {
	throw new Error("catalog body is missing required provider roots");
}

if (check) {
	const current = new Uint8Array(await Bun.file(target).arrayBuffer());
	const currentJson = JSON.stringify(JSON.parse(new TextDecoder().decode(Bun.zstdDecompressSync(current))));
	const liveJson = JSON.stringify(parsed);
	if (currentJson !== liveJson) {
		console.error(`catalog snapshot is stale: ${target}`);
		process.exit(1);
	}
	console.log(`catalog snapshot is current: ${target}`);
	process.exit(0);
}

const temp = `${target}.${process.pid}.tmp`;
await Bun.write(temp, live);
await fs.promises.rename(temp, target);
console.log(`updated ${target} (${live.byteLength} bytes)`);
console.log("run `bun packages/catalog/scripts/generate-models.ts --provider <id>` and review the generated slice");
