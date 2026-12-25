#!/usr/bin/env bun
/**
 * Verify that a built npm CLI bundle emitted every split chunk its entry
 * chunks reference.
 *
 * A partial `bun install -g` / `npm install -g` can leave `dist/cli.js` in
 * place while `dist/chunks/<name>-<hash>.js` is missing; the launcher then
 * fails with `Cannot find module './<name>-<hash>.js'` until another update
 * replaces the tree. `bundleDist` runs this check on every staged build before
 * promotion, and the updater reuses the same checker on the installed dist.
 *
 * Usage: `bun scripts/check-dist-chunks.ts [dist-dir]`
 */
import * as path from "node:path";
import { checkDistChunks, formatDistChunksError } from "../src/cli/dist-chunks";

export { assertDistChunksComplete, checkDistChunks, formatDistChunksError } from "../src/cli/dist-chunks";

if (import.meta.main) {
	const distDir = path.resolve(process.argv[2] ?? path.join(import.meta.dir, "..", "dist"));
	const check = await checkDistChunks(distDir);
	if (check.missingEntries.length > 0 || check.missing.length > 0) {
		console.error(formatDistChunksError(check));
		process.exit(1);
	}
	console.log(
		`Verified split bundle at ${check.distDir}: ${check.checkedFiles.length} file(s), every referenced chunk exists.`,
	);
}
