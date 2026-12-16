import * as path from "node:path";

/** Native audio containers the read tool can hand to an audio-capable model. */
const AUDIO_MIME_BY_EXT: Readonly<Record<string, string>> = {
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".m4a": "audio/mp4",
	".aac": "audio/aac",
	".flac": "audio/flac",
	".ogg": "audio/ogg",
	".opus": "audio/opus",
};

/** Container MIME for a recognized audio path, or undefined for other files. */
export function audioMimeForPath(filePath: string): string | undefined {
	return AUDIO_MIME_BY_EXT[path.extname(filePath).toLowerCase()];
}

/** True when the path names a recognized audio container. */
export function isAudioPath(filePath: string): boolean {
	return audioMimeForPath(filePath) !== undefined;
}

/** Native video bytes accepted by the read tool (bounded to keep session JSON reasonable). */
export const MAX_NATIVE_VIDEO_BYTES = 25 * 1024 * 1024;
/** Native audio bytes accepted by the read tool. */
export const MAX_NATIVE_AUDIO_BYTES = 25 * 1024 * 1024;

const NATIVE_VIDEO_MIME_TYPES: Readonly<Record<string, true>> = {
	"video/mp4": true,
	"video/quicktime": true,
	"video/mov": true,
	"video/webm": true,
	"video/x-msvideo": true,
	"video/avi": true,
	"video/x-ms-wmv": true,
	"video/mpeg": true,
	"video/mpg": true,
	"video/x-flv": true,
	"video/3gpp": true,
	"video/x-matroska": true,
	"video/matroska": true,
};

/** Normalize a MIME type for container checks. */
export function normalizeMediaMimeType(mimeType: string): string {
	return mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
}

/** Whether the container is supported for native video input by the current providers. */
export function isNativeVideoMimeType(mimeType: string): boolean {
	return NATIVE_VIDEO_MIME_TYPES[normalizeMediaMimeType(mimeType)] === true;
}
