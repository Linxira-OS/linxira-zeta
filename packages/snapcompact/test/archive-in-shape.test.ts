import { describe, expect, test } from "bun:test";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { type Archive, archiveInShape, geometry, resolveShape } from "../src/snapcompact";

const gpt = getBundledModel("openai", "gpt-5.4")!;
const shape = resolveShape(gpt);
const { cols, rows } = geometry(shape);

function png(edge: number): string {
	const header = Buffer.alloc(24);
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
	header.writeUInt32BE(13, 8);
	header.write("IHDR", 12, "latin1");
	header.writeUInt32BE(edge, 16);
	header.writeUInt32BE(edge, 20);
	return header.toString("base64");
}

function frame(edge = shape.frameSize, frameCols = cols, frameRows = rows): Archive["frames"][number] {
	return {
		data: png(edge),
		mimeType: "image/png",
		cols: frameCols,
		rows: frameRows,
		chars: frameCols * frameRows,
		variant: shape.variant,
		lineRepeat: shape.lineRepeat,
		...(shape.columns !== undefined && { columns: shape.columns }),
		...(shape.stopwordDim !== undefined && { stopwordDim: shape.stopwordDim }),
		...(shape.imageDetail !== undefined && { detail: shape.imageDetail }),
	};
}

function archive(frames: Archive["frames"]): Archive {
	return { frames, totalChars: frames.length * cols * rows, truncatedChars: 0 };
}

describe("archiveInShape", () => {
	test("accepts frames laid out in the reader's shape", () => {
		expect(archiveInShape(archive([frame()]), shape, gpt)).toBe(true);
	});

	test("rejects another edge, grid, ink, or repetition", () => {
		expect(archiveInShape(archive([frame(shape.frameSize - 1)]), shape, gpt)).toBe(false);
		expect(archiveInShape(archive([frame(shape.frameSize, cols + 1)]), shape, gpt)).toBe(false);
		expect(archiveInShape(archive([frame(shape.frameSize, cols, rows + 1)]), shape, gpt)).toBe(false);
		expect(
			archiveInShape(
				archive([{ ...frame(), lineRepeat: (shape.lineRepeat ?? 1) + 1 }]),
				shape,
				gpt,
			),
		).toBe(false);
	});

	test("treats legacy frames without shape metadata as sentence ink", () => {
		const legacy = { ...frame(), variant: undefined, lineRepeat: undefined, columns: undefined };
		expect(archiveInShape(archive([legacy]), shape, gpt)).toBe(shape.variant === "sent" && shape.lineRepeat === 1);
	});
});
