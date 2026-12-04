/**
 * Bounded TUI memory soak against the current render stack.
 *
 * Scripted long session: large Markdown documents (with code fences and
 * mermaid diagrams) render through `renderMarkdownFrame` at a cycling width
 * while every block's bytes also enter the bounded native blob registry.
 * Samples process RSS/heap and — on Windows only — the system commit charge,
 * because the v18 crashes died at the commit limit
 * (`ERROR_COMMITMENT_LIMIT`, os error 1455), not at an RSS ceiling.
 *
 * The render path fills the same bounded caches a live TUI fills (Markdown
 * blocks/lexer/mermaid, highlighted rows). Every `--shed-ms` the harness runs
 * the real memory-shed cache reset (`resetMemoryCaches`) and records what it
 * released; `--blob-budget-mib` pins the blob registry budget so its eviction
 * is exercised too. The result reports retained cache/blob bytes after the
 * final GC, which is the number that must stay bounded.
 *
 * The harness has no built-in threshold. Run it once on the runner class you
 * intend to gate, record the measured peak, then pass
 * `--max-rss-growth-mib=<measured + headroom>`. Without that flag the run is
 * report-only (`enforced: false`) and always exits 0 — a guessed budget in CI
 * would be noise, not a guard.
 *
 * Usage:
 *   bun scripts/memory-soak.ts --seconds=180
 *   bun scripts/memory-soak.ts --seconds=180 --max-rss-growth-mib=96 --out=temp/memory-soak.json
 *
 * Windows commit sampling shells out once per commit interval (default 5 s):
 *   (Get-Counter '\Memory\Committed Bytes').CounterSamples[0].CookedValue
 * It is skipped on every other platform and when PowerShell is unavailable.
 * The query runs asynchronously with at most one probe in flight, so rendering
 * and sampling continue while PowerShell starts. It has a 10 s budget:
 * PowerShell cold start plus Get-Counter measured 8.1 s on a loaded host, while
 * a timeout or unusable output is recorded as "no commit value" rather than
 * zero.
 *
 * This is not a unit test: it allocates tens of MB and runs for minutes.
 * `scripts/memory-soak.test.ts` covers only the pure helpers in
 * `scripts/memory-soak-core.ts`.
 */

import {
	blobRegistryStats,
	clearBlobRegistry,
	configureBlobRegistry,
	DEFAULT_BLOB_REGISTRY_MAX_BYTES,
	registerBlob,
} from "@linxiraos/pi-tui/native/blobs";
import { type MemoryCacheRelease, memoryCacheStats, resetMemoryCaches } from "@linxiraos/pi-tui/memory-caches";
import { renderMarkdownFrame } from "@linxiraos/pi-tui/text/markdown/render";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import {
	CommitChargeSampler,
	type MemorySampleSnapshot,
	type SoakSummary,
	readWindowsCommitBytes,
	sampleProcessMemory,
	summarizeSamples,
} from "./memory-soak-core";

export interface SoakOptions {
	durationMs: number;
	sampleIntervalMs: number;
	commitIntervalMs: number;
	/** How often to run the real memory-shed cache reset; 0 disables shedding. */
	shedIntervalMs: number;
	widths: readonly number[];
	maxBlocks: number;
	maxRssGrowthMiB?: number;
	forceGc: boolean;
	/** Native blob registry budget in bytes (default {@link DEFAULT_BLOB_REGISTRY_MAX_BYTES}). */
	blobBudgetBytes: number;
	platform?: NodeJS.Platform;
}

export interface SoakResult {
	samples: MemorySampleSnapshot[];
	summary: SoakSummary;
	workload: { blocks: number; renders: number; sheds: number };
	/** Aggregate of every real cache reset performed during the run. */
	shed: { entries: number; bytes: number };
	/** Caches retained after the final GC (their bounded steady state). */
	caches: MemoryCacheRelease[];
	/** Blob registry retained after the final GC. */
	blobs: { entries: number; bytes: number; maxBytes: number };
}

function parseNumberFlag(argv: readonly string[], name: string, fallback: number): number {
	const prefix = `--${name}=`;
	for (const arg of argv) {
		if (!arg.startsWith(prefix)) continue;
		const value = Number(arg.slice(prefix.length));
		return Number.isFinite(value) ? value : fallback;
	}
	return fallback;
}

function parseStringFlag(argv: readonly string[], name: string): string | undefined {
	const prefix = `--${name}=`;
	for (const arg of argv) if (arg.startsWith(prefix)) return arg.slice(prefix.length);
	return undefined;
}

/** A Markdown document with a code fence and, every so often, a mermaid diagram. */
function soakDocument(index: number, width: number): string {
	const language = index % 2 === 0 ? "ts" : "json";
	const code =
		language === "ts"
			? Array.from({ length: 24 }, (_, line) => `const value${line} = "soak ${index}:${line}";`).join("\n")
			: JSON.stringify(
					Array.from({ length: 24 }, (_, line) => ({ index, line, text: "soak tool output payload ".repeat(8) })),
					null,
					2,
				);
	const paragraphs = Array.from(
		{ length: 40 },
		(_, paragraph) =>
			`## Block ${index} paragraph ${paragraph}\n\n${"soak markdown payload ".repeat(60)}` +
			(paragraph === 3 ? `\n\n\`\`\`${language}\n${code}\n\`\`\`` : ""),
	).join("\n\n");
	// Rendering a mermaid diagram is expensive; exercise that cache, not the CPU
	// limit, on a sparse cadence.
	const mermaid =
		index % 32 === 0
			? `\n\n\`\`\`mermaid\ngraph TD\n  A[block ${index}] --> B[width ${width}]\n  B --> C[done]\n\`\`\``
			: "";
	return `${paragraphs}${mermaid}`;
}

/** Run for `durationMs`, rendering and shedding until the deadline. Returns samples and counters. */
export async function runSoak(options: SoakOptions): Promise<SoakResult> {
	const theme = loadThemeSync("dark");
	const platform = options.platform ?? process.platform;
	const samples: MemorySampleSnapshot[] = [];
	const startedAt = Bun.nanoseconds();
	configureBlobRegistry({ maxBytes: options.blobBudgetBytes });
	clearBlobRegistry();
	resetMemoryCaches();

	let blocks = 0;
	let renders = 0;
	let sheds = 0;
	let shedEntries = 0;
	let shedBytes = 0;
	let nextSampleAt = 0;
	let nextCommitAt = 0;
	let nextShedAt = options.shedIntervalMs;
	let nextYieldAt = 0;
	const commitSampler =
		platform === "win32" ? new CommitChargeSampler(() => readWindowsCommitBytes(platform)) : undefined;

	const maybeSample = (force = false): void => {
		const elapsed = (Bun.nanoseconds() - startedAt) / 1_000_000;
		if (!force && elapsed < nextSampleAt) return;
		nextSampleAt = elapsed + options.sampleIntervalMs;
		if (commitSampler && (force || elapsed >= nextCommitAt)) {
			nextCommitAt = elapsed + options.commitIntervalMs;
			commitSampler.sample();
		}
		samples.push(sampleProcessMemory((Bun.nanoseconds() - startedAt) / 1_000_000, commitSampler?.bytes));
	};

	const shed = (): void => {
		for (const released of resetMemoryCaches()) {
			shedEntries += released.entries;
			shedBytes += released.bytes;
		}
		sheds++;
	};

	maybeSample(true);
	for (;;) {
		const elapsed = (Bun.nanoseconds() - startedAt) / 1_000_000;
		if (elapsed >= options.durationMs) break;
		const width = options.widths[renders % options.widths.length]!;
		const source = soakDocument(blocks, width);
		// Alternate streaming and settled renders: streaming populates the
		// settled-head cache, a full render populates per-block rows.
		const stream = renders % 2 === 1;
		renderMarkdownFrame(source, width, { theme, stream });
		renders++;

		registerBlob(new TextEncoder().encode(`${blocks}:${renders}:${"soak blob payload ".repeat(512)}`), "text/plain");
		if (blocks < options.maxBlocks) blocks++;

		if (options.shedIntervalMs > 0 && elapsed >= nextShedAt) {
			nextShedAt = elapsed + options.shedIntervalMs;
			shed();
		}
		if (options.forceGc) Bun.gc(true);
		maybeSample();

		// Yield only while a commit probe is pending so its IO can finish without
		// stalling the render loop; rendering and samples keep running.
		const afterRender = (Bun.nanoseconds() - startedAt) / 1_000_000;
		if (commitSampler?.pending && afterRender >= nextYieldAt) {
			nextYieldAt = afterRender + 100;
			await Bun.sleep(0);
		}
	}

	Bun.gc(true);
	Bun.gc(true);
	maybeSample(true);
	return {
		samples,
		summary: summarizeSamples(samples, { maxRssGrowthMiB: options.maxRssGrowthMiB }),
		workload: { blocks, renders, sheds },
		shed: { entries: shedEntries, bytes: shedBytes },
		caches: memoryCacheStats(),
		blobs: blobRegistryStats(),
	};
}

if (import.meta.main) {
	const argv = Bun.argv.slice(2);
	const requestedGrowth = parseNumberFlag(argv, "max-rss-growth-mib", Number.NaN);
	const requestedBlobBudget = parseNumberFlag(argv, "blob-budget-mib", Number.NaN);
	const options: SoakOptions = {
		durationMs: Math.min(Math.max(parseNumberFlag(argv, "seconds", 180), 5), 600) * 1000,
		sampleIntervalMs: Math.max(parseNumberFlag(argv, "sample-ms", 500), 50),
		commitIntervalMs: Math.max(parseNumberFlag(argv, "commit-ms", 5000), 500),
		shedIntervalMs: Math.max(parseNumberFlag(argv, "shed-ms", 15_000), 0),
		widths: [80, 120, 60, 160, 100],
		maxBlocks: Math.max(parseNumberFlag(argv, "blocks", 5000), 1),
		maxRssGrowthMiB: Number.isFinite(requestedGrowth) ? requestedGrowth : undefined,
		forceGc: argv.includes("--gc"),
		blobBudgetBytes: Number.isFinite(requestedBlobBudget)
			? Math.max(1, Math.floor(requestedBlobBudget * 1024 * 1024))
			: DEFAULT_BLOB_REGISTRY_MAX_BYTES,
	};
	const { samples, summary, workload, shed, caches, blobs } = await runSoak(options);
	const peakSample = samples.reduce((peak, sample) => (sample.rssBytes > peak.rssBytes ? sample : peak), samples[0]!);
	const output = {
		enforced: summary.exceeded !== null,
		options,
		workload,
		summary,
		shed,
		caches,
		blobs,
		peakSample,
		samples,
	};
	const json = JSON.stringify(output, null, 2);
	const out = parseStringFlag(argv, "out");
	if (out) await Bun.write(out, `${json}\n`);
	else console.log(json);
	if (summary.exceeded === true) process.exitCode = 1;
}
