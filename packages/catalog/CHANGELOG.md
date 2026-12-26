## [Unreleased]

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [19.3.0] - 2026-11-28

### Breaking Changes

- Provider IDs are now plain strings. Removed `KnownProvider` and the generated `compat/auth-ids` and `compat/provider-ids` modules, including `AuthProviderId` and `LoginProviderId`.
- Moonshot Open Platform now accepts only `MOONSHOT_API_KEY`. Move Moonshot keys stored in `KIMI_API_KEY` to `MOONSHOT_API_KEY`; `KIMI_API_KEY` now resolves to Kimi Code for model discovery, requests, and usage checks ([#20509](https://github.com/can1357/oh-my-pi/pull/20509) by [@digi4care](https://github.com/digi4care), [#12405](https://github.com/can1357/oh-my-pi/pull/12405) by [@evanmaranzano](https://github.com/evanmaranzano), [#960](https://github.com/can1357/oh-my-pi/pull/960) by [@tsubus](https://github.com/tsubus)).
- Import `SPEECH_FORMATS` and `SpeechFormat` from `@oh-my-pi/catalog` instead of `@oh-my-pi/pi-ai`. Speech models now expose their default voice through `Model.voice` and their output audio formats through `Model.speechFormats` ([#19183](https://github.com/can1357/oh-my-pi/pull/19183) by [@Xytronix](https://github.com/Xytronix)).
- Removed unused public compatibility, model-ID, host, and utility exports.

### Added

- Added `neutralizeDeepseekSpecialTokens` (`neutralize-deepseek-special-tokens`) to neutralize DeepSeek special tokens, enabled by default for DeepSeek-class models on Chat Completions ([#20832](https://github.com/can1357/oh-my-pi/pull/20832) by [@dany-on-demand](https://github.com/dany-on-demand)).
- Added GitHub Copilot account discovery via `discoverGitHubCopilotAccount`, which returns the account endpoint and token-based billing mode. The `wire/github-copilot` API also exposes `readCopilotTokenBilling`, `rememberCopilotTokenBilling`, `resolveCopilotTokenBilling`, and `ParsedGitHubCopilotApiKey.tokenBasedBilling` ([#20807](https://github.com/can1357/oh-my-pi/pull/20807) by [@wapenshaw](https://github.com/wapenshaw)).
- Added ArkaneCloud with `/login arkanecloud`, `ARKANECLOUD_API_KEY` authentication, and live model and pricing discovery for each API key ([#20506](https://github.com/can1357/oh-my-pi/pull/20506) by [@Randyopo](https://github.com/Randyopo)).
- Added SuperGrok speech-to-text through `xai-oauth/grok-voice-transcribe-2.0` and the new `xai-stt` runner API ([#19184](https://github.com/can1357/oh-my-pi/pull/19184) by [@Xytronix](https://github.com/Xytronix)).
- Added Refuseless with `/login refuseless`, `REFUSELESS_API_KEY` authentication, and live discovery of abliterated and standard open-weight models.
- Added `reasoningSummaryDefault` (`reasoning-summary-default`) to set the reasoning summary level for Responses requests when callers omit it. GitHub Copilot defaults to `detailed` for `gpt-6.2-sol` ([#20804](https://github.com/can1357/oh-my-pi/pull/20804) by [@wapenshaw](https://github.com/wapenshaw)).
- Added OpenAI’s `gpt-transcribe` speech-to-text model. It replaces `whisper-1`, `gpt-4o-transcribe`, and `gpt-4o-mini-transcribe`, which OpenAI will shut down on February 26, 2027.
- Added eight OpenRouter speech-to-text models: `openai/gpt-transcribe`, `openai/whisper-large-v3-turbo`, `nvidia/nemotron-3.5-transcribe`, `elevenlabs/scribe-v2`, `assemblyai/universal-3-6-pro`, `deepgram/nova-3`, `qwen/qwen3-asr-1.7b`, and `x-ai/grok-stt-2.0`.
- Added DeepInfra text-to-speech models `Qwen/Qwen3-TTS` and `sesame/csm-1b`.
- Added provider auth settings `connected-name` for the signed-in provider label and `active-notice` for the transcript message shown when a session starts using one of its models.
- Added `window-ms` to hook-based login refresh configuration so access tokens can renew earlier than the default 60 seconds.
- Added `device-bound` to keep logins that require a local key out of the auth broker, and `sign-out hook` to revoke credentials with the provider when a login is removed.
- Added `kimi-code-global` for the global Kimi Code deployment, with OAuth and `KIMI_CODE_GLOBAL_API_KEY` authentication. Global OAuth host overrides use `KIMI_GLOBAL_OAUTH_HOST` or `KIMI_GLOBAL_AUTH_HOST`, falling back to `KIMI_CODE_OAUTH_HOST` and `KIMI_OAUTH_HOST`. The existing `kimi-code` provider is now labeled Kimi Code (China) ([#15889](https://github.com/can1357/oh-my-pi/pull/15889) by [@z80dev](https://github.com/z80dev), [#20509](https://github.com/can1357/oh-my-pi/pull/20509) by [@digi4care](https://github.com/digi4care)).
- Added `/login google` to save a Google AI Studio Gemini API key for the `google` provider without setting `GEMINI_API_KEY` ([#3784](https://github.com/can1357/oh-my-pi/issues/3784)).
- Added the `reports-aiu` catalog setting for providers that report AI-credit charges. For GitHub Copilot Messages and Responses, replies without a reported charge now count as unknown spend rather than zero ([#20667](https://github.com/can1357/oh-my-pi/issues/20667), [#20806](https://github.com/can1357/oh-my-pi/pull/20806) by [@wapenshaw](https://github.com/wapenshaw)).
- Added Factory Droid’s Gemini 4 Neon (`gemini-4-neon`, 1,048,576-token context, 1.2× input credit rate) and Gemini 4 Hydrogen (`gemini-4-hydrogen`, 1,000,000-token context, 0.6× input credit rate) when the corresponding account feature flags are enabled. Both use Google’s list pricing and support `low`, `medium`, `high`, and `xhigh` thinking, defaulting to `high` ([#19841](https://github.com/can1357/oh-my-pi/issues/19841), [#19173](https://github.com/can1357/oh-my-pi/issues/19173)).

### Changed

- Large provider catalogs load faster and use less disk space after their next refresh. Existing offline snapshots remain usable.
- Seeded models remain available even when provider model exclusions would otherwise hide them.
- Dictation now defaults to `fluid-speech-pro` instead of the local `parakeet-tdt-0.6b-v3` model. Added `parakeet-tdt-0.6b-v2` as an English dictation option.
- Devin now lists lead models directly instead of Fusion lead/sidekick pairings. Use `/fast` to access the fast lane instead of selecting a separate `-fast` model.

### Fixed

- Fixed QwenCloud Token Plan (`alibaba-token-plan`) models `deepseek-v4.1-flash` and `deepseek-v4.1-flash-1017` dropping attached images. Both now accept image input ([#20773](https://github.com/can1357/oh-my-pi/issues/20773)).
- Fixed understated GitHub Copilot `-1m` cost estimates: missing cache-read prices now use the base model’s rate, with the applicable 2× input multiplier for GPT long-context tiers ([#20667](https://github.com/can1357/oh-my-pi/issues/20667), [#20803](https://github.com/can1357/oh-my-pi/pull/20803) by [@wapenshaw](https://github.com/wapenshaw)).
- Antigravity models are now shown as included with the Google AI plan, can be selected as the cheapest configured vision fallback, and report zero cost in OTLP telemetry.
- Fixed first-attempt request failures for Claude Fable 5.1 and later on `google-vertex` ([#20765](https://github.com/can1357/oh-my-pi/issues/20765)).
- Fixed ClinePass `deepseek-v4.1-flash-1017` to offer `low`, `high`, and `max` thinking levels and honor the selected level ([#16414](https://github.com/can1357/oh-my-pi/issues/16414), [#16417](https://github.com/can1357/oh-my-pi/pull/16417) by [@jhste102lab](https://github.com/jhste102lab)).
- Fixed a startup failure for custom providers that load the OpenRouter model roster on the `openrouter` chat API. `typesafe/jev-router` is no longer misclassified as a judge model ([#15244](https://github.com/can1357/oh-my-pi/issues/15244)).

## [19.2.1] - 2026-11-25

### Fixed

- Fixed Codex service tiers, such as Ultrafast, being hidden for accounts that support them when the first logged-in account has a plan that does not.

## [19.2.0] - 2026-11-25

### Added

- Added Otari credential helpers and endpoint-aware model discovery, supporting stored `{ token, baseUrl }` credentials and US/EU endpoints.
- Added GLM-5.4 to the Zhipu Coding Plan with image input, a 1M-token context window, and low/high/max thinking levels; it is preferred for the `slow` role over GLM-5.3.
- Added OpenRouter chat-model discovery for tool-capable models through the OpenAI-compatible provider-models API.
- Added Gemini-compatible tool schema conversion for OpenAI-compatible providers; GitHub Copilot Gemini models now use the appropriate schema format.

### Changed

- Version 1.5.18 lockstep release; no package-specific source change.

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [1.5.42] - 2026-12-26

- No user-visible changes.

## [1.5.41] - 2026-12-25

- No user-visible changes in this release.

## [1.5.40] - 2026-12-24

- Refreshed the pinned model catalog: Claude Opus 5.6, Claude Sonnet 5.6 and Gemini Helium are selectable, and several Gemini rows carry corrected pricing.

## [1.5.39] - 2026-12-24

- No user-visible changes in this release.

## [1.5.38] - 2026-12-23

### Fixed

- Repository metadata now names the canonical `Linxira/linxira-zeta` GitHub repository so npm trusted publishing and provenance checks match GitHub Actions.

## [1.5.37] - 2026-12-22

### Added

- Added Claude Opus 5.6 and Claude Sonnet 5.6: 1,000,000-token context, 128,000-token output, text and image input, adaptive thinking at `low` through `max` (default `medium`) that cannot be turned off. Opus 5.6 is now the Anthropic, Cursor, Kilo, Vercel AI Gateway, LiteLLM, Bifrost, and OpenCode Zen default; Command Code defaults to Sonnet 5.6. Sonnet 5.6 no longer advertises `between_tools` thinking, and both 5.6 models add their documented fallback-credit targets.
- Added the Sarvam Token Factory provider (`sarvam`) with `SARVAM_API_KEY`, bundled serverless chat models, and live `/v2/models` discovery.
- Added the Neuralwatt provider (`neuralwatt`) with `NEURALWATT_API_KEY`/`NW_API_KEY`, per-key `/v1/models` discovery, and `/quota` key validation.

### Fixed

- OpenCode Zen and Go no longer surface video, image, speech, transcription, embedding, or realtime roster rows as chat models.

## [1.5.36] - 2026-12-22

- Version follows the Zeta 1.5.36 release; no package-specific user-facing change.

## [1.5.35] - 2026-12-20

- Version follows the Zeta 1.5.35 release; no package-specific user-facing change.

## [1.5.34] - 2026-12-20

- Version follows the Zeta 1.5.34 release; no package-specific user-facing change.

## [1.5.33] - 2026-12-17

- Version follows the Zeta 1.5.33 release; no package-specific user-facing change.

## [1.5.32] - 2026-12-17

### Added

- Added provider-scoped audio/video input modalities and capability rules for OpenAI, Google/Gemini, Vertex, Moonshot, StepFun, MiniMax, Xiaomi, and Z.AI.
- Added MiniMax speech/video and cloud ASR model seeds and runner APIs to the bundled catalog.

### Changed

- Removed the append-only-context provider compatibility declaration; append-only context is no longer auto-selected from compat rules.
- Updated bundled model catalog data for multimodal media and provider discovery endpoints.

## [1.5.31] - 2026-12-15

- Version follows the Zeta 1.5.31 release; no package-specific user-facing change.

## [1.5.30] - 2026-12-14

- Version follows the Zeta 1.5.30 release; no package-specific user-facing change.
- Recognize DeepSeek V4.1 Flash 1214 dated checkpoints on Factory Droid, Cline Pass, Cursor, OpenCode Go, and CommandCode; the DeepSeek first-party API continues to use `deepseek-flash`.

## [1.5.29] - 2026-12-14

### Fixed

- Released with Zeta 1.5.29; no package-specific API change.

## [1.5.28] - 2026-12-13

### Fixed

- Released with Zeta 1.5.28; no package-specific API change.

## [1.5.27] - 2026-12-12

### Changed

- Added the GPT-6.3 Astra API row (`gpt-6.3-astra`): 1.05M context, $8/$40 with cached input, 272K long-context pricing, and catalog metrics `int=64`/`tps=63.7`.
- Released with Zeta 1.5.27; no package-specific API change.

## [1.5.26] - 2026-12-11

### Changed

- Released with Zeta 1.5.26; no package-specific API change.

## [1.5.25] - 2026-12-10

### Changed

- Released with the 1.5.25 line; no user-visible change in this package.

## [1.5.24] - 2026-12-09

### Changed

- Released with the 1.5.24 line; no user-visible change in this package.

## [1.5.23] - 2026-12-06

### Changed

- Provider discovery now copies reasoning-effort support only from same-provider references and carries the Codex fallback-callback compatibility rule.

## [1.5.22] - 2026-12-05

### Changed

- Kept package metadata and runtime contracts aligned with the Zetacode 1.5.22 release.

## [1.5.21] - 2026-12-03

### Changed

- Kept provider catalogs aligned with the TSP 1.5.21 runtime.

## [1.5.20] - 2026-12-01

### Fixed

- Restored runtime provider projection refresh and Copilot catalog preservation during background refresh.

## [1.5.19] - 2026-11-30

### Added

- Added scheduled list-price changes to `cost-patch`, as `cost-fallback` already allowed: a dated `effective-rates` card sets the price from its date, and each request is priced at the card in force when it was made, even on models loaded before the change, on rebuilt models, and on Cursor lanes priced from a sibling's card. A malformed dated card now fails the model build instead of silently keeping the old price. `getEffectiveTokenCost` returns that card for price displays, and `hasRecurringTariff` tells these dated-only schedules apart from peak/off-peak tariffs, which alone show a status-line arrow ([#15620](https://github.com/Linxira-OS/linxira-zeta/pull/15620) by [@eggpeat](https://github.com/eggpeat))
- Added the `honors-claude-code-beta-kill-switch` axis (`compat.honorsClaudeCodeBetaKillSwitch`), on for the `anthropic` provider, so a rule or `models.yml` override decides which providers honor `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` ([#15458](https://github.com/Linxira-OS/linxira-zeta/pull/15458) by [@H4vC](https://github.com/H4vC))
- Added the opt-in `snapcompact-image-reads` axis: snapcompact images a fresh `read` result only for readers whose rule sets it; Claude Opus 5.5 and later opt in ([#14249](https://github.com/Linxira-OS/linxira-zeta/pull/14249) by [@will-bogusz](https://github.com/will-bogusz))
- Added the `image-count-budget` rule for how many images one request may carry (Anthropic 90, Codex 200, other hosts unchanged) and the `official-image-count-budget` override that applies only on the official endpoint: Anthropic 600 (100 on 200k-window Claude models), Codex 2,000 ([#15434](https://github.com/Linxira-OS/linxira-zeta/pull/15434) by [@will-bogusz](https://github.com/will-bogusz))
- Added a 24 MB inline-image byte budget for the Codex backend, which now counts as its official endpoint at its default URL and at paths under it such as `/codex/responses` ([#15434](https://github.com/Linxira-OS/linxira-zeta/pull/15434) by [@will-bogusz](https://github.com/will-bogusz))
- Added `isOfficialCodexApiUrl` to `wire/codex`, moved from pi-ai ([#15434](https://github.com/Linxira-OS/linxira-zeta/pull/15434) by [@will-bogusz](https://github.com/will-bogusz))
- Added `verified` to `image-tokenization` rules, marking the Claude 4.7+ high-res tier and the GPT-5.5 to 6.1 and gpt-6-astra rules as matching measured provider billing ([#15442](https://github.com/Linxira-OS/linxira-zeta/pull/15442) by [@will-bogusz](https://github.com/will-bogusz))
- Added the `image-max-edge` axis and `resolveImageMaxEdge()` for hosts that shrink images before the model reads them; Cursor's Claude and GPT models and its `default` (Auto) route fit 1024×1024 ([#15448](https://github.com/Linxira-OS/linxira-zeta/pull/15448) by [@will-bogusz](https://github.com/will-bogusz))
- Added the `thinking-replay-tokens` axis; Claude lines set it to `output` on every host, since a replayed signed thinking block bills the turn's full reasoning, not the signature's bytes ([#15446](https://github.com/Linxira-OS/linxira-zeta/pull/15446) by [@will-bogusz](https://github.com/will-bogusz))
- Added a KDL opt-in for sibling subagent prompt-cache sharing, enabled for Muse Code's Spark 1.3, Wonder 1.0, and Wonder Full 1.0 variants over the Responses API ([#15467](https://github.com/Linxira-OS/linxira-zeta/pull/15467) by [@iliaal](https://github.com/iliaal))

### Changed

- Devin models with a long-context price tier (GPT-5.4 through 5.6 standard lanes, GPT-6 through 6.1, Gemini Pro, and Grok 4.5 through 4.7) now default to a 272K or 200K context window, where that pricing starts; run `/extended-context on` to use the full window at long-context rates ([#14891](https://github.com/Linxira-OS/linxira-zeta/pull/14891) by [@eggpeat](https://github.com/eggpeat)).
- Devin SWE-2, SWE-1.7, and GLM-5.2 fallback pricing no longer charges cache writes at the input rate, since Devin publishes no cache-write rate for them ([#14891](https://github.com/Linxira-OS/linxira-zeta/pull/14891) by [@eggpeat](https://github.com/eggpeat)).
- Google Antigravity now lists Gemini 4 Argon once, with selectable low, medium, and high thinking levels, instead of a separate entry per thinking tier ([#15620](https://github.com/Linxira-OS/linxira-zeta/pull/15620) by [@eggpeat](https://github.com/eggpeat))
- Gemini 4 Argon on Google, Vertex, Google Antigravity, and Cursor moves to Google's $4 input / $0.20 cached / $20 output list price on 2026-12-01 (midnight US Pacific), including requests on models loaded before then, without a catalog update ([#15620](https://github.com/Linxira-OS/linxira-zeta/pull/15620) by [@eggpeat](https://github.com/eggpeat))
- Devin SWE-2's promotional fallback price now ends on 2027-01-01 for requests on models loaded before then too ([#15620](https://github.com/Linxira-OS/linxira-zeta/pull/15620) by [@eggpeat](https://github.com/eggpeat))
- Raised the default context window for `openai-codex/gpt-6.1-sol` and `gpt-6.1-sol-wm` from 272K to 500K, matching OpenAI's new Codex default; extended context still opens 922K ([#15421](https://github.com/Linxira-OS/linxira-zeta/issues/15421))
- Google Antigravity, xAI and Cursor requests keep up to 60 images, 20 for Claude on Antigravity and Cursor, up from 5; this counts snapcompact frames and live screenshots together ([#15449](https://github.com/Linxira-OS/linxira-zeta/pull/15449) by [@will-bogusz](https://github.com/will-bogusz))
- Snapcompact sizes archives at the frame prices measured for Antigravity Gemini (a fixed 1,089 tokens), Grok 4.6 to 4.20, and Claude Sonnet 4.6's standard tier ([#15449](https://github.com/Linxira-OS/linxira-zeta/pull/15449) by [@will-bogusz](https://github.com/will-bogusz))
- Renamed the built-in `google-antigravity` login option to "Google Antigravity (Gemini, Claude, GPT-OSS)" so it is distinguishable from similarly named third-party plugins and no longer implies support stops at Gemini 3 ([#15998](https://github.com/Linxira-OS/linxira-zeta/pull/15998) by [@savanne-kham](https://github.com/savanne-kham)).

## [1.5.19] - 2026-11-30

### Breaking Changes

- `resolveInlineImageByteBudget(model, officialEndpoint)` and `resolveImageCountBudget(model, officialEndpoint)` take whether the request reaches the official endpoint instead of reading `compat.officialEndpoint`, which misses request-time reroutes such as `ANTHROPIC_BASE_URL`; pass pi-ai's `reachesOfficialEndpoint(model)` ([#15434](https://github.com/Linxira-OS/linxira-zeta/pull/15434) by [@will-bogusz](https://github.com/will-bogusz))

### Added

- Added Gemini 4 Argon pricing on Cursor ($2 input / $0.10 cached / $10 output per 1M tokens) and Google Antigravity, which now uses Google's first-party rate instead of showing $0 ([#15620](https://github.com/Linxira-OS/linxira-zeta/pull/15620) by [@eggpeat](https://github.com/eggpeat))

### Changed

- Updated model catalog entries and provider metadata for the 19.3 runtime integration.
- GPT Image models (`gpt-image-*`, `chatgpt-image-*`) now classify as their own `gpt-image` family instead of `gpt` or `chatgpt`, so GPT chat-model rules no longer apply to them ([#14619](https://github.com/Linxira-OS/linxira-zeta/pull/14619) by [@jimhester](https://github.com/jimhester))
- OpenCode Go requests now go to the current `https://opencode.ai/inference/go/v1` endpoint instead of the legacy `/zen/go` one ([#15722](https://github.com/Linxira-OS/linxira-zeta/issues/15722))

## [1.5.17] - 2026-11-28

### Changed

- Version 1.5.17 lockstep release; no package-specific source change.

## [1.5.16] - 2026-11-28

### Changed

- Version 1.5.16 lockstep release; no package-specific source change.

## [1.5.15] - 2026-11-27

### Added

- Added Muse Code's subscription-only Muse Wonder Full and Wonder contributor tiers with the `max` effort, recording API-equivalent cost instead of $0: Wonder Full at Muse Wonder's $4 input / $0.20 cached / $20 output per 1M tokens, contributor tiers at the measured $1.60 / $0.08 / $8 ([#15522](https://github.com/Linxira-OS/linxira-zeta/pull/15522) by [@eggpeat](https://github.com/eggpeat))
- Added the `classifier-cot-extraction` rule axis, set for Claude, marking models whose classifier refuses earlier reasoning quoted back into their input ([#15436](https://github.com/Linxira-OS/linxira-zeta/pull/15436) by [@will-bogusz](https://github.com/will-bogusz))

### Changed

- Bundled GPT-5.4 rows on OpenAI, Azure, OpenCode Zen, and Command Code report a 1M context window, the window the coding agent already applied at runtime; GitHub Copilot and Factory Droid keep their own windows ([#16094](https://github.com/Linxira-OS/linxira-zeta/pull/16094) by [@H4vC](https://github.com/H4vC))

## [1.5.15] - 2026-11-27

### Added

- Added Nace (`nace`) with the `drex-max-v1.1`, `drex-max-finance` and `drex-v2.0` judge models and `/login nace` (`NACE_API_KEY`) ([#18950](https://github.com/Linxira-OS/linxira-zeta/pull/18950) by [@alphastorm](https://github.com/alphastorm))
- Added `local/nemotron-streaming-en-0.6b` for local streaming English dictation ([#15759](https://github.com/Linxira-OS/linxira-zeta/pull/15759) by [@daaximus](https://github.com/daaximus)).
- Added SambaNova Cloud (`sambanova`) as a provider: `/login sambanova` with an API key, and the live `/v1/models` roster with its prices, reasoning models, and Gemma 4 image input ([#14986](https://github.com/Linxira-OS/linxira-zeta/pull/14986) by [@rjuez00](https://github.com/rjuez00))

### Changed

- Aligned with the OMP 19.2 runtime merge and the Zeta 1.5.15 version line.

## [1.5.14] - 2026-11-22

### Changed

- Included in Zeta 1.5.14; no package-specific user-visible changes.

## [1.5.13] - 2026-11-21

### Changed

- Included in Zeta 1.5.13; no package-specific user-visible changes.

## [1.5.12] - 2026-11-20

### Changed

- Included in Zeta 1.5.12; no package-specific user-visible changes.

## [1.5.11] - 2026-11-20

### Changed

- Released as part of Zeta 1.5.11; no package-specific user-visible changes.

## [1.5.10] - 2026-11-19

### Fixed

- Devin usage from two organizations under one email is no longer merged into one account ([#19928](https://github.com/Linxira-OS/linxira-zeta/pull/19928) by [@will-bogusz](https://github.com/will-bogusz))
- Devin's Gemini 4 Neon images are now budgeted at the 1,089 tokens Devin bills per image, measured across sizes, instead of the unverified 1,120-token Gemini estimate ([#19883](https://github.com/Linxira-OS/linxira-zeta/pull/19883) by [@will-bogusz](https://github.com/will-bogusz))

## [1.5.2] - 2026-11-13

### Added

- Added the Gemini Decision 1 judge model (`google/gemini-decision-1`, `GEMINI_API_KEY`); assign it to the `judge` role to use it ([#19060](https://github.com/Linxira-OS/linxira-zeta/pull/19060) by [@kevcube](https://github.com/kevcube))
- Added Gemini 4 Hydrogen (`gemini-4-hydrogen`) on Google, Vertex, OpenCode Zen, OpenRouter, Vercel AI Gateway, and Kilo, with low, medium, high, and xhigh thinking levels on the native Google transports.

### Changed

- Factory Droid requests identify as droid 1.7.1 and report the interactive CLI as their surface, and prefix-bound Claude models (Opus, Sonnet and Haiku 5.5, Fable 5.1) on Factory's direct Anthropic route now ask Anthropic to drop stale signed thinking instead of rejecting a turn whose earlier context changed ([#18771](https://github.com/Linxira-OS/linxira-zeta/pull/18771) by [@will-bogusz](https://github.com/will-bogusz))

### Fixed

- Fixed `alibaba-token-plan/qwen4-max-preview` (including its `qwen4.0-max-preview` alias) showing no context or output limits, image input, or thinking levels ([#18986](https://github.com/Linxira-OS/linxira-zeta/issues/18986)).
- Fixed Vertex AI Mistral partner models (`mistral-medium-3`, `mistral-small-2503`, `codestral-2`) misrouting to the first-party Gemini endpoint; they now ride the `publishers/mistralai` raw-predict endpoint with ADC auth and an OpenAI-shaped body ([#19010](https://github.com/Linxira-OS/linxira-zeta/issues/19010), [#19022](https://github.com/Linxira-OS/linxira-zeta/pull/19022) by [@yuzu-octopus](https://github.com/yuzu-octopus)).
- Added Liquid AI (`liquid`) with the `d1.1` and `d1-ultra` judge models and `/login liquid` (`LIQUID_API_KEY`) ([#18076](https://github.com/Linxira-OS/linxira-zeta/issues/18076), [#18100](https://github.com/Linxira-OS/linxira-zeta/pull/18100) by [@SuperUserA](https://github.com/SuperUserA))

## [1.5.1] - 2026-11-10

- Released as part of Zeta 1.5.2 asset review; no package-specific user-visible changes.

## [1.5.0] - 2026-11-09

- Released as part of Zeta 1.5.0; no package-specific user-visible changes.

## [1.4.12] - 2026-11-08

- Synced with upstream OMP v18.18.0.
- Released as part of Zeta 1.4.12; no package-specific user-visible changes.

## [1.4.11] - 2026-11-06

- Released as part of Zeta 1.4.11; no package-specific user-visible changes.

## [1.4.10] - 2026-11-05

- Released as part of Zeta 1.4.10; no package-specific user-visible changes.

## [1.4.9] - 2026-11-03

- Synced with upstream OMP v18.18.0.

## [1.4.7] - 2026-10-30

- Synced with upstream OMP v18.18.0.

## [1.4.5] - 2026-10-28

- Synced with upstream OMP v18.18.0.

## [1.4.4] - 2026-10-26

- Released as part of Zeta 1.4.4; no package-specific user-visible changes.

## [1.4.3] - 2026-10-25

- Released as part of Zeta 1.4.3; no package-specific user-visible changes.

## [1.4.2] - 2026-10-24

- Version alignment with the 1.4.2 release line (no behavioral changes).

## [1.4.1] - 2026-10-23

- Version alignment with the 1.4.1 release line (no behavioral changes).

## [1.4.0] - 2026-10-21

- Version line moves to 1.4.0 with the rest of the suite; no user-visible change in this package.

## [1.3.2] - 2026-10-19

- Version line moves to 1.3.2 with the rest of the suite; no user-visible change in this package.

## [1.3.1] - 2026-10-19

### Changed

- Seeded TypeSafe `jev-1.14.0` and OpenRouter `typesafe/jev-1.14`, and made them the `judge` role defaults and TypeSafe's default model; TypeSafe discovery keeps seeded ids its alias-only `/v1/models` listing omits

## [1.3.0] - 2026-10-18

### Fixed

- Anthropic's `request-encoding-rejection` now also matches the API's "request body is not valid JSON" 400, which a gzip body gets when a proxy drops its `Content-Encoding` header ([#16108](https://github.com/Linxira-OS/linxira-zeta/pull/16108) by [@alphastorm](https://github.com/alphastorm))
- Fixed custom providers that declare a built-in `providerType` (Azure, GitHub Copilot, OpenCode, ClinePass, DeepSeek, NVIDIA) missing that provider's wire quirks, such as strict Responses pairing and the ClinePass reasoning field: they now follow the same catalog rules as the built-in provider ([#16093](https://github.com/Linxira-OS/linxira-zeta/pull/16093) by [@H4vC](https://github.com/H4vC))
- Fixed OpenCode Zen bringing back its retired bundled models after a failed refresh: the retry-backoff write no longer drops the cached snapshot's retention, so the pruned catalog survives the retry window and offline launches. ([#16054](https://github.com/Linxira-OS/linxira-zeta/pull/16054) by [@adi-IL](https://github.com/adi-IL))
- Fixed `providers.cacheWarming` never arming for Claude on Google Antigravity: Claude models there now declare Vertex Anthropic's five-minute prompt-cache lifetime; Gemini models stay unwarmed because Google's implicit cache has no fixed lifetime ([#15764](https://github.com/Linxira-OS/linxira-zeta/issues/15764), [#16025](https://github.com/Linxira-OS/linxira-zeta/pull/16025) by [@harshaygadekar](https://github.com/harshaygadekar))
- Scoped Jev image bounds to the selected models instead of applying them to unrelated native judges ([#16002](https://github.com/Linxira-OS/linxira-zeta/pull/16002) by [@anatoli-tsinovoy](https://github.com/anatoli-tsinovoy))
- Fixed Bedrock sessions rejecting replayed tool names over 64 characters after a model switch ([#15839](https://github.com/Linxira-OS/linxira-zeta/issues/15839))
- Fixed Command Code's `z-ai/glm-5.3-flash` failing every request with "not available on this endpoint": the catalog routes it to chat completions, the only endpoint Command Code lists for it ([#15922](https://github.com/Linxira-OS/linxira-zeta/pull/15922) by [@jasonharrison](https://github.com/jasonharrison))
- Fixed `/handoff` failing with `400 Provider returned error` on OpenRouter's hosted Muse Spark 1.x and Muse Wonder models: requests no longer send a `tool_choice` the upstream Meta backend rejects ([#15910](https://github.com/Linxira-OS/linxira-zeta/issues/15910))
- Fixed OpenCode Zen bringing back retired bundled models from an authoritative model cache, and dropping drop-listed models such as `gemini-3.7-flash` when a refresh fails after an upgrade ([#15770](https://github.com/Linxira-OS/linxira-zeta/pull/15770) by [@adi-IL](https://github.com/adi-IL))
- Fixed OpenCode Zen Gemini 4 Argon failing with an unsupported protocol; it now uses the native Gemini endpoint ([#15977](https://github.com/Linxira-OS/linxira-zeta/issues/15977)).
- Enabled long prompt-cache retention (`ttl: "1h"`) for Claude models on `google-vertex` ([#15505](https://github.com/Linxira-OS/linxira-zeta/pull/15505) by [@hpost](https://github.com/hpost))
- Fixed Gemini 4 Argon on Google Vertex and the Gemini API failing every request with "Thinking budget is not supported for this model": Gemini 4 now sends `thinkingLevel` instead of `thinkingBudget`, and Argon offers only the low, medium, and high levels Google accepts ([#15643](https://github.com/Linxira-OS/linxira-zeta/pull/15643) by [@kevcube](https://github.com/kevcube))
- Fixed the Antigravity model selector offering roster rows the backend marks disabled (`disabled: true`, e.g. `gemini-4-argon-disabled` on accounts without Argon access), which answered `Cloud Code Assist API error (404): Requested entity was not found.`; discovery now skips them the way it already skips `isInternal` rows ([#15684](https://github.com/Linxira-OS/linxira-zeta/pull/15684) by [@CharleoYang](https://github.com/CharleoYang))
- Removed Google Antigravity's Gemini 3.5 Flash and its `gemini-3-flash` alias from the model list; Antigravity retired them and answers every request with a retirement notice instead of a reply ([#15445](https://github.com/Linxira-OS/linxira-zeta/pull/15445) by [@will-bogusz](https://github.com/will-bogusz))
- Fixed `xai-oauth` Grok 4.20 models (`grok-4.20-0309-reasoning`, `-non-reasoning`, `grok-4.20-multi-agent-0309`) advertising a 2M context window when the SuperGrok API rejects prompts over 1M; auto-compaction and context usage now work from the 1M window ([#15443](https://github.com/Linxira-OS/linxira-zeta/pull/15443) by [@will-bogusz](https://github.com/will-bogusz))
- Fixed trailing-dot `localhost.` and `*.local.` custom endpoints losing local-backend compatibility settings ([#15798](https://github.com/Linxira-OS/linxira-zeta/issues/15798)).
- Fixed OpenCode Go's `deepseek-flash` alias showing $0, unknown limits, and no reasoning instead of the V4.1 Flash rate card and capabilities ([#15357](https://github.com/Linxira-OS/linxira-zeta/issues/15357))
- Fixed OpenCode Go's Gemini 4 Argon Contributor failing with an unsupported protocol and thinking level; it now uses the native Gemini endpoint ([#15722](https://github.com/Linxira-OS/linxira-zeta/issues/15722))
- Fixed Devin Claude and GPT-5.6 through GPT-6 models pricing prompt-cache writes at $0; they now use Devin's published rate of 1.25x input, and Adaptive uses its input rate ([#14891](https://github.com/Linxira-OS/linxira-zeta/pull/14891) by [@eggpeat](https://github.com/eggpeat)).
- Fixed Devin GPT-5.4 through GPT-6.1, Gemini Pro, and Grok 4.5 through 4.7 models missing the long-context price tiers Devin publishes above 272K and 200K prompt tokens ([#14891](https://github.com/Linxira-OS/linxira-zeta/pull/14891) by [@eggpeat](https://github.com/eggpeat)).
- Fixed Devin Fusion pairings ignoring their lead model's rules, including its cache-write rate and long-context tier ([#14891](https://github.com/Linxira-OS/linxira-zeta/pull/14891) by [@eggpeat](https://github.com/eggpeat)).
- Fixed Kilo and NanoGPT models showing stale or missing prices (for example Gemini 4 Argon at $4/$20 instead of $2/$10, and many models at $0); prices now come from each gateway's live model list ([#15623](https://github.com/Linxira-OS/linxira-zeta/pull/15623) by [@eggpeat](https://github.com/eggpeat))
- Fixed NanoGPT models showing their raw id as the name and no context window (disabling auto-compaction) when the bundled catalog lacked them; names, context windows and output limits now come from NanoGPT's live model list ([#15623](https://github.com/Linxira-OS/linxira-zeta/pull/15623) by [@eggpeat](https://github.com/eggpeat))
- Applied `max-image-dimension` and `max-image-payload-bytes` to Google API models, and declared the 5 MiB per-image limit of Claude on Google Antigravity ([#15444](https://github.com/Linxira-OS/linxira-zeta/pull/15444) by [@will-bogusz](https://github.com/will-bogusz))
- Fixed local token counts for OpenAI GPT-5 and later models (Codex, OpenAI, Azure, OpenRouter, Copilot and other hosts) reading about 12% low: their text is now counted with o200k_base instead of a bytes/4 estimate ([#15447](https://github.com/Linxira-OS/linxira-zeta/pull/15447) by [@will-bogusz](https://github.com/will-bogusz))

### Added

- Added the `request-encodings`, `request-encoding-rejection`, and `endpoint-hosts` rule axes, `resolveRequestCompression(model, url)`, and `isCatalogEndpointUrl(model, url)`, declaring which providers' own endpoints decode compressed request bodies: official Anthropic API (gzip), Codex backend (zstd), and GitHub Copilot's API hosts (zstd, then gzip); Moonshot's China host counts as its own endpoint ([#16086](https://github.com/Linxira-OS/linxira-zeta/pull/16086) by [@H4vC](https://github.com/H4vC))
- Added `keep-bundled-names` catalog attribute to preserve static model display names during discovery
- Updated `openai-codex` provider configuration to prevent model name regressions during live discovery
- Added Muse Wonder (`muse-wonder-1.0`) to Meta and Muse Code with its `minimal`–`max` effort ladder and pricing
- Added the `thinking-unverified` rule axis: on hosts whose model list carries no capability metadata (Meta, Muse Code), unrecognized models now offer an opt-in thinking ladder (`ThinkingConfig.unverified`) instead of none
- Added `thinking-unverified` axis for offering reasoning ladders on unclassified model IDs
- Added `Muse Wonder 1.0` model definition to Meta provider

### Changed

- Updated model definitions and compatibility rules for provider metadata

### Removed

- Removed the Codex `toolMode` model field (`code_mode_only`); Codex discovery no longer maps `tool_mode`

## [1.2.0] - 2026-10-12

- 版本线推进至 1.2.0；本版无独立用户可见变化。

## [1.1.27] - 2026-10-07

- 版本线推进至 1.1.27；本版无独立用户可见变化。

## [1.1.24] - 2026-10-03

- xai-oauth 模型目录对账（移除 v18.4.11 regen 未入种条目）；bundled==seeded 一致性测试加固。

## [1.1.22] - 2026-09-30

- 随 1.1.22 版本线发布;无面向用户的行为变化。
