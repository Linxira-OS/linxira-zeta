#!/usr/bin/env bun
/**
 * `zeta` bin entry: always a standalone local process, never a backend client.
 *
 * The npm shim runs `bun .../dist/cli-standalone.js`, so `process.argv[1]` no
 * longer names the bin. Bind the invocation name here instead of guessing it
 * from the bundle path, and mark the import so `cli.ts` does not boot a second
 * entry when its module-level guard sees a worker thread.
 */
import { standaloneEntryGlobal } from "./cli/standalone-entry";

standaloneEntryGlobal().__zetaStandaloneEntry = true;
// Static import evaluates `cli.ts` before the marker above; the dynamic import
// is the reason this module exists.
const { runCliEntry } = await import("./cli");
runCliEntry(process.argv.slice(2), "zeta");
