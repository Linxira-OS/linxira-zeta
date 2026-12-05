// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * In-surface image annotator.
 *
 * A click on an `image` node carrying a blob opens this overlay when the host
 * advertised the `annotate` feature. Marks are kept in natural image pixels and
 * only ever reach the guest through a flattened PNG `change` event: the
 * original bytes stay in the local blob store, and a redaction is painted into
 * the raster (never left as a CSS overlay).
 *
 * Geometry and rasterization are exported separately from the React component
 * so they can be tested with a mocked canvas.
 */

import clsx from "clsx";
import {
	memo,
	useEffect,
	useRef,
	useState,
	type ChangeEvent,
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
} from "react";
import { useI18n, type MessageKey } from "../../../../i18n";
import { useImageSource } from "./image-source";
import { TSP_MAX_MESSAGE_BYTES } from "./protocol";
import type { TspBlobData, TspNode, TspPicture } from "./render-types";
import "./annotator.css";

/** The hello feature that opts a surface into image annotation. */
export const ANNOTATOR_FEATURE = "annotate";

/** Marks and redactions are drawn relative to the image's natural pixels. */
export type AnnotatorTool = "select" | "pen" | "arrow" | "box" | "triangle" | "ellipse" | "text" | "redact";

export interface AnnotatorPoint {
	readonly x: number;
	readonly y: number;
}

export interface AnnotatorRect {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
}

export type AnnotatorAnnotation =
	| {
			readonly kind: "pen";
			readonly points: readonly AnnotatorPoint[];
			readonly color: string;
			readonly width: number;
	  }
	| {
			readonly kind: "arrow";
			readonly from: AnnotatorPoint;
			readonly to: AnnotatorPoint;
			readonly color: string;
			readonly width: number;
	  }
	| {
			readonly kind: "box";
			readonly rect: AnnotatorRect;
			readonly color: string;
			readonly width: number;
	  }
	| {
			readonly kind: "triangle";
			readonly rect: AnnotatorRect;
			readonly color: string;
			readonly width: number;
	  }
	| {
			readonly kind: "ellipse";
			readonly rect: AnnotatorRect;
			readonly color: string;
			readonly width: number;
	  }
	| {
			readonly kind: "text";
			readonly at: AnnotatorPoint;
			readonly text: string;
			readonly color: string;
			readonly fontSize: number;
	  }
	| { readonly kind: "redact"; readonly rect: AnnotatorRect };

/** Everything the overlay needs from the image chunk that opened it. */
export interface TspAnnotatorTarget {
	readonly nodeId: string;
	readonly blobId: string;
	readonly blob: TspBlobData;
	readonly alt?: string;
}

export const ANNOTATION_COLOR = "#ff453a";
export const REDACTION_COLOR = "#000000";
/** Common ink colors, ordered light-to-dark for both light and dark images. */
export const ANNOTATION_COLORS = [
	"#ff453a",
	"#ff9f0a",
	"#ffd60a",
	"#30d158",
	"#2ac9c1",
	"#0a84ff",
	"#ffffff",
	"#000000",
] as const;

const MIN_DRAG_IMAGE_PX = 2;
const DEFAULT_STROKE_PX = 4;
const DEFAULT_TEXT_PX = 24;

/** A surface advertised annotation and this node's blob is a drawable image. */
export function canAnnotateNode(node: Pick<TspNode, "kind" | "props">, features: readonly string[]): boolean {
	if (node.kind !== "image" || !features.includes(ANNOTATOR_FEATURE)) return false;
	if (node.props.builtin !== undefined && node.props.builtin !== null) return false;
	const role = typeof node.props.role === "string" ? node.props.role : "";
	const alt = typeof node.props.alt === "string" ? node.props.alt : "";
	if (/logo/i.test(role) || /logo/i.test(alt)) return false;
	// A read-gallery thumbnail's click opens the image viewer and steps through
	// the gallery; annotation would take that gesture away.
	if (role === "omp.reads.image") return false;
	if (typeof node.props.blob !== "string" || node.props.blob.length === 0) return false;
	// An explicit click action other than `annotate` keeps its own meaning; a
	// plain blob image (no action) opens the annotator as well.
	const actions = node.props.actions;
	if (actions !== null && typeof actions === "object") {
		const click = (actions as Readonly<Record<string, unknown>>).click;
		if (typeof click === "string" && click !== "annotate") return false;
	}
	return true;
}

/** The overlay target a click on `node` opens, or undefined when it cannot be annotated. */
export function imageAnnotatorTarget(
	node: Pick<TspNode, "id" | "kind" | "props">,
	blobs: ReadonlyMap<string, TspBlobData>,
	features: readonly string[],
): TspAnnotatorTarget | undefined {
	if (!canAnnotateNode(node, features)) return undefined;
	const blobId = node.props.blob as string;
	const blob = blobs.get(blobId);
	if (!blob || !blob.mime.toLowerCase().startsWith("image/")) return undefined;
	return { nodeId: node.id, blobId, blob, alt: typeof node.props.alt === "string" ? node.props.alt : undefined };
}

// ═══════════════════════════════════════════════════════════════════════════
// Geometry
// ═══════════════════════════════════════════════════════════════════════════

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

/** A rectangle from two drag corners, with positive width and height. */
export function normalizeRect(a: AnnotatorPoint, b: AnnotatorPoint): AnnotatorRect {
	return {
		x: Math.min(a.x, b.x),
		y: Math.min(a.y, b.y),
		w: Math.abs(b.x - a.x),
		h: Math.abs(b.y - a.y),
	};
}

export function clampPoint(point: AnnotatorPoint, width: number, height: number): AnnotatorPoint {
	return {
		x: clamp(Number.isFinite(point.x) ? point.x : 0, 0, Math.max(0, width)),
		y: clamp(Number.isFinite(point.y) ? point.y : 0, 0, Math.max(0, height)),
	};
}

/** The integer crop most useful for encoding: inside the image and at least one pixel. */
export function clampCrop(rect: AnnotatorRect | undefined | null, width: number, height: number): AnnotatorRect {
	const imageW = Math.max(1, Math.round(width));
	const imageH = Math.max(1, Math.round(height));
	if (!rect) return { x: 0, y: 0, w: imageW, h: imageH };
	const x = clamp(Math.round(rect.x), 0, imageW - 1);
	const y = clamp(Math.round(rect.y), 0, imageH - 1);
	return {
		x,
		y,
		w: clamp(Math.round(rect.w), 1, imageW - x),
		h: clamp(Math.round(rect.h), 1, imageH - y),
	};
}

/** Whether a drag is large enough to become a crop or a box. */
export function isUsableRect(rect: AnnotatorRect, minimum = MIN_DRAG_IMAGE_PX): boolean {
	return rect.w >= minimum && rect.h >= minimum;
}

/** Natural-image point under a client coordinate inside the displayed image box. */
export function imagePointFromClient(
	clientX: number,
	clientY: number,
	box: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
	naturalWidth: number,
	naturalHeight: number,
): AnnotatorPoint {
	if (box.width <= 0 || box.height <= 0) return { x: 0, y: 0 };
	return clampPoint(
		{
			x: ((clientX - box.left) / box.width) * naturalWidth,
			y: ((clientY - box.top) / box.height) * naturalHeight,
		},
		naturalWidth,
		naturalHeight,
	);
}

/** The two wings and tip of an arrow head at `to`. */
export function arrowHeadPoints(
	from: AnnotatorPoint,
	to: AnnotatorPoint,
	size: number,
): readonly [AnnotatorPoint, AnnotatorPoint, AnnotatorPoint] {
	const angle = Math.atan2(to.y - from.y, to.x - from.x);
	const length = Math.max(1, size);
	const spread = 0.45;
	return [
		to,
		{ x: to.x - Math.cos(angle - spread) * length, y: to.y - Math.sin(angle - spread) * length },
		{ x: to.x - Math.cos(angle + spread) * length, y: to.y - Math.sin(angle + spread) * length },
	];
}

/** Stroke width that stays legible from thumbnail to full-size screenshots. */
export function annotationStrokeWidth(width: number, height: number): number {
	const minimum = Math.max(1, Math.min(width, height));
	return Math.round(clamp(minimum * 0.005, 2, 14));
}

/** Text size that stays legible from thumbnail to full-size screenshots. */
export function annotationFontSize(width: number, height: number): number {
	const minimum = Math.max(1, Math.min(width, height));
	return Math.round(clamp(minimum * 0.025, 16, 64));
}

// ═══════════════════════════════════════════════════════════════════════════
// Rasterization
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Draw `annotations` over the already-copied crop. Redactions go last and are
 * opaque, so no later mark can sit on top of a redacted region and no original
 * pixel survives inside one.
 */
export function rasterizeAnnotations(
	ctx: CanvasRenderingContext2D,
	annotations: readonly AnnotatorAnnotation[],
	crop: AnnotatorRect,
): void {
	ctx.save();
	ctx.globalAlpha = 1;
	ctx.globalCompositeOperation = "source-over";
	ctx.lineJoin = "round";
	ctx.lineCap = "round";

	for (const annotation of annotations) {
		if (annotation.kind === "redact") continue;
		const x = (value: number): number => value - crop.x;
		const y = (value: number): number => value - crop.y;
		if (annotation.kind === "pen") {
			ctx.strokeStyle = annotation.color;
			ctx.fillStyle = annotation.color;
			ctx.lineWidth = Math.max(1, annotation.width);
			if (annotation.points.length === 1) {
				const point = annotation.points[0]!;
				const width = Math.max(1, annotation.width);
				ctx.fillRect(x(point.x) - width / 2, y(point.y) - width / 2, width, width);
				continue;
			}
			ctx.beginPath();
			annotation.points.forEach((point, index) => {
				if (index === 0) ctx.moveTo(x(point.x), y(point.y));
				else ctx.lineTo(x(point.x), y(point.y));
			});
			ctx.stroke();
			continue;
		}
		if (annotation.kind === "arrow") {
			ctx.strokeStyle = annotation.color;
			ctx.fillStyle = annotation.color;
			ctx.lineWidth = Math.max(1, annotation.width);
			ctx.beginPath();
			ctx.moveTo(x(annotation.from.x), y(annotation.from.y));
			ctx.lineTo(x(annotation.to.x), y(annotation.to.y));
			ctx.stroke();
			const [tip, left, right] = arrowHeadPoints(
				annotation.from,
				annotation.to,
				Math.max(10, annotation.width * 4),
			);
			ctx.beginPath();
			ctx.moveTo(x(tip.x), y(tip.y));
			ctx.lineTo(x(left.x), y(left.y));
			ctx.lineTo(x(right.x), y(right.y));
			ctx.closePath();
			ctx.fill();
			continue;
		}
		if (annotation.kind === "box") {
			ctx.strokeStyle = annotation.color;
			ctx.lineWidth = Math.max(1, annotation.width);
			ctx.strokeRect(x(annotation.rect.x), y(annotation.rect.y), annotation.rect.w, annotation.rect.h);
			continue;
		}
		if (annotation.kind === "triangle") {
			ctx.strokeStyle = annotation.color;
			ctx.lineWidth = Math.max(1, annotation.width);
			ctx.beginPath();
			ctx.moveTo(x(annotation.rect.x + annotation.rect.w / 2), y(annotation.rect.y));
			ctx.lineTo(x(annotation.rect.x + annotation.rect.w), y(annotation.rect.y + annotation.rect.h));
			ctx.lineTo(x(annotation.rect.x), y(annotation.rect.y + annotation.rect.h));
			ctx.closePath();
			ctx.stroke();
			continue;
		}
		if (annotation.kind === "ellipse") {
			ctx.strokeStyle = annotation.color;
			ctx.lineWidth = Math.max(1, annotation.width);
			ctx.beginPath();
			ctx.ellipse(
				x(annotation.rect.x + annotation.rect.w / 2),
				y(annotation.rect.y + annotation.rect.h / 2),
				Math.max(1, annotation.rect.w / 2),
				Math.max(1, annotation.rect.h / 2),
				0,
				0,
				Math.PI * 2,
			);
			ctx.stroke();
			continue;
		}
		// A text note is outlined so it stays readable on light and dark images.
		const fontSize = Math.max(8, annotation.fontSize);
		ctx.font = `${fontSize}px sans-serif`;
		ctx.textBaseline = "top";
		ctx.lineJoin = "round";
		ctx.lineWidth = Math.max(2, fontSize / 8);
		ctx.strokeStyle = "#000000";
		ctx.fillStyle = annotation.color;
		annotation.text.split("\n").forEach((line, index) => {
			const top = y(annotation.at.y) + index * fontSize * 1.25;
			ctx.strokeText(line, x(annotation.at.x), top);
			ctx.fillText(line, x(annotation.at.x), top);
		});
	}

	// Redactions are applied last and fully opaque. This is the security
	// boundary: the encoded picture has no original pixels under them.
	for (const annotation of annotations) {
		if (annotation.kind !== "redact") continue;
		ctx.globalAlpha = 1;
		ctx.globalCompositeOperation = "source-over";
		ctx.fillStyle = REDACTION_COLOR;
		ctx.fillRect(
			annotation.rect.x - crop.x,
			annotation.rect.y - crop.y,
			annotation.rect.w,
			annotation.rect.h,
		);
	}
	ctx.restore();
}

/** Copy the crop of `image` and paint every annotation into one flattened raster. */
export function composeAnnotatedImage(
	ctx: CanvasRenderingContext2D,
	image: CanvasImageSource,
	naturalWidth: number,
	naturalHeight: number,
	crop: AnnotatorRect,
	annotations: readonly AnnotatorAnnotation[],
): void {
	const area = clampCrop(crop, naturalWidth, naturalHeight);
	ctx.drawImage(image, area.x, area.y, area.w, area.h, 0, 0, area.w, area.h);
	rasterizeAnnotations(ctx, annotations, area);
}

export interface FlattenAnnotatedOptions {
	/** Canvas factory; tests inject one. */
	readonly createCanvas?: (width: number, height: number) => HTMLCanvasElement;
	readonly mime?: "image/png" | "image/jpeg";
	readonly quality?: number;
	/** Raw encoded-byte cap. Defaults to the TSP body limit less JSON overhead. */
	readonly maxBytes?: number;
}

/** The encoded picture would not fit one TSP message. */
export class AnnotatedPictureTooLargeError extends Error {
	readonly bytes: number;
	readonly limit: number;

	constructor(bytes: number, limit: number) {
		super(`annotated picture is ${bytes} bytes; the TSP limit is ${limit}`);
		this.name = "AnnotatedPictureTooLargeError";
		this.bytes = bytes;
		this.limit = limit;
	}
}

const PICTURE_JSON_OVERHEAD = 1024;

/** Raw-byte budget for one `change` picture inside the protocol's message limit. */
export function pictureByteLimit(messageLimit = TSP_MAX_MESSAGE_BYTES): number {
	return Math.max(1024, Math.floor(((messageLimit - PICTURE_JSON_OVERHEAD) * 3) / 4));
}

function defaultCanvasFactory(width: number, height: number): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
	return new Promise((resolve, reject) => {
		if (typeof canvas.toBlob !== "function") {
			reject(new Error("canvas encoding is unavailable"));
			return;
		}
		canvas.toBlob(blob => {
			if (blob) resolve(blob);
			else reject(new Error("canvas encoding failed"));
		}, mime, quality);
	});
}

/**
 * Flatten the crop plus annotations into the picture the guest receives. The
 * result carries only the encoded PNG/JPEG dimensions and bytes; there is no
 * blob id, source path or annotation data that could point back at the
 * original.
 */
export async function flattenAnnotatedImage(
	image: CanvasImageSource,
	naturalWidth: number,
	naturalHeight: number,
	annotations: readonly AnnotatorAnnotation[],
	crop: AnnotatorRect | undefined,
	options: FlattenAnnotatedOptions = {},
): Promise<TspPicture> {
	if (!Number.isFinite(naturalWidth) || !Number.isFinite(naturalHeight) || naturalWidth < 1 || naturalHeight < 1) {
		throw new Error("image has no usable dimensions");
	}
	const area = clampCrop(crop, naturalWidth, naturalHeight);
	const createCanvas = options.createCanvas ?? defaultCanvasFactory;
	const canvas = createCanvas(area.w, area.h);
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("2d canvas is unavailable");
	composeAnnotatedImage(ctx, image, naturalWidth, naturalHeight, area, annotations);
	const mime = options.mime ?? "image/png";
	const blob = await canvasToBlob(canvas, mime, options.quality);
	const bytes = new Uint8Array(await blob.arrayBuffer());
	const limit = options.maxBytes ?? pictureByteLimit();
	if (bytes.length > limit) throw new AnnotatedPictureTooLargeError(bytes.length, limit);
	return {
		mime,
		data: bytesToBase64(bytes),
		w: area.w,
		h: area.h,
	};
}

/** Standard base64 for a byte array (chunked so large images do not blow the stack). */
export function bytesToBase64(bytes: Uint8Array): string {
	if (typeof btoa !== "function") throw new Error("base64 encoding is unavailable");
	let binary = "";
	const chunk = 0x8000;
	for (let start = 0; start < bytes.length; start += chunk) {
		binary += String.fromCharCode(...bytes.subarray(start, Math.min(bytes.length, start + chunk)));
	}
	return btoa(binary);
}


// ═══════════════════════════════════════════════════════════════════════════
// Preview shapes
// ═══════════════════════════════════════════════════════════════════════════

interface ShapeProps {
	readonly annotation: AnnotatorAnnotation;
	readonly key?: string | number;
}

function Shape({ annotation }: ShapeProps): ReactNode {
	if (annotation.kind === "pen") {
		const points = annotation.points.map(point => `${point.x},${point.y}`).join(" ");
		if (annotation.points.length === 1) {
			const point = annotation.points[0]!;
			const width = Math.max(1, annotation.width);
			return (
				<rect
					x={point.x - width / 2}
					y={point.y - width / 2}
					width={width}
					height={width}
					fill={annotation.color}
				/>
			);
		}
		return (
			<polyline
				points={points}
				fill="none"
				stroke={annotation.color}
				strokeWidth={annotation.width}
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		);
	}
	if (annotation.kind === "arrow") {
		const [tip, left, right] = arrowHeadPoints(
			annotation.from,
			annotation.to,
			Math.max(10, annotation.width * 4),
		);
		return (
			<g>
				<line
					x1={annotation.from.x}
					y1={annotation.from.y}
					x2={annotation.to.x}
					y2={annotation.to.y}
					stroke={annotation.color}
					strokeWidth={annotation.width}
					strokeLinecap="round"
				/>
				<polygon
					points={`${tip.x},${tip.y} ${left.x},${left.y} ${right.x},${right.y}`}
					fill={annotation.color}
				/>
			</g>
		);
	}
	if (annotation.kind === "box") {
		return (
			<rect
				x={annotation.rect.x}
				y={annotation.rect.y}
				width={annotation.rect.w}
				height={annotation.rect.h}
				fill="none"
				stroke={annotation.color}
				strokeWidth={annotation.width}
			/>
		);
	}
	if (annotation.kind === "triangle") {
		return (
			<polygon
				points={`${annotation.rect.x + annotation.rect.w / 2},${annotation.rect.y} ${annotation.rect.x + annotation.rect.w},${annotation.rect.y + annotation.rect.h} ${annotation.rect.x},${annotation.rect.y + annotation.rect.h}`}
				fill="none"
				stroke={annotation.color}
				strokeWidth={annotation.width}
			/>
		);
	}
	if (annotation.kind === "ellipse") {
		return (
			<ellipse
				cx={annotation.rect.x + annotation.rect.w / 2}
				cy={annotation.rect.y + annotation.rect.h / 2}
				rx={Math.max(1, annotation.rect.w / 2)}
				ry={Math.max(1, annotation.rect.h / 2)}
				fill="none"
				stroke={annotation.color}
				strokeWidth={annotation.width}
			/>
		);
	}
	if (annotation.kind === "text") {
		return (
			<text
				x={annotation.at.x}
				y={annotation.at.y}
				fill={annotation.color}
				fontSize={annotation.fontSize}
				fontFamily="sans-serif"
				dominantBaseline="hanging"
				style={{ paintOrder: "stroke", stroke: "#000000", strokeWidth: Math.max(2, annotation.fontSize / 8) }}
			>
				{annotation.text.split("\n").map((line, index) => (
					<tspan key={index} x={annotation.at.x} dy={index === 0 ? 0 : annotation.fontSize * 1.25}>
						{line}
					</tspan>
				))}
			</text>
		);
	}
	return (
		<rect
			x={annotation.rect.x}
			y={annotation.rect.y}
			width={annotation.rect.w}
			height={annotation.rect.h}
			fill={REDACTION_COLOR}
		/>
	);
}

const CommittedMarks = memo(function CommittedMarks({ annotations }: { annotations: readonly AnnotatorAnnotation[] }) {
	return annotations.map((annotation, index) => <Shape key={index} annotation={annotation} />);
});

/** A dark veil over everything outside `area`, for crop/selection feedback. */
function outsideMask(width: number, height: number, area: AnnotatorRect): string {
	return [
		`M0 0H${width}V${height}H0Z`,
		`M${area.x} ${area.y}h${area.w}v${area.h}h${-area.w}Z`,
	].join(" ");
}

// ═══════════════════════════════════════════════════════════════════════════
// Overlay
// ═══════════════════════════════════════════════════════════════════════════

const TOOL_META: Readonly<Record<AnnotatorTool, { readonly icon: string; readonly label: MessageKey }>> = {
	select: { icon: "▭", label: "tsp.annotate.select" },
	pen: { icon: "✎", label: "tsp.annotate.pen" },
	arrow: { icon: "↗", label: "tsp.annotate.arrow" },
	box: { icon: "□", label: "tsp.annotate.box" },
	triangle: { icon: "△", label: "tsp.annotate.triangle" },
	ellipse: { icon: "○", label: "tsp.annotate.circle" },
	text: { icon: "T", label: "tsp.annotate.text" },
	redact: { icon: "█", label: "tsp.annotate.redact" },
};

const TOOL_ORDER: readonly AnnotatorTool[] = ["select", "pen", "arrow", "box", "triangle", "ellipse", "text", "redact"];

interface DragState {
	readonly tool: AnnotatorTool;
	readonly start: AnnotatorPoint;
	readonly box: DOMRect;
	readonly strokeWidth: number;
	readonly color: string;
	end: AnnotatorPoint;
	readonly points: AnnotatorPoint[];
	readonly pointerId: number;
}

interface TextDraft {
	readonly at: AnnotatorPoint;
	readonly value: string;
}

/** A ready-to-rasterize text note, or null for an empty draft. */
function textAnnotationFromDraft(draft: TextDraft, fontSize: number, color: string): AnnotatorAnnotation | null {
	const text = draft.value.trim();
	if (!text) return null;
	return { kind: "text", at: draft.at, text, color, fontSize };
}

export interface TspAnnotatorOverlayProps {
	readonly target: TspAnnotatorTarget;
	readonly onCancel: () => void;
	readonly onDone: (picture: TspPicture) => void;
}

function draftAnnotation(
	tool: AnnotatorTool,
	start: AnnotatorPoint,
	end: AnnotatorPoint,
	points: readonly AnnotatorPoint[],
	strokeWidth: number,
	color: string,
): AnnotatorAnnotation | null {
	if (tool === "pen") {
		return { kind: "pen", points, color, width: strokeWidth };
	}
	if (tool === "arrow") {
		return { kind: "arrow", from: start, to: end, color, width: strokeWidth };
	}
	if (tool === "box") {
		return { kind: "box", rect: normalizeRect(start, end), color, width: strokeWidth };
	}
	if (tool === "triangle") {
		return { kind: "triangle", rect: normalizeRect(start, end), color, width: strokeWidth };
	}
	if (tool === "ellipse") {
		return { kind: "ellipse", rect: normalizeRect(start, end), color, width: strokeWidth };
	}
	if (tool === "redact") {
		return { kind: "redact", rect: normalizeRect(start, end) };
	}
	return null;
}

/**
 * Annotate one blob image: crop, freehand/arrow/box marks, text notes and
 * opaque redactions. Done sends only the flattened picture through a `change`
 * event.
 */
export function TspAnnotatorOverlay({ target, onCancel, onDone }: TspAnnotatorOverlayProps) {
	const { t: tt } = useI18n();
	const src = useImageSource(target.blob);
	const [natural, setNatural] = useState<{ readonly w: number; readonly h: number } | null>(null);
	const [failed, setFailed] = useState(false);
	const [tool, setTool] = useState<AnnotatorTool>("pen");
	const [color, setColor] = useState<string>(ANNOTATION_COLOR);
	const [annotations, setAnnotations] = useState<readonly AnnotatorAnnotation[]>([]);
	const [draft, setDraft] = useState<AnnotatorAnnotation | null>(null);
	const [selection, setSelection] = useState<AnnotatorRect | null>(null);
	const [crop, setCrop] = useState<AnnotatorRect | null>(null);
	const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const imageRef = useRef<HTMLImageElement | null>(null);
	const overlayRef = useRef<HTMLDivElement | null>(null);
	const dragRef = useRef<DragState | null>(null);
	const dragFrame = useRef<number | null>(null);

	const strokeWidth = natural ? annotationStrokeWidth(natural.w, natural.h) : DEFAULT_STROKE_PX;
	const fontSize = natural ? annotationFontSize(natural.w, natural.h) : DEFAULT_TEXT_PX;

	useEffect(() => {
		const focused = document.activeElement;
		overlayRef.current?.focus();
		return () => {
			if (dragFrame.current !== null) cancelAnimationFrame(dragFrame.current);
			if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
		};
	}, []);

	const commitTextDraft = (draftValue: TextDraft): void => {
		const annotation = textAnnotationFromDraft(draftValue, fontSize, color);
		setTextDraft(null);
		if (!annotation) return;
		setAnnotations(previous => [...previous, annotation]);
	};

	const addAnnotation = (annotation: AnnotatorAnnotation | null): void => {
		if (!annotation) return;
		if (
			annotation.kind === "redact" ||
			annotation.kind === "box" ||
			annotation.kind === "triangle" ||
			annotation.kind === "ellipse"
		) {
			if (!isUsableRect(annotation.rect)) return;
		}
		if (annotation.kind === "arrow") {
			const distance = Math.hypot(annotation.to.x - annotation.from.x, annotation.to.y - annotation.from.y);
			if (distance < MIN_DRAG_IMAGE_PX) return;
		}
		setAnnotations(previous => [...previous, annotation]);
	};

	const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
		const image = imageRef.current;
		if (busy || failed || !natural || !image || dragRef.current) return;
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const box = image.getBoundingClientRect();
		const point = imagePointFromClient(event.clientX, event.clientY, box, natural.w, natural.h);
		if (tool === "text") {
			if (textDraft) commitTextDraft(textDraft);
			setTextDraft({ at: point, value: "" });
			return;
		}
		const drag = { tool, start: point, end: point, box, strokeWidth, color, points: [point], pointerId: event.pointerId };
		dragRef.current = drag;
		event.currentTarget.setPointerCapture(event.pointerId);
		if (tool === "select") {
			setSelection({ x: point.x, y: point.y, w: 0, h: 0 });
			setDraft(null);
			return;
		}
		setDraft(draftAnnotation(tool, point, point, [point], strokeWidth, color));
	};

	const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== event.pointerId || !natural) return;
		drag.end = imagePointFromClient(event.clientX, event.clientY, drag.box, natural.w, natural.h);
		if (drag.tool === "pen") drag.points.push(drag.end);
		if (dragFrame.current !== null) return;
		dragFrame.current = requestAnimationFrame(() => {
			dragFrame.current = null;
			if (drag.tool === "select") {
				setSelection(normalizeRect(drag.start, drag.end));
			} else {
				const points = drag.tool === "pen" ? drag.points.slice() : drag.points;
				setDraft(draftAnnotation(drag.tool, drag.start, drag.end, points, drag.strokeWidth, drag.color));
			}
		});
	};

	const finishDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== event.pointerId || !natural) return;
		dragRef.current = null;
		if (dragFrame.current !== null) {
			cancelAnimationFrame(dragFrame.current);
			dragFrame.current = null;
		}
		setDraft(null);
		if (event.type !== "pointerup") {
			if (drag.tool === "select") setSelection(null);
			return;
		}
		const end = imagePointFromClient(event.clientX, event.clientY, drag.box, natural.w, natural.h);
		if (drag.tool === "select") {
			const rect = normalizeRect(drag.start, end);
			setSelection(isUsableRect(rect) ? rect : null);
			return;
		}
		if (drag.tool === "pen" && (end.x !== drag.end.x || end.y !== drag.end.y)) drag.points.push(end);
		addAnnotation(draftAnnotation(drag.tool, drag.start, end, drag.points, drag.strokeWidth, drag.color));
	};

	const applyCrop = (): void => {
		if (!selection || !natural) return;
		const rect = clampCrop(selection, natural.w, natural.h);
		if (!isUsableRect(rect)) return;
		setCrop(rect);
		setSelection(null);
	};

	const handleDone = async (): Promise<void> => {
		const image = imageRef.current;
		if (!image || !natural || busy) return;
		setBusy(true);
		setError(null);
		try {
			// A note still being typed (Done blurred its input) is part of what
			// the user sees. Include it without waiting for the state update.
			const pendingText = textDraft ? textAnnotationFromDraft(textDraft, fontSize, color) : null;
			const marks = pendingText ? [...annotations, pendingText] : annotations;
			const picture = await flattenAnnotatedImage(image, natural.w, natural.h, marks, crop ?? undefined);
			onDone(picture);
		} catch (reason) {
			setError(
				reason instanceof AnnotatedPictureTooLargeError
					? tt("tsp.annotate.tooLarge")
					: tt("tsp.annotate.failed"),
			);
		} finally {
			setBusy(false);
		}
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			if (!busy) onCancel();
			return;
		}
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
			event.preventDefault();
			event.stopPropagation();
			setAnnotations(previous => previous.slice(0, -1));
		}
	};

	const handleTextKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
		event.stopPropagation();
		if (event.key === "Enter") {
			event.preventDefault();
			if (textDraft) commitTextDraft(textDraft);
			return;
		}
		if (event.key === "Escape") {
			event.preventDefault();
			setTextDraft(null);
		}
	};

	const handleTextChange = (event: ChangeEvent<HTMLInputElement>): void => {
		if (!textDraft) return;
		setTextDraft({ at: textDraft.at, value: event.target.value });
	};

	const textPosition =
		textDraft && natural
			? {
					left: `${(textDraft.at.x / natural.w) * 100}%`,
					top: `${(textDraft.at.y / natural.h) * 100}%`,
				}
			: undefined;
	const canCrop = selection !== null && isUsableRect(selection);
	const dimArea = crop ?? selection;

	return (
		<div
			ref={overlayRef}
			className="tsp-annotator-overlay"
			role="dialog"
			aria-modal="true"
			aria-label={tt("tsp.annotate.title")}
			tabIndex={-1}
			onKeyDown={handleKeyDown}
			onPointerDown={event => event.stopPropagation()}
			onClick={(event: MouseEvent<HTMLDivElement>) => event.stopPropagation()}
		>
			<div className="tsp-annotator-card">
				<header className="tsp-annotator-head">
					<span className="tsp-annotator-title">{tt("tsp.annotate.title")}</span>
					<span className="tsp-annotator-note">{tt("tsp.annotate.localOnly")}</span>
				</header>
				<div className="tsp-annotator-toolbar" role="toolbar" aria-label={tt("tsp.annotate.tools")}>
					{TOOL_ORDER.map(entry => {
						const meta = TOOL_META[entry];
						return (
							<button
								key={entry}
								type="button"
								className={clsx("tsp-annotator-tool", entry === "redact" && "tsp-annotator-tool-redact")}
								data-tool={entry}
								aria-pressed={tool === entry}
								title={tt(meta.label)}
								disabled={!natural || busy}
								onClick={() => setTool(entry)}
							>
								<span className="tsp-annotator-tool-icon" aria-hidden="true">
									{meta.icon}
								</span>
								<span className="tsp-annotator-tool-label">{tt(meta.label)}</span>
							</button>
						);
					})}
					<span className="tsp-annotator-separator" aria-hidden="true" />
					{ANNOTATION_COLORS.map(swatch => (
						<button
							key={swatch}
							type="button"
							className={clsx("tsp-annotator-swatch", color === swatch && "is-selected")}
							style={{ background: swatch }}
							aria-label={tt("tsp.annotate.color", { color: swatch })}
							aria-pressed={color === swatch}
							title={tt("tsp.annotate.color", { color: swatch })}
							onClick={() => setColor(swatch)}
						/>
					))}
					<span className="tsp-annotator-separator" aria-hidden="true" />
					<button
						type="button"
						className="tsp-annotator-tool"
						disabled={annotations.length === 0 || busy}
						title={tt("tsp.annotate.undo")}
						onClick={() => setAnnotations(previous => previous.slice(0, -1))}
					>
						<span className="tsp-annotator-tool-icon" aria-hidden="true">
							↶
						</span>
						<span className="tsp-annotator-tool-label">{tt("tsp.annotate.undo")}</span>
					</button>
					<button
						type="button"
						className="tsp-annotator-tool"
						disabled={annotations.length === 0 || busy}
						title={tt("tsp.annotate.clear")}
						onClick={() => setAnnotations([])}
					>
						<span className="tsp-annotator-tool-icon" aria-hidden="true">
							⌫
						</span>
						<span className="tsp-annotator-tool-label">{tt("tsp.annotate.clear")}</span>
					</button>
					<span className="tsp-annotator-separator" aria-hidden="true" />
					<button
						type="button"
						className="tsp-annotator-tool"
						disabled={!canCrop || busy}
						title={tt("tsp.annotate.crop")}
						onClick={applyCrop}
					>
						<span className="tsp-annotator-tool-icon" aria-hidden="true">
							⛶
						</span>
						<span className="tsp-annotator-tool-label">{tt("tsp.annotate.crop")}</span>
					</button>
					{crop ? (
						<button
							type="button"
							className="tsp-annotator-tool"
							disabled={busy}
							title={tt("tsp.annotate.resetCrop")}
							onClick={() => setCrop(null)}
						>
							<span className="tsp-annotator-tool-icon" aria-hidden="true">
								⟲
							</span>
							<span className="tsp-annotator-tool-label">{tt("tsp.annotate.resetCrop")}</span>
						</button>
					) : null}
				</div>
				<div className="tsp-annotator-body">
					{!natural && !failed ? <div className="tsp-annotator-loading">{tt("tsp.annotate.loading")}</div> : null}
					{failed ? (
						<div className="tsp-annotator-loading" role="alert">
							{tt("tsp.annotate.loadFailed")}
						</div>
					) : null}
					<div
						className={clsx("tsp-annotator-stage", `tsp-annotator-tool-${tool}`)}
						data-tool={tool}
						onPointerDown={handlePointerDown}
						onPointerMove={handlePointerMove}
						onPointerUp={finishDrag}
						onPointerCancel={finishDrag}
						onLostPointerCapture={finishDrag}
					>
						<img
							ref={imageRef}
							className="tsp-annotator-image"
							src={src}
							decoding="async"
							alt={target.alt || tt("tsp.annotate.title")}
							draggable={false}
							onLoad={event => {
								const image = event.currentTarget;
								setNatural({ w: image.naturalWidth, h: image.naturalHeight });
								setFailed(false);
							}}
							onError={() => setFailed(true)}
						/>
						{natural ? (
							<svg
								className="tsp-annotator-svg"
								viewBox={`0 0 ${natural.w} ${natural.h}`}
								preserveAspectRatio="none"
								aria-hidden="true"
							>
								{dimArea && dimArea.w > 0 && dimArea.h > 0 ? (
									<path d={outsideMask(natural.w, natural.h, dimArea)} fill="rgba(0, 0, 0, 0.5)" fillRule="evenodd" />
								) : null}
								{crop ? (
									<rect
										className="tsp-annotator-crop-outline"
										x={crop.x}
										y={crop.y}
										width={crop.w}
										height={crop.h}
									/>
								) : null}
								{selection ? (
									<rect
										className="tsp-annotator-selection"
										x={selection.x}
										y={selection.y}
										width={selection.w}
										height={selection.h}
									/>
								) : null}
								<CommittedMarks annotations={annotations} />
								{draft ? <Shape annotation={draft} /> : null}
							</svg>
						) : null}
						{textDraft ? (
							<input
								className="tsp-annotator-text-input"
								style={textPosition}
								autoFocus
								value={textDraft.value}
								placeholder={tt("tsp.annotate.textPlaceholder")}
								aria-label={tt("tsp.annotate.textPlaceholder")}
								onPointerDown={event => event.stopPropagation()}
								onChange={handleTextChange}
								onKeyDown={handleTextKeyDown}
								onBlur={() => {
									if (textDraft) commitTextDraft(textDraft);
								}}
							/>
						) : null}
					</div>
				</div>
				<footer className="tsp-annotator-foot">
					<span className="tsp-annotator-hint">
						{crop
							? tt("tsp.annotate.cropped", { w: crop.w, h: crop.h })
							: selection
								? tt("tsp.annotate.selection")
								: tt("tsp.annotate.hint")}
					</span>
					{error ? (
						<span className="tsp-annotator-error" role="alert">
							{error}
						</span>
					) : null}
					<span className="tsp-annotator-actions">
						<button type="button" className="tsp-annotator-button" disabled={busy} onClick={onCancel}>
							{tt("common.cancel")}
						</button>
						<button
							type="button"
							className="tsp-annotator-button tsp-annotator-button-primary"
							disabled={!natural || failed || busy}
							onClick={() => void handleDone()}
						>
							{busy ? tt("tsp.annotate.busy") : tt("tsp.annotate.done")}
						</button>
					</span>
				</footer>
			</div>
		</div>
	);
}
