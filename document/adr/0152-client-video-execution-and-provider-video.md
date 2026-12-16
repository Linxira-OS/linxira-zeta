# 0152. Client-executed video_read and provider-native video inputs

- **Status:** Accepted
- **Date:** 2026-12-16
- **Deciders:** Zeta owner (overnight implementation mandate)
- **Supersedes:** the video-execution decision clauses of [0151](0151-provider-scoped-multimodal-input.md)
- **Links:** [0151](0151-provider-scoped-multimodal-input.md), [0153](0153-local-media-reader-and-spectrogram-fallback.md), [0149](0149-media-capabilities-and-discovery.md)

## Context

[0151](0151-provider-scoped-multimodal-input.md) widened `Model.input` and message content to
audio/video and shipped OpenAI Responses server-executed `video_read` plus Moonshot/Kimi
`video_url`. Follow-up research against the official OpenAI SDK types established that the
server-executed path is not usable in normal Zeta agent sessions:

- OpenAI `video_read` has two execution modes. `execution: "client"` sends only a local
  `video_id` and the model requests metadata, frames, and/or audio that the client fulfills;
  `execution: "server"` uses a Files API `file_id` and the service fulfills the calls.
- Hosted (`server`) reads require unrestricted processing and cannot be combined with tools
  that require a client handoff, including ordinary function tools. Zeta agent turns normally
  carry local function tools, so adding `video_read(server)` alongside them is invalid.
- Neither OpenAI mode supports Conversations, signed assistant history, or input token
  counting; hosted mode also cannot combine with `multi_agent.enabled` in beta Responses.
- Client reads support stateless replay (full input plus prior response output items and
  `video_*_call_output` items in order) and `store: true` with `previous_response_id`. They
  work alongside ordinary function tools with `parallel_tool_calls: false`.
- OpenAI is not the only direct-video provider. StepFun documents `video_url` input on
  `step-5`, `step-5-preview`, and `step-3.7-flash` using URL, inline base64, or Files API
  `purpose="storage"` `stepfile://` references (MP4/QuickTime/Matroska, under 128 MB, 5
  minutes recommended). Gemini multimodal chat models accept video through
  `inlineData`/`fileData` parts and the Interactions API `VideoContent` block.

## Decision

1. **Make client-executed `video_read` the default OpenAI Responses video path.**
   - Local-video blocks with bytes are sent as `{ type: "input_video_reference",
     execution: "client", video_id }` with a deterministic `video_id` (`vid_` + SHA-256
     prefix) and the matching `{ type: "video_read", execution: "client" }` tool.
   - The provider runs a bounded multi-round loop: each round is a stateless request
     (`statefulResponses: false`, `storeResponses: false`, `parallel_tool_calls: false`)
     carrying the original context plus prior response output items and fulfilled
     `video_metadata_call_output` / `video_read_call_output` items in order.
   - Fulfillment uses the shared local ffmpeg reader from [0153](0153-local-media-reader-and-spectrogram-fallback.md).
     Media-read failures return diagnostic strings with `status: "completed"` so the model can
     adjust its request; malformed calls (wrong `execution`, `file_id`, unknown `video_id`,
     incomplete status, mixed video + other tool calls) fail the turn with a provider error.
   - The 512 MiB inline media budget, 16,384-frame limit, 50 MiB JPEG/audio URL limits, and a
     16-round cap prevent unbounded requests. Usage from every round is summed into the final
     assistant message. Only the final round's stream events reach the caller.
   - The combined provider payload stores all rounds' output and call-output items in order, and
     the Responses replay sanitizer preserves ids on `video_metadata_call`, `video_read_call`,
     and their output items so subsequent turns replay the original reference and completed
     calls/results as the API requires.
2. **Gate and restrict server execution.** Server-executed references are honored only for
   pre-uploaded `providerFile` blocks on tool-free requests to the official OpenAI endpoint
   (`compat.officialEndpoint`). Inline videos are never auto-uploaded to the Files API. Custom
   OpenAI-compatible endpoints and requests with local function tools never receive a
   `video_read(server)` declaration.
3. **Add StepFun native video.** The video-input chat LLMs `step-5` (GA default),
   legacy `step-5-preview`, and `step-3.7-flash` advertise `video`; this is input
   modality metadata, not `kind: "video"` video generation.
   Chat Completions receives `video_url` with an http(s) URL, `stepfile://` reference, or
   inline base64 data URL. Local clips above 4 MiB upload through the Files API with
   `purpose="storage"` (cached per session block, session messages unmutated); upload failure
   falls back inline up to 8 MiB and fails clearly above that. Containers are MP4, QuickTime,
   and Matroska up to 128 MB; tool-result video is hoisted into a sibling user message.
4. **Add Gemini native video.** Google Generative AI and Vertex Gemini chat rows advertise
   `video`; video blocks map to `inlineData` (inline bytes) or `fileData` (provider file URI or
   URL). The Interactions API maps them to `{ type: "video", mime_type, data|uri }`.
   Tool-result video is hoisted into a sibling user turn because function responses cannot
   represent video file references. Image-only SKUs, Gemma, live variants, and decision models
   keep their existing modalities. Because the Files API upload path is not implemented yet,
   `read` keeps Google inline video at 12 MiB or less (under the 20 MB inline request limit)
   and falls back to the contact sheet for larger files.
5. **Keep provider-scoped degradation.** Other providers keep explicit
   `[video omitted: ...]` placeholders and the existing vision/STT fallbacks. The content model
   and catalog decisions from [0151](0151-provider-scoped-multimodal-input.md) remain in force.

## Consequences

- GPT-6.3 video works in normal tool-bearing Zeta sessions; the video stays local until the
  model requests specific frames/audio, and each video read may add billable requests whose
  usage is aggregated in the final message.
- Hosted OpenAI video is a narrow pre-uploaded, tool-free path; if callers need server decoding
  with remote file ids they must supply `providerFile` and disable local tools themselves.
- StepFun large-clip uploads use the provider's Files API and are cached per content block;
  a changed base URL or block content uploads again.
- Gemini inline video is capped at 12 MiB in `read` until Files API upload support lands;
  larger videos still get a contact sheet (plus an audio spectrogram for vision-only models).
- Mixed `video_read` and ordinary tool calls in one client-mode response are rejected to avoid
  silently dropping a tool call; `parallel_tool_calls: false` prevents this in normal use.

## Alternatives

- **Server-executed video first (previous decision):** rejected after confirming hosted reads
  cannot share a request with ordinary function tools; it would fail in normal agent sessions.
- **Automatically disable all tools when a video is present:** rejected; it removes the
  agent's ability to read files and act on the user's request.
- **Auto-upload inline videos for both server and client modes:** rejected; client mode avoids
  remote retention of the full video and keeps local privacy.
- **Blindly advertise video on all Gemini rows:** rejected; image-only, Gemma, and live rows do
  not support this contract; the catalog rule lists the multimodal chat rows explicitly.
- **Fail client reads without diagnostics on decoder errors:** rejected; diagnostic strings
  let the model adjust intervals/limits while keeping malformed protocol calls fatal.

## Links

- [Model content types](../../packages/ai/src/types.ts)
- [OpenAI video helpers](../../packages/ai/src/providers/openai-video.ts)
- [OpenAI Responses provider](../../packages/ai/src/providers/openai-responses.ts)
- [OpenAI shared conversion](../../packages/ai/src/providers/openai-shared.ts)
- [StepFun video helpers](../../packages/ai/src/providers/stepfun-media.ts)
- [OpenAI client-side video example](https://github.com/openai/openai-python/tree/main/examples/responses/client_side_video_understanding)
- [OpenAI video understanding guide](https://developers.openai.com/api/docs/guides/tools-video-understanding)
- [StepFun video understanding best practices](https://platform.stepfun.ai/docs/en/guides/developer/video-chat)
- [Gemini video understanding](https://ai.google.dev/gemini-api/docs/video-understanding)
- [Gemini Interactions VideoContent type](https://github.com/googleapis/js-genai/blob/main/src/gaos/models/interactions/video-content.ts)
- [Gemini API video metadata proto](https://github.com/googleapis/googleapis/blob/master/google/ai/generativelanguage/v1beta/content.proto)
