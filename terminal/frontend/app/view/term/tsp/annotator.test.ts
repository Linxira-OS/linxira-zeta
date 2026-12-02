// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
	ANNOTATION_COLOR,
	AnnotatedPictureTooLargeError,
	arrowHeadPoints,
	annotationFontSize,
	annotationStrokeWidth,
	bytesToBase64,
	clampCrop,
	clampPoint,
	composeAnnotatedImage,
	flattenAnnotatedImage,
	imagePointFromClient,
	isUsableRect,
	normalizeRect,
	rasterizeAnnotations,
	type AnnotatorAnnotation,
	type AnnotatorRect,
} from "./annotator";

/** A canvas 2D context that records calls and paints into a coarse pixel map. */
class FakeContext {
	readonly width: number;
	readonly height: number;
	readonly pixels: Uint8Array;
	readonly calls: string[] = [];
	globalAlpha = 1;
	globalCompositeOperation = "source-over";
	fillStyle: string | CanvasGradient | CanvasPattern = "#000000";
	strokeStyle: string | CanvasGradient | CanvasPattern = "#000000";
	lineWidth = 1;
	lineJoin: CanvasLineJoin = "miter";
	lineCap: CanvasLineCap = "butt";
	font = "10px sans-serif";
	textBaseline: CanvasTextBaseline = "alphabetic";
	drawImageArgs: unknown[] | null = null;
	strokeRectArgs: number[] | null = null;
	textCalls: string[] = [];

	constructor(width: number, height: number) {
		this.width = width;
		this.height = height;
		this.pixels = new Uint8Array(width * height);
	}

	drawImage(...args: unknown[]): void {
		this.calls.push("drawImage");
		this.drawImageArgs = args;
		this.pixels.fill(200);
	}

	fillRect(x: number, y: number, w: number, h: number): void {
		this.calls.push("fillRect");
		const style = typeof this.fillStyle === "string" ? this.fillStyle.toLowerCase() : "";
		const value = style === "#000000" || style === "black" ? 0 : 77;
		const left = Math.max(0, Math.round(x));
		const top = Math.max(0, Math.round(y));
		const right = Math.min(this.width, Math.round(x + w));
		const bottom = Math.min(this.height, Math.round(y + h));
		for (let py = top; py < bottom; py++) {
			for (let px = left; px < right; px++) {
				this.pixels[py * this.width + px] = value;
			}
		}
	}

	strokeRect(...args: number[]): void {
		this.calls.push("strokeRect");
		this.strokeRectArgs = args;
	}

	beginPath(): void {
		this.calls.push("beginPath");
	}

	moveTo(x: number, y: number): void {
		this.calls.push(`moveTo:${x},${y}`);
	}

	lineTo(x: number, y: number): void {
		this.calls.push(`lineTo:${x},${y}`);
	}

	closePath(): void {
		this.calls.push("closePath");
	}

	fill(): void {
		this.calls.push("fill");
	}

	stroke(): void {
		this.calls.push("stroke");
	}

	fillText(text: string, x: number, y: number): void {
		this.textCalls.push(`fill:${text}@${x},${y}`);
	}

	strokeText(text: string, x: number, y: number): void {
		this.textCalls.push(`stroke:${text}@${x},${y}`);
	}

	save(): void {
		this.calls.push("save");
	}

	restore(): void {
		this.calls.push("restore");
	}

	pixel(x: number, y: number): number {
		return this.pixels[y * this.width + x] ?? -1;
	}
}

class FakeCanvas {
	readonly width: number;
	readonly height: number;
	readonly context: FakeContext;
	readonly encoded: Uint8Array;

	constructor(width: number, height: number, encoded = new Uint8Array([137, 80, 78, 71])) {
		this.width = width;
		this.height = height;
		this.context = new FakeContext(width, height);
		this.encoded = encoded;
	}

	getContext(kind: "2d"): FakeContext {
		if (kind !== "2d") throw new Error("unexpected context");
		return this.context;
	}

	toBlob(callback: (blob: Blob | null) => void, type?: string): void {
		callback(new Blob([this.encoded.buffer as ArrayBuffer], { type: type ?? "image/png" }));
	}
}

function fakeCanvas(canvas: FakeCanvas): HTMLCanvasElement {
	return canvas as unknown as HTMLCanvasElement;
}

function fakeImage(): CanvasImageSource {
	return {} as CanvasImageSource;
}

const FULL = (width: number, height: number): AnnotatorRect => ({ x: 0, y: 0, w: width, h: height });

function point(x: number, y: number): { x: number; y: number } {
	return { x, y };
}

describe("annotator geometry", () => {
	it("normalizes reverse drags into positive rectangles", () => {
		expect(normalizeRect(point(20, 30), point(5, 8))).toEqual({ x: 5, y: 8, w: 15, h: 22 });
		expect(isUsableRect({ x: 0, y: 0, w: 2, h: 2 })).toBe(true);
		expect(isUsableRect({ x: 0, y: 0, w: 1, h: 9 })).toBe(false);
	});

	it("clamps crops inside the image and never produces an empty one", () => {
		expect(clampCrop(undefined, 800, 600)).toEqual({ x: 0, y: 0, w: 800, h: 600 });
		expect(clampCrop({ x: -10, y: 700, w: 900, h: 20 }, 800, 600)).toEqual({ x: 0, y: 599, w: 800, h: 1 });
		expect(clampCrop({ x: 40.4, y: 10.6, w: 0, h: 3 }, 800, 600)).toEqual({ x: 40, y: 11, w: 1, h: 3 });
	});

	it("maps a displayed pixel back to natural image coordinates", () => {
		expect(
			imagePointFromClient(150, 100, { left: 100, top: 50, width: 200, height: 100 }, 400, 200),
		).toEqual({ x: 100, y: 100 });
		expect(imagePointFromClient(0, 0, { left: 100, top: 50, width: 200, height: 100 }, 400, 200)).toEqual({
			x: 0,
			y: 0,
		});
		expect(clampPoint({ x: -5, y: 999 }, 400, 200)).toEqual({ x: 0, y: 200 });
	});

	it("builds an arrow head behind the tip", () => {
		const [tip, left, right] = arrowHeadPoints(point(0, 0), point(100, 0), 12);
		expect(tip).toEqual({ x: 100, y: 0 });
		expect(left.x).toBeLessThan(100);
		expect(right.x).toBeLessThan(100);
		expect(Math.hypot(left.x - 100, left.y)).toBeCloseTo(12, 5);
		expect(Math.hypot(right.x - 100, right.y)).toBeCloseTo(12, 5);
	});

	it("scales stroke and text sizes for thumbnails and screenshots", () => {
		expect(annotationStrokeWidth(100, 100)).toBe(2);
		expect(annotationStrokeWidth(4000, 3000)).toBe(14);
		expect(annotationFontSize(100, 100)).toBe(16);
		expect(annotationFontSize(4000, 3000)).toBe(64);
	});
});

describe("annotator rasterization", () => {
	it("copies the crop and paints an opaque redaction over the original pixels", () => {
		const fake = new FakeContext(100, 100);
		const ctx = fake as unknown as CanvasRenderingContext2D;
		const crop = { x: 10, y: 20, w: 40, h: 30 };
		const image = fakeImage();
		composeAnnotatedImage(ctx, image, 100, 100, crop, [
			{ kind: "redact", rect: { x: 20, y: 30, w: 10, h: 10 } },
		]);
		expect(fake.drawImageArgs).toEqual([image, 10, 20, 40, 30, 0, 0, 40, 30]);
		// Raster coordinates are crop-relative: (20,30) -> (10,10).
		expect(fake.pixel(15, 15)).toBe(0);
		expect(fake.pixel(5, 5)).toBe(200);
		expect(fake.calls).toContain("drawImage");
		expect(fake.calls).toContain("fillRect");
	});

	it("draws every mark and applies redactions last, fully opaque", () => {
		const fake = new FakeContext(300, 300);
		const ctx = fake as unknown as CanvasRenderingContext2D;
		const annotations: AnnotatorAnnotation[] = [
			{ kind: "pen", points: [point(10, 10), point(40, 40)], color: ANNOTATION_COLOR, width: 3 },
			{ kind: "arrow", from: point(50, 50), to: point(150, 50), color: ANNOTATION_COLOR, width: 3 },
			{ kind: "box", rect: { x: 20, y: 80, w: 50, h: 40 }, color: ANNOTATION_COLOR, width: 3 },
			{ kind: "text", at: point(30, 160), text: "secret", color: ANNOTATION_COLOR, fontSize: 20 },
			{ kind: "redact", rect: { x: 100, y: 100, w: 40, h: 30 } },
		];
		rasterizeAnnotations(ctx, annotations, FULL(300, 300));

		expect(fake.calls).toContain("stroke");
		expect(fake.calls).toContain("strokeRect");
		expect(fake.calls).toContain("fill");
		expect(fake.textCalls).toContain("fill:secret@30,160");
		const strokeRectAt = fake.calls.indexOf("strokeRect");
		const redactAt = fake.calls.lastIndexOf("fillRect");
		expect(strokeRectAt).toBeGreaterThan(-1);
		expect(redactAt).toBeGreaterThan(strokeRectAt);
		expect(fake.fillStyle).toBe("#000000");
		expect(fake.globalAlpha).toBe(1);
	});

	it("shifts marks by the crop origin", () => {
		const fake = new FakeContext(100, 100);
		rasterizeAnnotations(
			fake as unknown as CanvasRenderingContext2D,
			[{ kind: "box", rect: { x: 30, y: 40, w: 20, h: 10 }, color: ANNOTATION_COLOR, width: 1 }],
			{ x: 10, y: 15, w: 50, h: 50 },
		);
		expect(fake.strokeRectArgs).toEqual([20, 25, 20, 10]);
	});
});

describe("annotator flattening", () => {
	it("encodes only the flattened crop and its dimensions", async () => {
		const canvas = new FakeCanvas(40, 30, new Uint8Array([1, 2, 3, 4]));
		const picture = await flattenAnnotatedImage(
			fakeImage(),
			100,
			80,
			[{ kind: "redact", rect: { x: 10, y: 10, w: 20, h: 20 } }],
			{ x: 10, y: 5, w: 40, h: 30 },
			{ createCanvas: () => fakeCanvas(canvas), maxBytes: 1024 },
		);
		expect(picture).toEqual({
			mime: "image/png",
			data: bytesToBase64(new Uint8Array([1, 2, 3, 4])),
			w: 40,
			h: 30,
		});
		expect(JSON.stringify(picture)).not.toContain("blob");
		expect(JSON.stringify(picture)).not.toContain("redact");
		expect(canvas.width).toBe(40);
		expect(canvas.height).toBe(30);
	});

	it("flattens the whole image when there is no crop", async () => {
		const canvas = new FakeCanvas(100, 80);
		const picture = await flattenAnnotatedImage(fakeImage(), 100, 80, [], undefined, {
			createCanvas: () => fakeCanvas(canvas),
			maxBytes: 1024,
		});
		expect(picture.w).toBe(100);
		expect(picture.h).toBe(80);
		expect(canvas.context.drawImageArgs).toEqual([expect.anything(), 0, 0, 100, 80, 0, 0, 100, 80]);
	});

	it("refuses a picture that would not fit one TSP message", async () => {
		const canvas = new FakeCanvas(10, 10, new Uint8Array([1, 2, 3, 4, 5, 6]));
		await expect(
			flattenAnnotatedImage(fakeImage(), 10, 10, [], undefined, {
				createCanvas: () => fakeCanvas(canvas),
				maxBytes: 3,
			}),
		).rejects.toBeInstanceOf(AnnotatedPictureTooLargeError);
	});

	it("rejects images without usable dimensions", async () => {
		await expect(flattenAnnotatedImage(fakeImage(), 0, 10, [], undefined)).rejects.toThrow(
			"image has no usable dimensions",
		);
	});
});
