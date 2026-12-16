# 0150. `/live` uses the STT + TTS conversation loop instead of Codex realtime

- **Status:** Accepted
- **Date:** 2026-12-15
- **Deciders:** Zeta owner
- **Links:** [0149](0149-media-capabilities-and-discovery.md) (the `/live` gating clause), [multimodal adapters](../multimodal-generation-adapters.md), [settings](../../docs/settings.md), [zeta features](../../docs/zeta-features.md)

## Context

`/live` (and `Ctrl+L`) was gated off because the old implementation required OpenAI Codex's upstream realtime WebRTC service (`live_start`/`live_connect`). The product now keeps STT and TTS: local Whisper/Nemotron dictation, optional cloud ASR (`openai-chat-audio`, Tencent, Volcengine), local Phonon speech, and optional cloud speech roles (`openai-speech`, `xai-tts`, `minimax-speech`) are ordinary model roles with shared registry resolution.

The TUI already owns the microphone (`LiveVoiceInput`/dictation) and assistant playback (`Vocalizer`) required for a turn-based hands-free loop. The Codex realtime endpoint is not needed for that loop, and the RPC/extension realtime surface (`LiveSessionController`, `live_start`, `live_connect`, `startLive`) is a separate contract that external hosts still use.

## Decision

1. The TUI `/live` command and `app.live.toggle` (`Ctrl+L`) start a hands-free TTS conversation through `LiveTtsSessionController`, not the Codex realtime controller.
2. Input reuses the dictation pipeline in `LiveVoiceInput`: `modelRoles.dictation` (local streaming STT or configured cloud transcription), `stt.language`, and the same microphone capture/preflight path. Utterances become ordinary turns on the current agent session as custom `live_delegation` messages with `triggerTurn: true`, so tools, approvals, and session history stay normal.
3. Output reuses `Vocalizer` with the `speech` role and `speech.*` settings; replies are pushed as forced deltas so live output does not depend on `speech.enabled`. Cloud speech still requires `speech.cloud`; local Phonon remains the default.
4. Remove the product-wide `live` feature gate (`feature-gate.ts`) and keep `/live` visible in command discovery and the keybinding sheet. `live.voice`, `live.endpoint`, and `live.apiKey` remain for legacy Codex realtime sessions and are documented as such.
5. Keep `LiveSessionController` and RPC `live_start`/`live_connect` and extension `startLive` intact. They continue to use Codex or `live.endpoint`; `/live` no longer calls them.
6. Offline mode follows the existing local model pipeline: local dictation and local Phonon speech work without network once their models are cached; cloud speech remains disabled unless `speech.cloud` is on.

## Consequences

- `/live` works without Codex sign-in and without a realtime endpoint; the first run may download/load a local dictation model.
- Dictation and live share one microphone path and remain mutually exclusive while starting, active, or stopping.
- Agent turns are visible in the normal transcript and the existing custom message preview/display path; live has no separate transcript store.
- Voice latency is turn-based (segment transcription -> agent turn -> sentence-chunked TTS) rather than full-duplex realtime; barge-in is limited to mute/toggle.
- RPC and extension clients using `live_start`/`startLive` are unchanged, including `live.*` settings.
- No new provider SDK or realtime dependency is introduced.

## Alternatives

- **Keep `/live` gated off and only expose dictation/`/record`:** rejected because it leaves hands-free use dependent on a separate realtime provider and hides working local speech models.
- **Depend on Codex realtime again:** rejected because it requires Codex sign-in and an upstream service outside the model-role system.
- **Route `/live` through RPC `live_start`:** rejected; that is a realtime WebRTC contract for external hosts and would not use the configured dictation/speech roles.
- **Build a separate full-duplex realtime transport:** rejected for scope; the turn-based STT + agent + TTS loop reuses existing contracts and stays testable offline.

## Links

- [0149](0149-media-capabilities-and-discovery.md) — media capabilities and the prior `/live` gating clause
- [zeta-features.md](../../docs/zeta-features.md) — `/live` runtime documentation
- [settings.md](../../docs/settings.md) — `live.*`, `speech.*`, `stt.*`, and model-role settings
- [rpc.md](../../docs/rpc.md) — legacy RPC realtime sub-protocol and custom live endpoint
- `packages/coding-agent/src/live/tts-controller.ts`, `packages/coding-agent/src/live/voice-input.ts` — live conversation implementation
