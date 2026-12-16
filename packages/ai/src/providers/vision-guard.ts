import { $env } from "@linxiraos/pi-utils";
import type {
	Api,
	AudioInputContent,
	ImageContent,
	InputContent,
	Model,
	TextContent,
	VideoInputContent,
} from "../types";

export const NON_VISION_IMAGE_PLACEHOLDER = "[image omitted: model does not support vision]";
export const NON_VISION_AUDIO_PLACEHOLDER = "[audio omitted: model does not support audio input]";
export const NON_VISION_VIDEO_PLACEHOLDER = "[video omitted: model does not support native video input]";

export interface MediaSupport {
	images: boolean;
	audio?: boolean;
	video?: boolean;
}

export interface PartitionedMediaContent {
	textBlocks: TextContent[];
	imageBlocks: ImageContent[];
	audioBlocks: AudioInputContent[];
	videoBlocks: VideoInputContent[];
	omittedImages: boolean;
	omittedAudio: boolean;
	omittedVideo: boolean;
}

/**
 * Partition canonical content blocks by modality. Inputs the target model does
 * not advertise stay represented by an explicit omitted flag so each adapter
 * can append a deterministic text placeholder instead of silently losing data.
 */
export function partitionMediaContent(
	content: ReadonlyArray<InputContent>,
	supports: MediaSupport,
): PartitionedMediaContent {
	const textBlocks: TextContent[] = [];
	const imageBlocks: ImageContent[] = [];
	const audioBlocks: AudioInputContent[] = [];
	const videoBlocks: VideoInputContent[] = [];
	let omittedImages = false;
	let omittedAudio = false;
	let omittedVideo = false;
	for (const block of content) {
		switch (block.type) {
			case "text":
				textBlocks.push(block);
				break;
			case "image":
				if (supports.images) imageBlocks.push(block);
				else omittedImages = true;
				break;
			case "audio":
				if (supports.audio === true) audioBlocks.push(block);
				else omittedAudio = true;
				break;
			case "video":
				if (supports.video === true) videoBlocks.push(block);
				else omittedVideo = true;
				break;
		}
	}
	return { textBlocks, imageBlocks, audioBlocks, videoBlocks, omittedImages, omittedAudio, omittedVideo };
}

/** Backwards-compatible vision-only partition for adapters that still treat media as image or omitted. */
export function partitionVisionContent(
	content: ReadonlyArray<InputContent>,
	supportsImages: boolean,
): PartitionedMediaContent {
	return partitionMediaContent(content, { images: supportsImages });
}

export function mediaPlaceholders(omitted: { images?: boolean; audio?: boolean; video?: boolean }): string[] {
	const placeholders: string[] = [];
	if (omitted.images) placeholders.push(NON_VISION_IMAGE_PLACEHOLDER);
	if (omitted.audio) placeholders.push(NON_VISION_AUDIO_PLACEHOLDER);
	if (omitted.video) placeholders.push(NON_VISION_VIDEO_PLACEHOLDER);
	return placeholders;
}

export function joinTextWithMediaPlaceholders(
	text: string,
	omitted: { images?: boolean; audio?: boolean; video?: boolean },
): string {
	const parts: string[] = [];
	if (text.length > 0) parts.push(text);
	parts.push(...mediaPlaceholders(omitted));
	return parts.join("\n");
}

export function joinTextWithImagePlaceholder(
	text: string,
	omittedImages: boolean,
	omittedAudio = false,
	omittedVideo = false,
): string {
	return joinTextWithMediaPlaceholders(text, {
		images: omittedImages,
		audio: omittedAudio,
		video: omittedVideo,
	});
}

/**
 * Evaluates whether an OpenAI-compatible Chat Completions model genuinely
 * supports multimodal image inputs on the wire. Defensive guards override
 * misconfigured provider descriptors or user model entries (e.g. text-only
 * DashScope Qwen SKUs, DeepSeek models) whose endpoints reject `image_url`.
 */
export function isOpenAICompletionsVisionSupported(model: Model<"openai-completions" | "openrouter">): boolean {
	if (!model.input.includes("image")) return false;
	if (model.compat.stripImageInput) return false;
	return true;
}

/**
 * Whether the transport that will carry `model` sends image content on the wire.
 *
 * The `pi-native` transport forwards the original context (images included) to
 * the gateway, which resolves its own model server-side, so the Chat
 * Completions guard below never runs client-side and the declared input
 * applies. Otherwise the OpenAI Chat Completions path applies the text-only
 * guard, as does the OpenRouter chat fallback (`PI_OPENROUTER_RESPONSES=0`,
 * which dispatches `openrouter` models through `streamOpenAICompletions`);
 * every other API ships the modalities the model declares. Callers that report
 * or gate on the wire (for example the `zetacode models` table) read this
 * predicate; declared capability reads `model.input`.
 */
export function sendsImageInputOnWire(model: Model<Api>): boolean {
	if (model.transport === "pi-native") return model.input.includes("image");
	if (isGuardedCompletionsTransport(model)) return isOpenAICompletionsVisionSupported(model);
	return model.input.includes("image");
}

/** True for the transports that encode through the Chat Completions guard. */
function isGuardedCompletionsTransport(model: Model<Api>): model is Model<"openai-completions" | "openrouter"> {
	if (model.api === "openai-completions") return true;
	return model.api === "openrouter" && $env.PI_OPENROUTER_RESPONSES === "0";
}
