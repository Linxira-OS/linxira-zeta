# 0151. Provider-scoped native multimodal input

- **Status:** Superseded
- **Superseded by:** [0152](0152-client-video-execution-and-provider-video.md)
- **Date:** 2026-12-16
- **Deciders:** Zeta owner
- **Links:** [0108](0108-omp-releases-are-manual-reference.md), [0115](0115-upstream-sync-eligibility.md), [0149](0149-media-capabilities-and-discovery.md), [0150](0150-live-tts-conversation.md)

## Context

Model providers now expose native input modalities beyond text and images through incompatible wire contracts:

- OpenAI Responses (`gpt-6.3-astra`) accepts native audio through an `input_audio` content part and native video through a client- or server-executed `video_read` tool with an `input_video_reference`. The video flow is an agentic tool loop, not a single content field.
- Moonshot's OpenAI-compatible Chat Completions API accepts video through a `video_url` content part using a base64 data URL or a `ms://<file-id>` reference after uploading with `purpose="video"`. Its official Kimi K3 models support text, image, and video; other deployments of the same model family can advertise different modalities.
- Zeta currently models only `"text" | "image"` in `Model.input`, has only `TextContent` and `ImageContent` message blocks, and converts video to an ffmpeg contact-sheet image. Audio reaches the model only through the separate STT path.

Because modality support differs by provider and deployment, capability cannot be inferred from a model name or a shared model family.

## Decision

1. **Add audio and video content blocks to the canonical model input.** `AudioInputContent` and `VideoInputContent` join `TextContent` and `ImageContent` in user, developer, and tool-result message content. Each block carries base64 bytes and MIME type, optional URL/provider-file reference, and follows the existing inline-source-of-truth rule.
2. **Record modalities per provider/model row.** `Model.input` accepts `"text" | "image" | "audio" | "video"`. Catalog rules and discovery populate modalities per provider row; no adapter infers support from a model-id string.
3. **Adapters own wire encoding and limits.** OpenAI Responses maps audio to `input_audio` (mp3/wav) and degrades unsupported audio formats to a text placeholder. For GPT-6.3 video it uploads inline video through the Files API with `purpose="user_data"`, emits `input_video_reference` with `execution: "server"` and `file_id`, and declares the matching `video_read` tool with `execution: "server"`. Uploads are cached per session block, session messages are never mutated, and upload failures degrade to a text placeholder. OpenAI-compatible Chat Completions maps video to `video_url` for models advertising video, using inline base64 or a provider-hosted file reference. Unsupported modalities become explicit text placeholders rather than being silently dropped or causing a malformed request.
4. **Keep deterministic fallbacks.** Models without native video support continue to receive the ffmpeg contact-sheet/frame image; models without native audio support continue to use STT/transcription. `read` prefers native media only when the active model advertises that modality.
5. **Use server execution for GPT-6.3 video first.** M2 implements the server-executed `video_read` path: one Responses request carries uploaded video references and the server returns the answer without a client-side tool loop. Client-executed `video_read` (local frame/audio extraction and multi-request replay) remains a future implementation for endpoints that do not support server execution, and GPT-6.3 is not advertised with that mode.
6. **Validate provider limits before the wire.** Kimi video input checks the provider's supported container types, request-size limit, and the documented 500-second combined video-duration cap. Large inputs fall back or fail with a clear local error rather than sending an oversized request.

## Consequences

- `Model.input` widening requires all provider adapters that consume message content to preserve or explicitly replace audio/video blocks; silent data loss is a bug.
- Session transcripts persist media blocks as JSON like image blocks; provider uploads are ephemeral request decoration and never mutate the session.
- GPT-6.3 advertises `video` through server-executed `video_read`; client-executed `video_read` is not implemented, so OpenAI-compatible relays that reject server execution cannot use native GPT-6.3 video yet.
- Documents and RPC wire schemas grow the new content discriminators; older clients that ignore unknown blocks remain readable because messages are open records.
- Per-provider capability rules remain the single source of truth and can be updated when Kimi/Qwen/other providers publish new modalities without core type changes.

## Alternatives

- **Separate media field on message:** rejected; it loses ordering with text and creates two parallel content paths that every provider, session, and UI consumer must remember.
- **Global modality flags by model name:** rejected; the same Kimi model family advertises video on Moonshot but not on every aggregator deployment.
- **Send audio/video to every provider and let upstream reject it:** rejected; breaks existing models and leaks large payloads to endpoints that cannot consume them.
- **Client-executed `video_read` first:** rejected for this cut; it needs an on-demand frame/audio reader, multi-request tool-loop replay, and client call handling, while server execution covers the first-party GPT-6.3 path in one request. The content model and hoisting rules keep the client path additive later.

## Links

- [TSP acceptance and product priorities](../tsp-acceptance.md)
- [Model content types](../../packages/ai/src/types.ts)
- [OpenAI Responses content conversion](../../packages/ai/src/providers/openai-shared.ts)
- [OpenAI-compatible content conversion](../../packages/ai/src/providers/openai-completions.ts)
- [Catalog model contract](../../packages/catalog/src/types.ts)
- [Kimi vision input contract](https://platform.kimi.ai/docs/guide/use-kimi-vision-model)
- [OpenAI client-side video understanding example](https://github.com/openai/openai-python/tree/main/examples/responses/client_side_video_understanding)
- [OpenAI video understanding guide](https://developers.openai.com/api/docs/guides/tools-video-understanding)
