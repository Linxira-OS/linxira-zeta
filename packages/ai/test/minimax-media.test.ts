import { describe, expect, it } from "bun:test";
import { synthesizeSpeech } from "@linxiraos/pi-ai/speech";
import { downloadVideo, pollVideo, submitVideo } from "@linxiraos/pi-ai/video";
import { buildModel } from "@linxiraos/pi-catalog/build";
import type { Api, FetchImpl, Model } from "@linxiraos/pi-catalog/types";

function model(provider: string, id: string, api: Api, baseUrl: string, kind: "tts" | "video"): Model<Api> {
	return buildModel({
		id,
		name: id,
		api,
		provider,
		baseUrl,
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: null,
		maxTokens: null,
		kind,
	});
}

function captureFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>): {
	fetch: FetchImpl;
	requests: Array<{ url: string; init: RequestInit }>;
} {
	const requests: Array<{ url: string; init: RequestInit }> = [];
	const fetch: FetchImpl = async (input, init) => {
		requests.push({ url: String(input), init: init ?? {} });
		return handler(String(input), init ?? {});
	};
	return { fetch, requests };
}

describe("MiniMax speech transport", () => {
	it("sends T2A with the selected model id and decodes hex audio", async () => {
		const audioHex = Buffer.from([0x49, 0x44, 0x33, 0x04]).toString("hex");
		const { fetch, requests } = captureFetch(() =>
			Response.json({
				data: { audio: audioHex, status: 2 },
				extra_info: { audio_size: 4, audio_format: "mp3" },
				base_resp: { status_code: 0, status_msg: "success" },
			}),
		);
		const result = await synthesizeSpeech(
			model("minimax", "speech-future-2099", "minimax-speech", "https://api.minimax.io", "tts"),
			{ text: "Hello", format: "mp3", voice: "English_Graceful_Lady", language: "en", sampleRate: 16_000 },
			{ apiKey: "mm-key", fetch },
		);
		expect(requests).toHaveLength(1);
		const request = requests[0]!;
		expect(request.url).toBe("https://api.minimax.io/v1/t2a_v2");
		const headers = new Headers(request.init.headers);
		expect(headers.get("authorization")).toBe("Bearer mm-key");
		const body = JSON.parse(String(request.init.body));
		expect(body).toMatchObject({
			model: "speech-future-2099",
			text: "Hello",
			stream: false,
			output_format: "hex",
			voice_setting: { voice_id: "English_Graceful_Lady" },
			audio_setting: { sample_rate: 16_000, bitrate: 128_000, format: "mp3", channel: 1 },
			language_boost: "English",
		});
		expect(new Uint8Array(result.audio)).toEqual(new Uint8Array([0x49, 0x44, 0x33, 0x04]));
		expect(result.mimeType).toBe("audio/mpeg");
	});

	it("reports MiniMax base_resp errors with the right HTTP status", async () => {
		const { fetch } = captureFetch(() =>
			Response.json({ base_resp: { status_code: 1004, status_msg: "invalid api key" } }),
		);
		const error = await synthesizeSpeech(
			model("minimax", "speech-custom", "minimax-speech", "https://api.minimax.io", "tts"),
			{ text: "Hello", format: "mp3" },
			{ apiKey: "bad", fetch },
		).catch(err => err);
		expect(error.name).toBe("SpeechApiError");
		expect(error.status).toBe(401);
		expect(error.message).toContain("invalid api key");
	});
});

describe("MiniMax video transport", () => {
	it("submits multimodal content and polls a task result", async () => {
		let pollCount = 0;
		const { fetch, requests } = captureFetch((url, init) => {
			if (url.endsWith("/v2/video_generation") && init.method === "POST") {
				return Response.json({ task_id: "424010985738629" });
			}
			if (url.includes("/v2/query/video_generation/424010985738629")) {
				pollCount += 1;
				if (pollCount === 1) {
					return Response.json({
						task: { id: "424010985738629", model: "MiniMax-H3", status: "running" },
					});
				}
				return Response.json({
					task: {
						id: "424010985738629",
						model: "MiniMax-H3",
						status: "succeeded",
						content: { url: "https://cdn.example/video.mp4" },
						usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
					},
				});
			}
			if (url === "https://cdn.example/video.mp4") {
				return new Response(new Uint8Array([1, 2, 3]), {
					headers: { "content-type": "video/mp4", "content-length": "3" },
				});
			}
			throw new Error(`unexpected URL ${url}`);
		});
		const modelInstance = model("minimax", "MiniMax-H3", "minimax-video", "https://api.minimax.io", "video");
		const job = await submitVideo(
			modelInstance,
			{
				prompt: "A paper boat drifts",
				duration: 6,
				resolution: "768p",
				aspectRatio: "4:3",
				frameImages: [],
				generateAudio: false,
			},
			{ apiKey: "mm-key", fetch },
		);
		expect(job).toEqual({ id: "424010985738629", status: "queued" });
		const submit = requests[0]!;
		expect(submit.url).toBe("https://api.minimax.io/v2/video_generation");
		expect(new Headers(submit.init.headers).get("authorization")).toBe("Bearer mm-key");
		expect(JSON.parse(String(submit.init.body))).toEqual({
			model: "MiniMax-H3",
			content: [{ type: "text", text: "A paper boat drifts" }],
			resolution: "768P",
			duration: 6,
			ratio: "4:3",
			generate_audio: false,
		});

		const running = await pollVideo(modelInstance, job.id, { apiKey: "mm-key", fetch });
		expect(running.status).toBe("processing");
		const done = await pollVideo(modelInstance, job.id, { apiKey: "mm-key", fetch });
		expect(done.status).toBe("completed");
		expect(done.contentUrls).toEqual(["https://cdn.example/video.mp4"]);
		expect(done.usage).toMatchObject({ input: 10, output: 20, totalTokens: 30 });

		const content = await downloadVideo(modelInstance, job.id, { apiKey: "mm-key", fetch });
		expect(content.contentType).toBe("video/mp4");
		expect(content.contentLength).toBe(3);
		expect(new Uint8Array(await new Response(content.body).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
		expect(requests.at(-1)?.url).toBe("https://cdn.example/video.mp4");
		expect(new Headers(requests.at(-1)?.init.headers).get("authorization")).toBeNull();
	});

	it("maps first and last frames and rejects mixed references", async () => {
		const { fetch, requests } = captureFetch(() => Response.json({ task_id: "task-1" }));
		const modelInstance = model(
			"minimax",
			"MiniMax-H3-Highspeed",
			"minimax-video",
			"https://api.minimax.io",
			"video",
		);
		await submitVideo(
			modelInstance,
			{
				prompt: "Move",
				frameImages: [
					{ type: "image_url", imageUrl: { url: "https://img/first.png" }, frameType: "first_frame" },
					{ type: "image_url", imageUrl: { url: "https://img/last.png" }, frameType: "last_frame" },
				],
			},
			{ apiKey: "mm-key", fetch },
		);
		const body = JSON.parse(String(requests[0]!.init.body));
		expect(body.ratio).toBe("adaptive");
		expect(body.content).toEqual([
			{ type: "text", text: "Move" },
			{ type: "image_url", image_url: { url: "https://img/first.png" }, role: "first_frame" },
			{ type: "image_url", image_url: { url: "https://img/last.png" }, role: "last_frame" },
		]);
		await expect(
			submitVideo(
				modelInstance,
				{
					prompt: "Mixed",
					frameImages: [{ type: "image_url", imageUrl: { url: "https://img/a.png" }, frameType: "first_frame" }],
					inputReferences: [{ type: "image_url", imageUrl: { url: "https://img/b.png" } }],
				},
				{ apiKey: "mm-key", fetch },
			),
		).rejects.toThrow("cannot mix");
	});

	it("rejects out-of-range duration and unsupported resolutions before network", async () => {
		const { fetch, requests } = captureFetch(() => Response.json({ task_id: "unused" }));
		const modelInstance = model("minimax", "MiniMax-H3", "minimax-video", "https://api.minimax.io", "video");
		await expect(
			submitVideo(modelInstance, { prompt: "x", duration: 2 }, { apiKey: "mm-key", fetch }),
		).rejects.toThrow("4 and 15");
		await expect(
			submitVideo(modelInstance, { prompt: "x", resolution: "1080p" }, { apiKey: "mm-key", fetch }),
		).rejects.toThrow("480p, 768p or 2K");
		expect(requests).toHaveLength(0);
	});
});
