/** @jsxImportSource @linxiraos/pi-tui */
/**
 * What a turn's `read` calls showed the agent, on a native host: the images as a grid of
 * thumbnails (`omp.reads.images`), each named at its foot, shown larger in its hover card
 * (`omp.reads.peek`) and in the lightbox on a click, stepping through the grid; other files (a
 * PDF, a model) as attachment chips that open them, else previews by path. An image file whose
 * result kept no pixels (a resumed session) shows from the file. A file read twice shows once.
 * The images a reply itself shows stay whole (`ImageNode`, the reply's `<img>` embeds).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { ImageContent } from "@linxiraos/pi-ai";
import { type JSXNode, nativeSupports, untrack } from "@linxiraos/pi-tui";
import type { TspPropNode } from "@linxiraos/pi-wire";
import { readImageHeaderDimensions } from "../../../utils/image-resize";
import { shortenPath } from "../../../utils/render-utils";
import { isBlobRef } from "../../../session/blob-store";
import type { ToolResultMedia } from "./assistant-message";
import { imageBlob, InlineMedia, openableImage } from "./image";

/** An image a read returned, keyed in the turn; `path` is the file read, if one stands behind it. */
interface Picture {
	readonly key: string;
	readonly path?: string;
	readonly image: ImageContent;
	readonly width?: number;
	readonly height?: number;
}

/** See the module docs. `media`: what each read call (by id) showed. */
export function ReadGallery(props: {
	readonly nodeKey: string;
	readonly media: () => ReadonlyMap<string, ToolResultMedia>;
}): JSXNode {
	return (
		<col key={props.nodeKey} role="omp.reads" gap="sm">
			{() => {
				const pictures: Picture[] = [];
				const files: { key: string; path: string }[] = [];
				const seen = new Set<string>();
				for (const [id, { images, mediaPath }] of props.media()) {
					if (mediaPath) {
						if (seen.has(mediaPath)) continue;
						seen.add(mediaPath);
					}
					// An unresolved blob reference is not pixels either (a resumed read whose blob is gone).
					const kept = images.filter(image => image.data && !isBlobRef(image.data) && image.mimeType);
					const fromFile = kept.length === 0 && mediaPath ? fileImage(mediaPath) : undefined;
					const drawn = fromFile ? [fromFile] : kept;
					drawn.forEach((image, n) => pictures.push(asPicture(`${id}:${n}`, image, mediaPath)));
					if (drawn.length === 0 && mediaPath) files.push({ key: id, path: mediaPath });
				}
				return untrack(() => [
					pictures.length > 0 ? (
						<row key="images" role="omp.reads.images" wrap>
							{pictures.map(Thumbnail)}
						</row>
					) : undefined,
					files.length > 0 ? (
						<row key="files" role="omp.reads.files" gap="sm" wrap>
							{files.map(file => FileShown(file.key, file.path))}
						</row>
					) : undefined,
				]);
			}}
		</col>
	);
}

/** Image file extensions the gallery draws from the file, by their MIME type. */
const IMAGE_TYPES: Readonly<Record<string, string>> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
};

/** Files past this many bytes keep their chip rather than load whole into a thumbnail. */
const FILE_IMAGE_LIMIT = 16 * 1024 * 1024;

/** Loaded file pictures, by path and version; oldest unused first. */
const fileImages = new Map<string, ImageContent>();
const FILE_IMAGES_MAX = 64;

/** Image file `file` as a picture; `undefined` for other files, missing or oversized ones. */
function fileImage(file: string): ImageContent | undefined {
	const mimeType = IMAGE_TYPES[path.extname(file).toLowerCase()];
	if (!mimeType) return undefined;
	let stat: fs.Stats;
	try {
		stat = fs.statSync(file);
	} catch {
		return undefined;
	}
	if (!stat.isFile() || stat.size <= 0 || stat.size > FILE_IMAGE_LIMIT) return undefined;
	const cacheKey = `${file}\0${stat.size}\0${stat.mtimeMs}`;
	const cached = fileImages.get(cacheKey);
	if (cached) {
		fileImages.delete(cacheKey);
		fileImages.set(cacheKey, cached);
		return cached;
	}
	let data: string;
	try {
		const fd = fs.openSync(file, "r");
		try {
			const bytes = Buffer.allocUnsafe(stat.size);
			let read = 0;
			while (read < bytes.length) {
				const n = fs.readSync(fd, bytes, read, bytes.length - read, read);
				if (n <= 0) break;
				read += n;
			}
			// A file that shrank, grew or became unreadable under the read fails closed.
			if (read !== stat.size) return undefined;
			data = bytes.toString("base64");
		} finally {
			fs.closeSync(fd);
		}
	} catch {
		return undefined;
	}
	const image: ImageContent = { type: "image", data, mimeType };
	fileImages.set(cacheKey, image);
	if (fileImages.size > FILE_IMAGES_MAX) {
		const oldest = fileImages.keys().next();
		if (!oldest.done) fileImages.delete(oldest.value);
	}
	return image;
}

/** Header dimensions by picture, so a re-render does not decode the same base64 again. */
const pictureSizes = new WeakMap<ImageContent, { width: number; height: number } | null>();

/** `name` at `file` as a picture, its pixel size read once from the header. */
function asPicture(key: string, image: ImageContent, file?: string): Picture {
	let size = pictureSizes.get(image);
	if (size === undefined) {
		const header = readImageHeaderDimensions(Buffer.from(image.data, "base64"));
		size = header ? { width: header.width, height: header.height } : null;
		pictureSizes.set(image, size);
	}
	return { key, path: file, image, width: size?.width, height: size?.height };
}

/** An image of the grid: a thumbnail, its name at the foot, the whole of it in its hover card. */
function Thumbnail(picture: Picture): JSXNode {
	const blob = imageBlob(picture.image);
	const name = picture.path ? path.basename(picture.path) : "Image";
	const open = openableImage(picture.path);
	const peek: TspPropNode = {
		k: "col",
		p: { role: "omp.reads.peek" },
		c: [
			{ k: "image", p: { blob, w: picture.width, h: picture.height, alt: name } },
			{ k: "text", p: { text: picture.path ? shortenPath(picture.path) : name, truncate: "middle" } },
		],
	};
	return (
		<col key={picture.key} role="omp.reads.item" gap="xs" align="center">
			<image
				role="omp.reads.image"
				blob={blob}
				w={picture.width}
				h={picture.height}
				alt={name}
				href={open.href}
				actions={open.actions}
				hovercard={peek}
				max={{ w: "18ch", h: "12lines" }}
			/>
			<text text={name} truncate="middle" />
		</col>
	);
}

/** A file read for its look rather than its pixels (a PDF, a model): a chip that opens it, else its preview. */
function FileShown(key: string, file: string): JSXNode {
	if (nativeSupports("attachment")) {
		let size: number | undefined;
		try {
			const stat = fs.statSync(file);
			if (stat.isFile()) size = stat.size;
		} catch {
			// A missing file still names and opens nothing: the chip keeps its name.
		}
		return <attachment key={key} name={path.basename(file)} path={file} size={size} />;
	}
	if (nativeSupports("media")) return <InlineMedia nodeKey={key} path={file} />;
	// A path preview, for a host that knows neither `attachment` nor `media`.
	return <text key={key} role="omp.reads.file" text={shortenPath(file)} truncate="middle" />;
}
