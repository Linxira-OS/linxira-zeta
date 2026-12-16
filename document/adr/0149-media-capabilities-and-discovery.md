# 0149. Media generation capabilities and model discovery boundaries

- **Status:** Accepted
- **Date:** 2026-12-15
- **Deciders:** Zeta owner
- **Links:** [0102](0102-layered-model-control-provider-fallback.md) (paused-capabilities section superseded), [0034](0034-owner-scope-holds-2026-11-12.md) (audio hold re-opened), [0150](0150-live-tts-conversation.md) (supersedes the `/live` gating clause), [multimodal adapters](../multimodal-generation-adapters.md), [model config docs](../../docs/models.md), [model discovery](../../packages/coding-agent/src/config/model-discovery.ts)

## Context

ADR-0102 paused TTS, STT and video generation product-wide and left image generation active. The owner now wants a basic agent audio/video/media workbench: keep TTS and STT, integrate image generation where the provider supports it (OpenAI/Google/xAI), add cloud ASR transports, and support native MiniMax speech/video where feasible. Provider rosters differ (OpenAI has speech but no video; OpenRouter/MiniMax/Google expose video), so a single global pause hides real capabilities.

Two separate surfaces are involved and must not be conflated: `/live` (and `Ctrl+L`) is the realtime **voice** call surface tied to OpenAI Codex's upstream realtime service, so it stays gated off while an active call remains stoppable; `/collab`, `/join`, and `/leave` are the multiplayer shared-session relay feature under `src/collab/`, marked retired/hidden separately and not gated by the live feature gate.

Model names must not be baked into transport clients. Transports dispatch on `model.api` and send `model.requestModelId ?? model.id`; model lists come from provider APIs where available. Where a provider does not list media models (for example MiniMax `/v1/models` returns chat rows only), seed locations must be explicit and auditable.

## Decision

1. **Remove the product-wide media capability pause.** `PRODUCT_MODEL_CAPABILITIES` exposes every catalog modality (`chat`, `image`, `embedding`, `judge`, `rerank`, `search`, `stt`, `tts`, `video`). Provider catalog kinds determine what each provider advertises.
2. **Keep media transports model-agnostic.** New APIs (`minimax-speech`, `minimax-video`, `openai-chat-audio`, `tencent-asr`, `volcengine-asr`) resolve model IDs from the selected `Model<Api>`; no model-id constants live in transport code.
3. **Use provider model listing where it exists, merge explicit seeds only for missing media rows.** MiniMax `/v1/models` discovers chat models dynamically; its TTS/video rows come from KDL seeds merged by `minimaxModelManagerOptions`. OpenAI-compatible discovery routes declared output modalities to runner APIs from the provider's `kind-apis` (including video when declared).
4. **Expose the media provider/config surface in runtime docs.** ASR, TTS, image and MiniMax speech/video configuration examples live in `docs/models.md`; the hardcoded-location inventory and ComfyUI gap live in `document/multimodal-generation-adapters.md`.
5. **Do not integrate MiniMax Music API or ComfyUI yet.** MiniMax's paid music API is closed to new users (2026-08-20) and the catalog has no `music` kind; ComfyUI uses a workflow-graph API, not an OpenAI-compatible model list. Both stay documented gaps, not fake support.

## Consequences

- Provider summaries and `/models` control no longer suppress audio or video models.
- New media models can usually be added through `models.yml` or a catalog KDL seed/rule without touching `packages/ai` clients.
- The KDL seed files remain the single audited hardcode location for providers with no media listing API.
- `/live` remains disabled and undocumented as an active feature.

## Alternatives

- Keep TTS/STT/video globally paused until every provider has discovery: rejected; it hides working provider-specific capabilities and was the prior policy owner reopened.
- Put model IDs in each transport client: rejected; model iterations would require code changes in `packages/ai` and break custom endpoints.
- Treat MiniMax music API as TTS: rejected; different endpoint, billing and semantics; needs a `music` kind/tool contract first.

## Links

- [Multimodal generation adapters and hardcoded model locations](../multimodal-generation-adapters.md)
- [Model and provider configuration](../../docs/models.md)
- [Model discovery implementation](../../packages/coding-agent/src/config/model-discovery.ts)
- [Capability policy](../../packages/coding-agent/src/config/provider-capabilities.ts)
