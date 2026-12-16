import { describe, expect, it } from "bun:test";
import { transcribeAudio } from "@linxiraos/pi-ai/transcription";
import { buildModel } from "@linxiraos/pi-catalog/build";
import type { Api, FetchImpl, Model } from "@linxiraos/pi-catalog/types";

const AUDIO = new Uint8Array([1, 2, 3, 4]);

function sttModel(provider: string, id: string, api: Api, baseUrl: string): Model<Api> {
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
		kind: "stt",
	});
}

function captureFetch(response: () => Response): {
	fetch: FetchImpl;
	requests: Array<{ url: string; init: RequestInit }>;
} {
	const requests: Array<{ url: string; init: RequestInit }> = [];
	const fetch: FetchImpl = async (input, init) => {
		requests.push({ url: String(input), init: init ?? {} });
		return response();
	};
	return { fetch, requests };
}

describe("openai-chat-audio transcription runner", () => {
	it("sends a base64 input_audio data URI and reads the first choice text", async () => {
		const { fetch, requests } = captureFetch(() =>
			Response.json({
				choices: [
					{
						message: {
							role: "assistant",
							content: "Welcome to Alibaba Cloud.",
							annotations: [{ type: "audio_info", language: "en" }],
						},
					},
				],
				usage: { prompt_tokens: 42, completion_tokens: 12, total_tokens: 54, seconds: 1 },
			}),
		);
		const model = sttModel("qwen-asr", "qwen3-asr-flash", "openai-chat-audio", "https://dashscope.example/v1/");
		const result = await transcribeAudio(
			model,
			{ audio: AUDIO, mimeType: "audio/wav", language: "en", responseFormat: "json" },
			{ apiKey: "dash-key", fetch },
		);
		expect(requests).toHaveLength(1);
		const request = requests[0]!;
		expect(request.url).toBe("https://dashscope.example/v1/chat/completions");
		const headers = new Headers(request.init.headers);
		expect(headers.get("authorization")).toBe("Bearer dash-key");
		expect(headers.get("api-key")).toBeNull();
		const body = JSON.parse(String(request.init.body));
		expect(body.model).toBe("qwen3-asr-flash");
		expect(body.asr_options).toEqual({ language: "en" });
		const content = body.messages[0].content[0];
		expect(content).toEqual({
			type: "input_audio",
			input_audio: { data: "data:audio/wav;base64,AQIDBA==" },
		});
		expect(result).toMatchObject({
			text: "Welcome to Alibaba Cloud.",
			language: "en",
			seconds: 1,
			usage: { input: 42, output: 12, totalTokens: 54 },
		});
	});

	it("authenticates Xiaomi MiMo with the api-key header", async () => {
		const { fetch, requests } = captureFetch(() =>
			Response.json({ choices: [{ message: { content: "你好" } }], usage: { seconds: 2 } }),
		);
		const model = sttModel("xiaomi", "mimo-v2.5-asr", "openai-chat-audio", "https://api.xiaomimimo.com/v1");
		const result = await transcribeAudio(
			model,
			{ audio: AUDIO, mimeType: "audio/wav", responseFormat: "json" },
			{ apiKey: "sk-mimo", fetch },
		);
		const headers = new Headers(requests[0]!.init.headers);
		expect(headers.get("api-key")).toBe("sk-mimo");
		expect(headers.get("authorization")).toBeNull();
		expect(result.text).toBe("你好");
		expect(result.seconds).toBe(2);
	});
});

describe("tencent-asr transcription runner", () => {
	it("signs SentenceRecognition with TC3 and maps the transcript", async () => {
		const { fetch, requests } = captureFetch(() =>
			Response.json({
				Response: {
					Result: "腾讯云语音识别欢迎您。",
					AudioDuration: 2430,
					RequestId: "request-1",
				},
			}),
		);
		const model = sttModel("tencent", "16k_zh", "tencent-asr", "https://asr.tencentcloudapi.com");
		const result = await transcribeAudio(
			model,
			{ audio: AUDIO, mimeType: "audio/wav", language: "zh", responseFormat: "json" },
			{ apiKey: "AKID:secret-key", fetch },
		);
		const request = requests[0]!;
		expect(request.url).toBe("https://asr.tencentcloudapi.com");
		const headers = new Headers(request.init.headers);
		expect(headers.get("x-tc-action")).toBe("SentenceRecognition");
		expect(headers.get("x-tc-version")).toBe("2019-06-14");
		expect(headers.get("authorization")).toMatch(
			/^TC3-HMAC-SHA256 Credential=AKID\/\d{4}-\d{2}-\d{2}\/asr\/tc3_request, SignedHeaders=content-type;host, Signature=[0-9a-f]{64}$/,
		);
		const body = JSON.parse(String(request.init.body));
		expect(body).toMatchObject({
			EngSerViceType: "16k_zh",
			SourceType: 1,
			VoiceFormat: "wav",
			Data: "AQIDBA==",
			DataLen: 4,
		});
		expect(result).toMatchObject({ text: "腾讯云语音识别欢迎您。", seconds: 2.43, duration: 2.43 });
	});

	it("refuses a malformed credential before sending", async () => {
		const { fetch, requests } = captureFetch(() => Response.json({ Response: { Result: "unused" } }));
		const model = sttModel("tencent", "16k_zh", "tencent-asr", "https://asr.tencentcloudapi.com");
		await expect(
			transcribeAudio(
				model,
				{ audio: AUDIO, mimeType: "audio/wav", responseFormat: "json" },
				{ apiKey: "missing-secret", fetch },
			),
		).rejects.toThrow("secretId:secretKey");
		expect(requests).toHaveLength(0);
	});
});

describe("volcengine-asr transcription runner", () => {
	it("uses the single API key header and reads flash response text", async () => {
		const { fetch, requests } = captureFetch(() =>
			Response.json(
				{
					audio_info: { duration: 2499 },
					result: { text: "关闭透传。" },
				},
				{ headers: { "X-Api-Status-Code": "20000000" } },
			),
		);
		const model = sttModel("doubao", "volc.bigasr.auc_turbo", "volcengine-asr", "");
		const result = await transcribeAudio(
			model,
			{ audio: AUDIO, mimeType: "audio/wav", language: "zh", responseFormat: "json" },
			{ apiKey: "doubao-key", fetch },
		);
		const request = requests[0]!;
		expect(request.url).toBe("https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash");
		const headers = new Headers(request.init.headers);
		expect(headers.get("x-api-key")).toBe("doubao-key");
		expect(headers.get("x-api-resource-id")).toBe("volc.bigasr.auc_turbo");
		expect(headers.get("x-api-sequence")).toBe("-1");
		const body = JSON.parse(String(request.init.body));
		expect(body.audio).toMatchObject({ format: "wav", codec: "raw", data: "AQIDBA==" });
		expect(body.request.model_name).toBe("bigmodel");
		expect(result).toMatchObject({ text: "关闭透传。", seconds: 2.499 });
	});

	it("supports the old appId:accessToken credential pair and silence codes", async () => {
		const { fetch, requests } = captureFetch(() =>
			Response.json({}, { headers: { "X-Api-Status-Code": "20000003" } }),
		);
		const model = sttModel("doubao", "volc.bigasr.auc_turbo", "volcengine-asr", "");
		const result = await transcribeAudio(
			model,
			{ audio: AUDIO, mimeType: "audio/wav", responseFormat: "json" },
			{ apiKey: "app-1:token-2", fetch },
		);
		const headers = new Headers(requests[0]!.init.headers);
		expect(headers.get("x-api-app-key")).toBe("app-1");
		expect(headers.get("x-api-access-key")).toBe("token-2");
		expect(result.text).toBe("");
	});
});
