/** @jsxImportSource @linxiraos/pi-tui */
import { afterAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { AssistantMessage, ImageContent } from "@linxiraos/pi-ai";
import { setNativeRenderingForTest, signal } from "@linxiraos/pi-tui";
import { describeTree } from "@linxiraos/pi-tui/testing/corpus";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { AssistantMessageBlock, type ToolResultMedia } from "../../../../src/ui/transcript/messages/assistant-message";
import { single } from "./harness";

const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const png = (): ImageContent => ({ type: "image", data: PNG_1X1, mimeType: "image/png" });

interface Tree {
	readonly k: string;
	readonly p?: Record<string, unknown>;
	readonly c?: readonly Tree[];
	readonly key?: string;
}

const env = staticEnvironment(loadThemeSync("dark"));

function assistant(content: AssistantMessage["content"] = []): AssistantMessage {
	return {
		role: "assistant",
		content,
		usage: {
			input: 10,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 11,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		provider: "p",
		model: "m",
		api: "x",
		timestamp: 1_700_000_000_000,
	} as AssistantMessage;
}

/** The block for `media`, described as the native host sees it. */
function nativeTree(media: ReadonlyMap<string, ToolResultMedia>): Tree {
	const node = single(
		<AssistantMessageBlock
			model={{
				message: signal<AssistantMessage | undefined>(assistant()),
				toolResultMedia: signal(media),
				finalized: true,
				now: () => 0,
			}}
		/>,
	);
	setNativeRenderingForTest(true);
	try {
		return describeTree(node, env) as Tree;
	} finally {
		setNativeRenderingForTest(false);
	}
}

function find(tree: Tree | undefined, match: (node: Tree) => boolean): Tree | undefined {
	if (!tree) return undefined;
	if (match(tree)) return tree;
	for (const child of tree.c ?? []) {
		const found = find(child, match);
		if (found) return found;
	}
	return undefined;
}

function all(tree: Tree | undefined, match: (node: Tree) => boolean): Tree[] {
	if (!tree) return [];
	const found = match(tree) ? [tree] : [];
	for (const child of tree.c ?? []) found.push(...all(child, match));
	return found;
}

const reads = (tree: Tree) => find(tree, node => node.p?.role === "omp.reads");
const imagesRow = (tree: Tree) => find(tree, node => node.p?.role === "omp.reads.images");
const filesRow = (tree: Tree) => find(tree, node => node.p?.role === "omp.reads.files");
const items = (tree: Tree) => all(imagesRow(tree), node => node.p?.role === "omp.reads.item");
const thumbnails = (tree: Tree) => all(imagesRow(tree), node => node.p?.role === "omp.reads.image");
const textOf = (node: Tree): string => {
	const text = node.c?.find(child => child.k === "text");
	return typeof text?.p?.text === "string" ? text.p.text : "";
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-read-gallery-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("read gallery", () => {
	test("one wrapping row, a foot name per picture, a full peek, and one picture per path", () => {
		const media = new Map<string, ToolResultMedia>([
			["read-1", { images: [png()], mediaPath: path.join(dir, "first.png") }],
			["read-2", { images: [png()], mediaPath: path.join(dir, "first.png") }],
			["read-3", { images: [png()], mediaPath: path.join(dir, "second.png") }],
			["read-4", { images: [png()], mediaPath: path.join(dir, "third.png") }],
		]);
		const tree = nativeTree(media);
		const row = imagesRow(tree);
		expect(row?.p?.wrap).toBe(true);
		const cards = items(tree);
		expect(cards).toHaveLength(3);
		expect(cards.map(textOf)).toEqual(["first.png", "second.png", "third.png"]);
		const thumbs = thumbnails(tree);
		expect(thumbs).toHaveLength(3);
		for (const [index, thumb] of thumbs.entries()) {
			const peek = thumb.p?.hovercard as Tree;
			expect(peek.p?.role).toBe("omp.reads.peek");
			expect(peek.c?.[0]?.k).toBe("image");
			expect(typeof peek.c?.[0]?.p?.blob).toBe("string");
			expect(peek.c?.[0]?.p?.blob).not.toBe("");
			expect(typeof peek.c?.[1]?.p?.text).toBe("string");
			// A click opens the file behind the picture; the row keeps the grid order for stepping.
			expect(thumb.p?.href).toBe(
				Bun.pathToFileURL(path.join(dir, `${["first", "second", "third"][index]!}.png`)).href,
			);
			expect(thumb.p?.actions).toEqual({ menu: ["open"] });
			expect(thumb.p?.max).toEqual({ w: "18ch", h: "12lines" });
		}
		expect(filesRow(tree)).toBeUndefined();
	});

	test("a read image file whose pixels were not kept draws from the file", () => {
		const file = path.join(dir, "kept-on-disk.png");
		fs.writeFileSync(file, Buffer.from(PNG_1X1, "base64"));
		const gone: ImageContent = {
			type: "image",
			data: `blob:sha256:${"0".repeat(64)}`,
			mimeType: "image/png",
		};
		const tree = nativeTree(new Map([["read", { images: [gone], mediaPath: file }]]));
		const cards = items(tree);
		expect(cards).toHaveLength(1);
		expect(textOf(cards[0]!)).toBe("kept-on-disk.png");
		expect(thumbnails(tree)).toHaveLength(1);
		expect(filesRow(tree)).toBeUndefined();
	});

	test("missing, oversized and non-image files fall back to chips without throwing", () => {
		const missing = path.join(dir, "missing.png");
		const oversized = path.join(dir, "oversized.png");
		const fd = fs.openSync(oversized, "w");
		fs.ftruncateSync(fd, 16 * 1024 * 1024 + 1);
		fs.closeSync(fd);
		const pdf = path.join(dir, "report.pdf");
		fs.writeFileSync(pdf, "%PDF-1.7\n");
		const tree = nativeTree(
			new Map<string, ToolResultMedia>([
				["missing", { images: [], mediaPath: missing }],
				["oversized", { images: [], mediaPath: oversized }],
				["pdf", { images: [], mediaPath: pdf }],
			]),
		);
		expect(thumbnails(tree)).toHaveLength(0);
		const chips = all(filesRow(tree), node => node.k === "attachment");
		expect(chips.map(chip => chip.p?.name)).toEqual(["missing.png", "oversized.png", "report.pdf"]);
		expect(chips.map(chip => chip.p?.path)).toEqual([missing, oversized, pdf]);
		expect(chips[2]?.p?.size).toBe(9);
	});

	test("a reply's own image stays whole and is not folded into the gallery", () => {
		const node = single(
			<AssistantMessageBlock
				model={{
					message: signal<AssistantMessage | undefined>(assistant([png()])),
					toolResultMedia: signal(new Map([["read", { images: [png()], mediaPath: path.join(dir, "read.png") }]])),
					finalized: true,
					now: () => 0,
				}}
			/>,
		);
		setNativeRenderingForTest(true);
		try {
			const tree = describeTree(node, env) as Tree;
			expect(thumbnails(tree)).toHaveLength(1);
			const inline = all(tree, child => child.k === "image");
			expect(inline).toHaveLength(2);
			expect(inline.filter(child => child.p?.role === "omp.reads.image")).toHaveLength(1);
		} finally {
			setNativeRenderingForTest(false);
		}
	});

	test("a text terminal keeps drawing read images inline with no gallery", () => {
		const node = single(
			<AssistantMessageBlock
				model={{
					message: signal<AssistantMessage | undefined>(assistant()),
					toolResultMedia: signal(new Map([["read", { images: [png()], mediaPath: path.join(dir, "read.png") }]])),
					finalized: true,
					now: () => 0,
				}}
			/>,
		);
		const tree = describeTree(node, env) as Tree;
		expect(reads(tree)).toBeUndefined();
		const inline = all(tree, child => child.k === "image");
		expect(inline).toHaveLength(1);
		expect(paintNode(env, node, 80).rows.length).toBeGreaterThan(0);
	});
});
