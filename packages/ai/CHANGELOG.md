## [Unreleased]

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [19.3.0] - 2026-11-28

### Breaking Changes

- Removed `KnownProvider` and `OAuthProvider`. Use `Provider` and `OAuthProviderId`, respectively; provider IDs are plain strings.
- Rename OpenAI `promptCache.breakpoint` from `latest-stable-message` to `message-boundaries` in your configuration. Explicit caching now marks the leading instructions, each user message, and each consecutive group of tool outputs so later requests can reuse cached prefixes. Nested gateway cache markers are rejected ([#12880](https://github.com/can1357/oh-my-pi/pull/12880) by [@ZenAlexa](https://github.com/ZenAlexa)).
- Import the `SPEECH_FORMATS` value from `@oh-my-pi/pi-catalog/types`. The `SpeechFormat` type is still exported by this package ([#19183](https://github.com/can1357/oh-my-pi/pull/19183) by [@Xytronix](https://github.com/Xytronix)).

### Added

- Added encryption at rest for SQLite credentials, backed by the OS credential vault. Set `encrypt: true` on `SqliteAuthCredentialStore.open()` or `.unlock()` to enable it, or `encrypt: false` to decrypt existing credentials and stop using the vault. The `"auto"` mode preserves an existing store’s mode and encrypts a new store only if the vault is available without prompting. Local `agent.db` uses `"auto"` unless overridden by `auth.encrypt` or `OMP_AUTH_ENCRYPT`. macOS builds without a Team ID signature do not access the vault.
- `omp usage` now reports Venice USD and DIEM balances, available bundled credits, and the DIEM epoch reset with a regular API key ([#20701](https://github.com/can1357/oh-my-pi/pull/20701) by [@dagurval](https://github.com/dagurval)).
- Added xAI speech-to-text transcription (`xai-stt`), including through the authentication gateway ([#19184](https://github.com/can1357/oh-my-pi/pull/19184) by [@Xytronix](https://github.com/Xytronix)).
- Mock provider responses can set `upstreamModel` to report a serving model different from the one requested ([#20466](https://github.com/can1357/oh-my-pi/pull/20466) by [@byhow](https://github.com/byhow)).
- Devin models now support the `priority` service tier for faster inference at the corresponding priority price.
- `synthesizeSpeech` uses the model’s configured voice when none is requested. Use `speechModelSupportsFormat` to check which audio formats a model supports via `Model.speechFormats` ([#19183](https://github.com/can1357/oh-my-pi/pull/19183) by [@Xytronix](https://github.com/Xytronix)).
- Added `kimi-code-global` support for streaming and quota reporting through Kimi Code’s global region ([#15889](https://github.com/can1357/oh-my-pi/pull/15889) by [@z80dev](https://github.com/z80dev), [#20509](https://github.com/can1357/oh-my-pi/pull/20509) by [@digi4care](https://github.com/digi4care)).
- Added the `onDiscardedAttempt` stream callback to track attempts discarded during safe retries that may still incur charges. Attempts with neither token usage nor charges are omitted ([#20667](https://github.com/can1357/oh-my-pi/issues/20667), [#20806](https://github.com/can1357/oh-my-pi/pull/20806) by [@wapenshaw](https://github.com/wapenshaw)).
- Factory Droid now supports `xhigh` thinking on Gemini models that offer it, such as Gemini 4 Neon ([#19841](https://github.com/can1357/oh-my-pi/issues/19841)).
- Set `PI_ANTHROPIC_OAUTH_CALLBACK_PORT` to override the Anthropic OAuth callback port. The default is `54545`; use `0` to select a free port automatically ([#14135](https://github.com/can1357/oh-my-pi/issues/14135)).
- Added the `sign-out` provider hook and `OAuthApi.signOut`. Removing a login now runs the provider’s hook to clear secrets stored outside the credential store and revoke the OAuth grant.

### Changed

- GitHub Copilot now distinguishes AI-credit billing from premium-request billing. Claude and GPT replies record server-reported AI-credit charges and their token-type breakdown in `usage.aiu`, or set `usage.aiuMissing` when no charge was reported. AI-credit accounts show “AI Credits” in quota reports and omit `usage.premiumRequests` estimates; request-billed accounts retain their existing reporting, and accounts with unknown billing still retain the estimate ([#20667](https://github.com/can1357/oh-my-pi/issues/20667), [#20806](https://github.com/can1357/oh-my-pi/pull/20806) by [@wapenshaw](https://github.com/wapenshaw), [#20807](https://github.com/can1357/oh-my-pi/pull/20807) by [@wapenshaw](https://github.com/wapenshaw)).
- GitHub Copilot’s `gpt-6.2-sol` now defaults to detailed reasoning summaries to avoid blank summaries. Explicit settings still take precedence ([#20804](https://github.com/can1357/oh-my-pi/pull/20804) by [@wapenshaw](https://github.com/wapenshaw)).
- xAI text-to-speech now supports configurable playback speed, PCM output, and inputs up to 60,000 characters.
- The tool-call loop guard now catches repeated calls that differ only in numeric arguments when the assistant repeats its text, without interrupting pagination or work across distinct file paths ([#13426](https://github.com/can1357/oh-my-pi/pull/13426) by [@nick-maderight](https://github.com/nick-maderight)).

### Fixed

- Codex accounts with only a weekly quota are no longer deprioritized by the 85% short-window usage guard ([#20958](https://github.com/can1357/oh-my-pi/issues/20958)).
- Codex now fires `after_provider_response` for extensions, providing SSE response metadata and one upgrade notification per WebSocket connection ([#20952](https://github.com/can1357/oh-my-pi/issues/20952)).
- OpenAI Responses retries after an empty completion keep their original provider session without restoring it for subsequent turns after a model switch ([#20858](https://github.com/can1357/oh-my-pi/pull/20858) by [@JustasMasiulis](https://github.com/JustasMasiulis)).
- Fixed DeepSeek requests failing after a tool result quoted reserved chat-template tokens ([#20832](https://github.com/can1357/oh-my-pi/pull/20832) by [@dany-on-demand](https://github.com/dany-on-demand)).
- Usage checks no longer send private gateway credentials to a built-in provider’s public quota service.
- Authentication-gateway (`pi-native`) requests no longer send unsupported options, including `providerOptions`, `cwd`, and fallback-credit replay bodies.
- Speech synthesis now raises `ProviderHttpError` if a successful HTTP response contains JSON instead of audio, using the reported error status or `502` if none is provided ([#19183](https://github.com/can1357/oh-my-pi/pull/19183) by [@Xytronix](https://github.com/Xytronix)).
- `omp usage` now reports Kimi Code plan limits for API-key-only logins, including global-region keys ([#12405](https://github.com/can1357/oh-my-pi/pull/12405) by [@evanmaranzano](https://github.com/evanmaranzano), [#20509](https://github.com/can1357/oh-my-pi/pull/20509) by [@digi4care](https://github.com/digi4care)).
- Signing back in to an MCP OAuth server now clears the disabled credential left by a failed refresh ([#20627](https://github.com/can1357/oh-my-pi/issues/20627)).
- Fixed GitHub Copilot Claude replies being replaced by a cached-data-not-found placeholder ([#20678](https://github.com/can1357/oh-my-pi/issues/20678)).
- `/session pin` now preserves the selected account even when automatic account selection is already in progress ([#20634](https://github.com/can1357/oh-my-pi/issues/20634), [#20638](https://github.com/can1357/oh-my-pi/pull/20638) by [@roboomp](https://github.com/roboomp)).
- OpenAI Responses and Codex now record provider-reported `input_transformations` on the message ([#19721](https://github.com/can1357/oh-my-pi/issues/19721)).
- Vertex AI API-key requests now honor `GOOGLE_CLOUD_PROJECT`, allowing access to models published only in the global location ([#18827](https://github.com/can1357/oh-my-pi/issues/18827)).
- Fixed OAuth login on Android and Termux when the app cannot enumerate network interfaces ([#16127](https://github.com/can1357/oh-my-pi/issues/16127)).
- Anthropic streaming rate limits now report HTTP `429` even after text has started streaming. Overload errors before output report `529` ([#20835](https://github.com/can1357/oh-my-pi/pull/20835) by [@sjawhar](https://github.com/sjawhar)).
- The tool-call loop guard now stops repeated turns that call only nonexistent tools, even when the tool names or arguments vary ([#10876](https://github.com/can1357/oh-my-pi/issues/10876)).
- OpenCode Zen free models now show an explanation and point to `/model` instead of rejecting and disabling stored keys. Those keys remain usable for paid models ([#12306](https://github.com/can1357/oh-my-pi/issues/12306)).
- Fixed Anthropic rejecting follow-up requests after an interrupted Claude turn replayed unsigned reasoning as plain text ([#19740](https://github.com/can1357/oh-my-pi/issues/19740)).
- Authentication-gateway requests now honor configured `Authorization` headers regardless of capitalization and fall back to the API key if the header is empty or absent ([#20472](https://github.com/can1357/oh-my-pi/pull/20472) by [@enieuwy](https://github.com/enieuwy)).
- Inference requests canceled while their bodies are being prepared are no longer sent.
- Reasoning-loop detection now handles Chinese, Japanese, Thai, and other unspaced writing systems without mistaking recurring English terms for loops ([#20096](https://github.com/can1357/oh-my-pi/issues/20096)).
- Claude usage reports now label premium Team seats “Team 5x” rather than “Max 5x.”
- OpenCode Go usage limits remain visible when using first-party models such as Gemini and Jev.
- Devin sessions now switch to another stored login when the active login has exhausted its weekly quota and has no on-demand balance, instead of continuing to fail requests ([#20524](https://github.com/can1357/oh-my-pi/pull/20524) by [@will-bogusz](https://github.com/will-bogusz)).

### Removed

- Removed the paused Google Antigravity provider (`google-antigravity`) and the Gemini CLI Cloud Code Assist transport (`google-gemini-cli`). Gemini remains available through a Gemini API key or Vertex AI.

## [19.2.1] - 2026-11-25

### Added

- Fast-tier requests now prefer eligible credentials, including Codex plans with Ultrafast, Claude accounts with fast mode, and stored or environment API keys. Eligible accounts continue serving on paid overage and within their reserve, while normal load balancing resumes when the requested tier is unavailable or refused.

### Changed

- Embeddings, transcription, and video errors now present upstream error messages clearly when available instead of exposing raw JSON response bodies.

### Fixed

- Fixed Codex requests incorrectly sending a service tier to accounts whose plans do not support it.
- Successful OAuth token refreshes now restore normal account selection after a temporary refresh outage.

## [19.2.0] - 2026-11-25

### Breaking Changes

- `PI_CODEX_ZSTD` is replaced by `PI_REQUEST_COMPRESSION`; set `PI_REQUEST_COMPRESSION=0` to send Codex (and every other) request body uncompressed ([#16086](https://github.com/Linxira-OS/linxira-zeta/pull/16086) by [@H4vC](https://github.com/H4vC))

### Added

- Added the `liquid-systemone` judgment API for Liquid AI's decision models, which rejects image sets over Liquid's 10,000 32×32-patch request cap before sending ([#18076](https://github.com/Linxira-OS/linxira-zeta/issues/18076), [#18100](https://github.com/Linxira-OS/linxira-zeta/pull/18100) by [@SuperUserA](https://github.com/SuperUserA))
- Added the `nace-systemone` judgment API for Nace's Drex decision models, which sends images as Drex's top-level `images` data URLs and replaces the base64 image, audio, video and PDF data URLs that Drex rejects in judged text with a description ([#18950](https://github.com/Linxira-OS/linxira-zeta/pull/18950) by [@alphastorm](https://github.com/alphastorm))
- Added support for `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` on the `anthropic` provider: when set, requests omit pre-release fields (`context_management`, beta tool fields such as `strict` and `defer_loading`, task budgets, structured-output format, `thinking.block_binding`, and Anthropic server compaction) along with their beta headers, so `ANTHROPIC_BASE_URL` gateways that reject them keep working ([#15458](https://github.com/Linxira-OS/linxira-zeta/pull/15458) by [@H4vC](https://github.com/H4vC))
- Added `reachesOfficialEndpoint(model)`: whether a request to the model reaches the official endpoint its compat was built for, following `ANTHROPIC_BASE_URL` and Foundry's `FOUNDRY_BASE_URL` reroutes of first-party Anthropic models ([#15434](https://github.com/Linxira-OS/linxira-zeta/pull/15434) by [@will-bogusz](https://github.com/will-bogusz))
- Added `AssistantMessage.elidedOutputTokens`, the visible output tokens a history rewrite (shake) has removed from the turn, which `usage.output` still counts ([#15446](https://github.com/Linxira-OS/linxira-zeta/pull/15446) by [@will-bogusz](https://github.com/will-bogusz))

### Changed

- Released as part of Zeta 1.5.11; no package-specific user-visible changes.

### Fixed

- Fixed OpenAI Codex credentials limited to one ChatGPT workspace per email: a personal Plus/Pro plan and a Team/Enterprise seat under the same email now coexist in the auth store — with separate rotation and usage pools — instead of the second login silently replacing the first. The workspace (`chatgpt_account_id`) is captured as the credential's org at login with the plan type as its display label, and two members of one workspace keep separate rows ([#2966](https://github.com/Linxira-OS/linxira-zeta/issues/2966)).
- Fixed Devin total-token usage omitting cache reads and cache writes.
- Fixed model switches to Devin rejecting foreign provider response IDs, reasoning signatures, and empty interrupted turns as invalid Cascade history.
- Classified zero-output Devin `invalid_argument` trailers as context overflow when the serialized message history is already large, routing cumulative tool-output payload failures through context maintenance—including artifact-backed shake rescue—instead of retrying the same rejected history.

Older entries are archived in [packages/ai/CHANGELOG.md@de21c0ac454b](https://github.com/Linxira-OS/linxira-zeta/blob/de21c0ac454b1a66d8dfff32b0ed4751a08f809b/packages/ai/CHANGELOG.md).

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [1.5.42] - 2026-12-26

- No user-visible changes.

## [1.5.41] - 2026-12-25

- No user-visible changes in this release.

## [1.5.40] - 2026-12-24

- No user-visible changes in this release.

## [1.5.39] - 2026-12-24

- No user-visible changes in this release.

## [1.5.38] - 2026-12-23

### Fixed

- Repository metadata now names the canonical `Linxira/linxira-zeta` GitHub repository so npm trusted publishing and provenance checks match GitHub Actions.

## [1.5.37] - 2026-12-22

### Added

- Audio input content accepts declared format/sample rate, known duration, and local source path so providers can enforce request-duration budgets and keep omitted recordings re-readable.

### Fixed

- JSON Schema `pattern` and `patternProperties` compile in Unicode mode (supporting `\p{...}`) with legacy fallback and diagnostics for invalid expressions.

## [1.5.36] - 2026-12-22

- Version follows the Zeta 1.5.36 release; no package-specific user-facing change.

## [1.5.35] - 2026-12-20

### Fixed

- Google account-verification 403 responses are classified as account-scoped policy denials, and upstream HTTP/2 stream and truncated-stream gateway errors are retried as transient instead of treated as terminal failures.
- Codex stream close emits balanced `text_end`/`thinking_end` events with a content snapshot so partial blocks remain inspectable after the caller resets output.

## [1.5.34] - 2026-12-20

### Fixed

- Antigravity CLI transport/OAuth and macOS Perplexity credential helpers spawn hidden on Windows so they never flash a console window.

## [1.5.33] - 2026-12-17

### Added

- `UserMessage.promptOrigin` marks locally expanded slash commands or file prompt templates for analytics while remaining absent from provider payloads.

## [1.5.32] - 2026-12-17

### Added

- Added provider-native audio/video input across OpenAI Responses, Moonshot/Kimi, StepFun, and Gemini, including client-executed `video_read`, StepFun `stepfile://` uploads, and Gemini Files API video references.
- Added media runners for MiniMax speech and video, OpenAI chat-audio, Tencent ASR, and Volcengine ASR, plus local media probes and audio spectrogram fallback.

### Changed

- Gemini malformed function-call arguments are reported as `MalformedFunctionCall` and omitted with their paired results from replay; Anthropic API-key low-credit HTTP 400 responses are classified as billing/usage-limit errors.
- Credential selection returns last-known usage reports immediately and refreshes expired reports in the background.

## [1.5.31] - 2026-12-15

### Fixed

- `x-should-retry: false` responses skip same-model retries and proceed directly to the fallback chain.
- MCP tool schemas with a parameter named `properties` are preserved through Codex schema adaptation.

## [1.5.30] - 2026-12-14

- Version follows the Zeta 1.5.30 release; no package-specific user-facing change.

## [1.5.29] - 2026-12-14

### Fixed

- Released with Zeta 1.5.29; no package-specific API change.

## [1.5.28] - 2026-12-13

### Fixed

- Released with Zeta 1.5.28; no package-specific API change.

## [1.5.27] - 2026-12-12

### Changed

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

- Codex OAuth login retries the registered fallback callback port, and rotated credentials are disabled only when the stored snapshot still matches.

## [1.5.22] - 2026-12-05

### Changed

- Kept package metadata and runtime contracts aligned with the Zetacode 1.5.22 release.

## [1.5.21] - 2026-12-03

### Changed

- Kept provider streaming and runtime contracts aligned with the TSP 1.5.21 release.

## [1.5.20] - 2026-12-01

### Fixed

- Restored provider fallback chains and reasoning-envelope replay for the 1.5.20 runtime.

## [1.5.19] - 2026-11-30

### Changed

- Aligned provider, auth, and caching behavior with the OMP 19.3 runtime integration.
- Version 1.5.17 lockstep release; no package-specific source change.
- Included in Zeta 1.5.13; no package-specific user-visible changes.

### Fixed

- With several Devin logins, omp now prefers a login with daily or weekly quota left; a login past its quota that its on-demand balance still funds comes next, and one with no balance is skipped until its quota resets ([#19929](https://github.com/Linxira-OS/linxira-zeta/pull/19929) by [@will-bogusz](https://github.com/will-bogusz))
- Devin logins now store the account's email, user id and organization, so two organizations under one email show as two accounts in `omp usage` and `auth.accountPolicies` can name each; sign in again to identify an existing login ([#19928](https://github.com/Linxira-OS/linxira-zeta/pull/19928) by [@will-bogusz](https://github.com/will-bogusz))
- Anthropic requests with no messages now fail locally with the model, provider, and how many messages arrived, instead of a bare `400 "messages is required"` ([#19881](https://github.com/Linxira-OS/linxira-zeta/pull/19881) by [@FnSGit](https://github.com/FnSGit))
- Usage reports of a provider an extension registers now survive across omp processes. Registering a provider's first usage adapter no longer discards the reports another process cached for it, so each new session stops re-probing the provider's usage endpoint; replacing an existing adapter still invalidates them ([#20030](https://github.com/Linxira-OS/linxira-zeta/pull/20030) by [@ahsanatha](https://github.com/ahsanatha))

## [1.5.19] - 2026-11-30

### Changed

- Version 1.5.18 lockstep release; no package-specific source change.

## [1.5.19] - 2026-11-30

### Added

- Added scoped clients to `startAuthGateway` (`clients`, `setClients`): each client bearer is limited to its own models and OAuth accounts, with no fallback to other accounts or API keys, and request log lines name the client and the credential a request started on ([#5098](https://github.com/Linxira-OS/linxira-zeta/issues/5098), [#15900](https://github.com/Linxira-OS/linxira-zeta/pull/15900) by [@alphastorm](https://github.com/alphastorm))
- Added experimental native image judgments for TypeSafe Jev's `jev-latest`, `jev-preview`, `jev-1.13.0`, and `jev-1.14.0`, plus OpenRouter's `typesafe/jev-1.13`, `typesafe/jev-1.14`, and `~typesafe/jev-latest` models; images outside Jev's documented size bounds fall through to a vision chat judge instead of failing ([#15887](https://github.com/Linxira-OS/linxira-zeta/pull/15887) by [@anatoli-tsinovoy](https://github.com/anatoli-tsinovoy))

### Changed

- Included in Zeta 1.5.12; no package-specific user-visible changes.

### Fixed

- Fixed sequential-cutoff reasoning summaries duplicating section headers across Codex reasoning items by tracking the cumulative summary response-globally, so replayed sections and replay-only items no longer re-emit text earlier thinking blocks already streamed.

Older entries are archived in [packages/ai/CHANGELOG.md@15b63dda377c](https://github.com/Linxira-OS/linxira-zeta/blob/15b63dda377c99cead82ce07d5aac567f2b413b3/packages/ai/CHANGELOG.md).

## [1.5.16] - 2026-11-28

### Changed

- Version 1.5.16 lockstep release; no package-specific source change.

## [1.5.15] - 2026-11-27

### Added

- Exported `shouldDropTruncatedThinkingOnlyAssistant` from `providers/transform-messages`, `isColdReplayableResponsesTurn` from `providers/openai-shared` and the new `openAIResponsesReplaysNativeHistory` from `providers/openai-responses`, so local token estimates can follow which turns replay drops and whether a session replays native history ([#15447](https://github.com/Linxira-OS/linxira-zeta/pull/15447) by [@will-bogusz](https://github.com/will-bogusz))
- Added image support for native OpenAI Decisions and Workers AI judgments, prompted vision chat, and auth-gateway System One requests; images exceeding a judgment API's documented caps (e.g. Clef's 4 images, 4 MiB each) are rejected locally ([#15471](https://github.com/Linxira-OS/linxira-zeta/pull/15471) by [@anatoli-tsinovoy](https://github.com/anatoli-tsinovoy)).
- `isSurvivingAssistant` in `providers/transform-messages`: whether an assistant turn reaches a replay, malformed tool calls dropped first, so callers outside `transformMessages` pick the same latest turn ([#15791](https://github.com/Linxira-OS/linxira-zeta/pull/15791) by [@will-bogusz](https://github.com/will-bogusz))

## [1.5.10] - 2026-11-19

### Breaking Changes

- Removed the public `isXdDevicePath` export from `providers/cursor-pi-args`. Ranged reads of `xd://` documents now use the standard line-selector behavior.

### Added

- Added automatic detection of thinking capabilities for previously unknown models, with persistent results and support for alternate effort and token-budget request formats.
- Added the Antigravity CLI ACP provider with managed installation, Google sign-in, refreshable distributed credentials, host tools, and retained conversations across tool steps and history changes.
- Added `setUnpausedProviders()` to `@linxiraos/pi-ai/oauth`, allowing applications to re-enable providers paused by authentication rules; loaded credential pools and extension logins recognize the change on their next read.

### Changed

- Updated Vertex AI Gemini requests to use the v1beta1 API, restoring support for long Gemini responses.
- Improved Google Antigravity quota recovery so Gemini 4 Argon access can resume after quota or plan changes when shared Gemini capacity is available.
- Improved Amazon Bedrock region selection to honor a configured regional endpoint before falling back to `us-east-1`.

### Fixed

- Fixed slow streaming of Gemma tool calls with large arguments.
- Fixed rate-limit handling for Mistral and other OpenAI-compatible providers so requests with no available allowance fail immediately with an actionable error suggesting a model or plan change.
- Fixed Anthropic OAuth requests for pooled Claude accounts to report accurate device and account information, including after credentials are rotated during a request.
- Fixed Gemini 4 responses that exceed a single output segment across Google, Vertex AI, Gemini CLI, and Antigravity, ensuring long responses continue generating and are delivered as one complete reply.
- Fixed Cursor conversations so hook-added prompt content remains in the current user message and conversation context is correctly preserved across turns.
- Fixed Amazon Bedrock streaming so malformed responses fail promptly and interrupted responses are retried rather than treated as complete.
- Fixed Claude account recovery when usage reports contain only one shared usage window.
- Fixed OpenRouter conversations with Kimi and DeepSeek so reasoning context is preserved when switching models.
- Fixed Xiaomi MiMo Token Plan authentication to use the correct regional endpoint, including for models loaded from bundled or cached configuration.
- Fixed Perplexity sign-in in the login flow and setup wizard, including email-code and browser-based SSO authentication.
- Stopped native judges from retrying gateway errors caused by exhausted upstream credentials while retaining retries for other transient 502 errors.
- Fixed simple completion and authenticated gateway chat routes so supported providers receive stop-sequence and frequency-penalty settings.
- Fixed Muse sessions after credential changes, key rotation, or idle resume so subsequent turns can continue normally.

## [1.5.2] - 2026-11-13

### Added

- Added the `google-decisions` judgment API for Google's Gemini Decisions API (`gemini-decision-1`), with text and image input ([#19060](https://github.com/Linxira-OS/linxira-zeta/pull/19060) by [@kevcube](https://github.com/kevcube))
- Added `apiKey` to successful `OAuthAccessResolution` results from `oauth.accessById()` and `oauth.accessAll()`: the key normal requests send for that account, which differs from `accessToken` for providers with structured credentials ([#19030](https://github.com/Linxira-OS/linxira-zeta/pull/19030) by [@Xytronix](https://github.com/Xytronix))
- Added an optional `exemptionAlias` to `ToolCallLoopGuard` so transport calls can match the dispatched tool's name in `exemptTools` ([#18860](https://github.com/Linxira-OS/linxira-zeta/issues/18860))

### Fixed

- Fixed a spent Codex account retrying every minute for days when its siblings were only refused the requested model: their short model-policy blocks no longer count as a sibling becoming available, so the usage-limit wait follows the spent account's reset and model fallback can take over ([#17637](https://github.com/Linxira-OS/linxira-zeta/issues/17637), [#19019](https://github.com/Linxira-OS/linxira-zeta/pull/19019) by [@wolfiesch](https://github.com/wolfiesch))
- Auth-gateway client tokens (`serve --clients`) can no longer set who a request is from, who pays, or how the gateway reaches the provider: chat routes drop their request headers, `userProfileId`, `initiatorOverride`, `metadata`, `serviceTier`, `cacheRetention` and the other gateway-only options, while the gateway token keeps them ([#19067](https://github.com/Linxira-OS/linxira-zeta/pull/19067) by [@alphastorm](https://github.com/alphastorm))
- Fixed the auth gateway's `/v1/pi/stream` dropping `taskBudget`, `include` and `anthropicPrefixMismatchBehavior`, which its other chat routes accept ([#19067](https://github.com/Linxira-OS/linxira-zeta/pull/19067) by [@alphastorm](https://github.com/alphastorm))
- Fixed requests to Vertex AI Mistral partner models (`mistral-medium-3`, `mistral-small-2503`, `codestral-2`) failing because they were sent in Anthropic's request format ([#19010](https://github.com/Linxira-OS/linxira-zeta/issues/19010), [#19022](https://github.com/Linxira-OS/linxira-zeta/pull/19022) by [@yuzu-octopus](https://github.com/yuzu-octopus))
- Added Gemini's `xhigh` thinking level, sent on the Gemini API and Vertex for models whose ladder exposes it (Gemini 4 Hydrogen).
- Fixed omp failing to start with `ENOTDIR: not a directory, stat '~/.aws/credentials'` when `~/.aws` is a file instead of a directory ([#19083](https://github.com/Linxira-OS/linxira-zeta/pull/19083) by [@iamshatter](https://github.com/iamshatter))

## [1.5.1] - 2026-11-10

- Released as part of Zeta 1.5.2 asset review; no package-specific user-visible changes.

## [1.5.0] - 2026-11-09

- Released as part of Zeta 1.5.0; no package-specific user-visible changes.

## [1.4.13] - 2026-11-08

- Released as part of Zeta 1.4.13.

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

### Breaking Changes

- `isOfficialCodexApiUrl` moved from `@linxiraos/pi-ai` to `@linxiraos/pi-catalog/wire/codex`, next to `CODEX_BASE_URL`, so the catalog's compat resolver classifies Codex endpoints with the same check ([#15434](https://github.com/Linxira-OS/linxira-zeta/pull/15434) by [@will-bogusz](https://github.com/will-bogusz))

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

### Added

- Added `nativeJudgmentImageBounds()`: the image bounds a native judge enforces, its wire's transport limits tightened by the catalog's model bounds
- Added Box judgment questions (`BoxQuestion`/`BoxAnswer`, TypeSafe Jev 1.14+ direct or through OpenRouter): each names the request image it searches by `image` index, and comes back as that image's edges as 0–1 fractions; text, OpenAI Decisions, and Workers AI judges reject them

### Fixed

- Fixed Muse Code usage going stale whenever its 5-hour window sits idle: the idle window now reports as unused, and weekly usage carries over from the last active window until its reset ([#16193](https://github.com/Linxira-OS/linxira-zeta/pull/16193) by [@eggpeat](https://github.com/eggpeat))
- Fixed DeepSeek tool calls never running when the model writes them as chat-template tokens with `_` in place of `▁`, a missing `｜`, or no per-call close (e.g. `<｜tool_calls_begin｜>…<｜tool_calls_end｜>`): they now run as tool calls, and any that still cannot be parsed are removed from history and reported to the model as a failed call ([#16216](https://github.com/Linxira-OS/linxira-zeta/pull/16216) by [@H4vC](https://github.com/H4vC))

## [1.3.0] - 2026-10-18

### Fixed

- Fixed every request failing behind a TLS-inspecting proxy that refuses compressed uploads: a 400/403/415 whose body is not JSON, or the Anthropic API's "request body is not valid JSON" after a proxy drops `Content-Encoding`, now resends the body uncompressed and stops compressing for that host ([#16108](https://github.com/Linxira-OS/linxira-zeta/pull/16108) by [@alphastorm](https://github.com/alphastorm))
- Fixed Claude on Google Antigravity failing every turn with "image exceeds 5 MB maximum" once a large image entered the conversation; images are now downscaled to the host's limits before sending, as on the Anthropic API ([#15444](https://github.com/Linxira-OS/linxira-zeta/pull/15444) by [@will-bogusz](https://github.com/will-bogusz))
- Fixed Codex cybersecurity policy errors incorrectly retrying without Daybreak and disabling it for subsequent requests, while preserving retries without Daybreak when access is rejected ([#15472](https://github.com/Linxira-OS/linxira-zeta/pull/15472) by [@taibenvenuti](https://github.com/taibenvenuti))
- Fixed Codex-hosted image generation ignoring the requested `aspect_ratio`/`image_size`, and `3:2`/`2:3` requests sending no size to OpenAI image models ([#15601](https://github.com/Linxira-OS/linxira-zeta/pull/15601) by [@chulmin-dev](https://github.com/chulmin-dev))
- Fixed Claude subagents failing to return structured results when `yield` arguments arrived as invalid JSON ([#15605](https://github.com/Linxira-OS/linxira-zeta/pull/15605) by [@farnoy](https://github.com/farnoy))
- Fixed turns stopping instead of retrying when a gateway reports its upstream WebSocket closed before `response.completed` ([#15628](https://github.com/Linxira-OS/linxira-zeta/pull/15628) by [@nqrwhal](https://github.com/nqrwhal)).
- Fixed Claude on Google Vertex ignoring `cacheRetention: "long"`: prompt caches now get the 1h TTL instead of expiring after 5 minutes, and the `extended-cache-ttl` beta (which Vertex rejects) is never sent there ([#15505](https://github.com/Linxira-OS/linxira-zeta/pull/15505) by [@hpost](https://github.com/hpost))
- Fixed Gemini tool continuations failing on OpenAI-compatible gateways that return `reasoning_signature`, including restored sessions ([#15678](https://github.com/Linxira-OS/linxira-zeta/pull/15678) by [@Zzz141592653](https://github.com/Zzz141592653))
- Fixed Cursor sessions failing every rebuilt request with `PROVIDER_ERROR` after the server re-sent a tool call: the call is recorded once, and histories that already repeat it replay it once with its latest result ([#15749](https://github.com/Linxira-OS/linxira-zeta/issues/15749))
- Fixed Cursor turns cut off mid-stream failing every retry with `PROVIDER_ERROR` until you sent a new message; the retry now starts a fresh Cursor conversation ([#15830](https://github.com/Linxira-OS/linxira-zeta/issues/15830))
- Fixed malformed image-generation inputs being forwarded to providers or reported as credential/upstream errors ([#15765](https://github.com/Linxira-OS/linxira-zeta/pull/15765) by [@anatoli-tsinovoy](https://github.com/anatoli-tsinovoy)).
- Fixed broker-backed auth-gateway processes retaining a cache entry for every distinct client session indefinitely under sustained traffic ([#15841](https://github.com/Linxira-OS/linxira-zeta/issues/15841)).
- Fixed turns ending on a pinned error when a provider reports "temporarily unavailable" or finishes with an `unknown`, `other` or `unspecified` finish reason: these now retry automatically ([#15424](https://github.com/Linxira-OS/linxira-zeta/pull/15424) by [@lockwo](https://github.com/lockwo))
- Fixed parallel tool calls failing with "Tool call arguments are not valid JSON" on some OpenAI-compatible gateways, such as Gemini ([#15682](https://github.com/Linxira-OS/linxira-zeta/pull/15682) by [@Zzz141592653](https://github.com/Zzz141592653))
- Fixed Anthropic fallback-credit redemption losing its credit on errors that only mention `400` in their text, such as an overload message ([#15702](https://github.com/Linxira-OS/linxira-zeta/pull/15702) by [@H4vC](https://github.com/H4vC))
- Fixed Anthropic fallback-credit redemption sending an extra `fallback-credit-2026-06-01` beta when the refused request used a newer one ([#15702](https://github.com/Linxira-OS/linxira-zeta/pull/15702) by [@H4vC](https://github.com/H4vC))
- Fixed Anthropic fallback-credit redemptions failing when the refused turn included unsigned thinking ([#15702](https://github.com/Linxira-OS/linxira-zeta/pull/15702) by [@H4vC](https://github.com/H4vC))
- Fixed turns ending without automatic retry when a gateway forwards Go's `use of closed network connection` transport error; it now retries like other dropped connections ([#15385](https://github.com/Linxira-OS/linxira-zeta/issues/15385))
- Fixed Codex SSE streams failing with an abort instead of retrying when the first event stalls ([#15542](https://github.com/Linxira-OS/linxira-zeta/issues/15542))
- Fixed Codex (ChatGPT subscription) requests with reasoning disabled, such as judges, titles, commit messages, and thinking `off`, leaving effort to the server default; they now send the lowest supported effort, or `none` where the model accepts it ([#15514](https://github.com/Linxira-OS/linxira-zeta/issues/15514))
- Fixed a Codex account whose token OpenAI rejects (401/403) continuing to show its last quota as healthy; `omp usage` now drops the stale report and `omp auth-gateway check` reports the credential as failing ([#15439](https://github.com/Linxira-OS/linxira-zeta/issues/15439))
- Fixed usage reports being served indefinitely while their provider keeps failing; the last successful report is now shown for at most 24 hours after it was fetched ([#15439](https://github.com/Linxira-OS/linxira-zeta/issues/15439))
- Fixed Responses requests 400ing (DeepSeek: "The `reasoning_text` in the thinking mode must be passed back to the API") after a tool call whose arguments were invalid JSON: the call is now replayed with its parse diagnostic instead of being dropped and leaving a trailing `[Orphan tool result]` note ([#15568](https://github.com/Linxira-OS/linxira-zeta/issues/15568))
- Fixed DeepSeek on OpenAI-compatible gateways leaving doubled-pipe DSML markup (`</｜｜DSML｜｜parameter>`) in assistant text and reasoning ([#15485](https://github.com/Linxira-OS/linxira-zeta/issues/15485))
- Fixed sessions failing every request with `400 … thinking or redacted_thinking blocks in the latest assistant message cannot be modified` after a response fell back to another model mid-turn (e.g. through a gateway that opts into Anthropic server-side fallback); the turn now replays one model's reasoning, and a session already stuck on such a turn recovers by dropping that turn's reasoning and retrying ([#15654](https://github.com/Linxira-OS/linxira-zeta/pull/15654) by [@abilliontokens](https://github.com/abilliontokens))
- Fixed `omp auth-gateway`'s Anthropic `/v1/messages` stream misnumbering content blocks after a redacted reasoning block, which misrouted every later delta in index-addressed clients ([#15654](https://github.com/Linxira-OS/linxira-zeta/pull/15654) by [@abilliontokens](https://github.com/abilliontokens))
- Fixed error results from non-first-party providers regaining partial output the provider had discarded; an error with empty content now stays empty ([#14516](https://github.com/Linxira-OS/linxira-zeta/issues/14516), [#14572](https://github.com/Linxira-OS/linxira-zeta/pull/14572) by [@oleg494](https://github.com/oleg494))
- Fixed the auth gateway's `POST /v1/audio/speech` answering 502 for requests the speech adapter rejects (unsupported format, over-long input); they now get 400 `invalid_request_error` ([#14508](https://github.com/Linxira-OS/linxira-zeta/pull/14508) by [@F0Rextasy](https://github.com/F0Rextasy))
- Fixed a single-string tool call with two or more mislabelled string fields silently dispatching whichever field came first in the JSON; such ambiguous calls now fail validation and the model sees its own arguments back ([#14414](https://github.com/Linxira-OS/linxira-zeta/pull/14414) by [@F0Rextasy](https://github.com/F0Rextasy))
- Fixed GLM-5.2 on Ollama Cloud losing its reasoning between turns; Ollama Cloud now keeps assistant thinking in history for models verified to accept it ([#14440](https://github.com/Linxira-OS/linxira-zeta/pull/14440) by [@Dante-dan](https://github.com/Dante-dan))
- Fixed GPT Image generation and edits failing on gateways that validate request parameters, such as LiteLLM; `response_format` is no longer sent to GPT Image models ([#14619](https://github.com/Linxira-OS/linxira-zeta/pull/14619) by [@jimhester](https://github.com/jimhester))
- Fixed OpenRouter errors such as "Access denied by security policy" dropping the routed upstream's own explanation from `error.metadata.raw` ([#10906](https://github.com/Linxira-OS/linxira-zeta/issues/10906), [#14435](https://github.com/Linxira-OS/linxira-zeta/pull/14435) by [@F0Rextasy](https://github.com/F0Rextasy))
- Fixed GitHub Copilot usage reporting an AI-credit allowance as "Premium Requests" in request units; the unit each billing item reports is now honoured ([#13849](https://github.com/Linxira-OS/linxira-zeta/issues/13849), [#14501](https://github.com/Linxira-OS/linxira-zeta/pull/14501) by [@F0Rextasy](https://github.com/F0Rextasy))
- Fixed an OpenAI-compatible server's `finish_reason: "repetition"` or `stop_reason: "repetition_detected"` not being treated as a thinking loop, so the degenerate partial reasoning was kept and replayed into the next turn ([#12525](https://github.com/Linxira-OS/linxira-zeta/issues/12525), [#14535](https://github.com/Linxira-OS/linxira-zeta/pull/14535) by [@F0Rextasy](https://github.com/F0Rextasy))
- Fixed JSON Schema dereferencing rewriting literal values in `const`, `enum`, `default`, examples, and custom annotations, or treating property names as schema keywords ([#15927](https://github.com/Linxira-OS/linxira-zeta/pull/15927) by [@jchanghong023](https://github.com/jchanghong023)).
- Fixed Anthropic requests hanging forever on Bun 1.3 when the upstream accepted the request but never sent headers: aborting the request (including the first-event timeout) now fails it, so the turn retries instead of waiting until the user interrupts it ([#16010](https://github.com/Linxira-OS/linxira-zeta/pull/16010) by [@ca-io-systems](https://github.com/ca-io-systems))
- Fixed the auth gateway's `POST /v1/chat/completions` streams being dropped (`terminated`) after ~255 s without upstream output, e.g. while xAI generates a large tool call's arguments, which arrive only when complete; the stream now sends an SSE `: keepalive` comment every 15 s ([#15940](https://github.com/Linxira-OS/linxira-zeta/pull/15940) by [@radkawar](https://github.com/radkawar))
- Fixed Anthropic models with mid-conversation system messages (e.g. Claude Opus 5.5) receiving `@file` mention contents and hidden extension messages as a trailing `system` message instead of ending the request on the user's turn ([#15881](https://github.com/Linxira-OS/linxira-zeta/issues/15881))
- Fixed Ollama and Ollama Cloud streaming errors being silently accepted as successful responses ([#16039](https://github.com/Linxira-OS/linxira-zeta/pull/16039) by [@mottopanikeiku](https://github.com/mottopanikeiku))
- Fixed the hermes in-band scanner exposing a truncated tool name for streaming tool calls: `toolStart` now waits for the complete JSON name, so a stream that splits or stops mid-name never reports a partial tool name ([#16064](https://github.com/Linxira-OS/linxira-zeta/pull/16064) by [@adi-IL](https://github.com/adi-IL))
- Fixed `keys.peek()` rotating through stored accounts on each call; it now returns the first account whose token has not expired, every time, so model discovery keeps reading one account's cached catalog ([#16061](https://github.com/Linxira-OS/linxira-zeta/pull/16061) by [@gchai](https://github.com/gchai))
- Fixed local JSON Schema references with URI-percent-encoded, JSON Pointer-escaped, or empty definition names resolving incorrectly during dereferencing, strict conversion, and value validation ([#15926](https://github.com/Linxira-OS/linxira-zeta/pull/15926) by [@jchanghong023](https://github.com/jchanghong023)).
- Fixed network failures showing a generic "Connection error."; offline, connection-refused, and TLS-verification failures now name the host and the cause ([#16036](https://github.com/Linxira-OS/linxira-zeta/pull/16036) by [@jorgoose](https://github.com/jorgoose))
- Fixed Jev image limits rejecting inputs for unrelated native judges and redundant TypeSafe image judgments when only detail changes ([#16002](https://github.com/Linxira-OS/linxira-zeta/pull/16002) by [@anatoli-tsinovoy](https://github.com/anatoli-tsinovoy)).
- Fixed SIGTERM interrupting an in-flight OAuth token rotation before its replacement refresh token was saved ([#15845](https://github.com/Linxira-OS/linxira-zeta/issues/15845)).
- Fixed sessions getting stuck on HTTP 400 after replaying tool names unsupported by the target provider, including invented `proc://*` calls and Google tool names sent to Bedrock ([#15839](https://github.com/Linxira-OS/linxira-zeta/issues/15839))

### Breaking Changes

- `resolveGatewayApiKey` and `buildGatewayApiKeyResolver` (`@linxiraos/pi-ai/auth-gateway`) take the request's route options (`{ storage, client? }`) instead of an `AuthStorage`, their resolver callback receives the resolved credential, and `resolveGatewayAccount` takes that credential ([#15900](https://github.com/Linxira-OS/linxira-zeta/pull/15900) by [@alphastorm](https://github.com/alphastorm))

### Added

- Added `withoutUnverifiedThinking` utility to filter reasoning capability from models when no effort is requested
- Added `ThinkingContent.narration`, set on Anthropic and Bedrock thinking blocks whose signature marks them as between-tool narration, and `presentNarrationAsAnswer(message)` to show those blocks as reply text while replay keeps them as signed thinking
- Added `keys.peek(provider, { includeExpired: true })` to name the stored account behind an expired OAuth token for reads that never send it, such as keying an offline model-cache lookup ([#16061](https://github.com/Linxira-OS/linxira-zeta/pull/16061) by [@gchai](https://github.com/gchai))
- Added `prewarmModelConnection(model)` (`providers/connection-prewarm`), which opens the model's API connection ahead of a request using the same transport and TLS settings so the request reuses it instead of paying the connection handshake ([#16086](https://github.com/Linxira-OS/linxira-zeta/pull/16086) by [@H4vC](https://github.com/H4vC))

### Changed

- Anthropic requests to the official API now gzip the request body, so long conversations reach the model sooner on slow uplinks; set `PI_REQUEST_COMPRESSION=0` to disable it ([#16044](https://github.com/Linxira-OS/linxira-zeta/pull/16044) by [@H4vC](https://github.com/H4vC))
- GitHub Copilot requests (chat completions, Responses, and Claude messages) now send zstd-compressed bodies, cutting upload size by roughly 60–75% on long conversations; set `PI_REQUEST_COMPRESSION=0` to disable it ([#16086](https://github.com/Linxira-OS/linxira-zeta/pull/16086) by [@H4vC](https://github.com/H4vC))
- A rejected request-body encoding now only disables compression for that host, and only after the uncompressed resend succeeds, so a genuine 400 no longer turns compression off ([#16086](https://github.com/Linxira-OS/linxira-zeta/pull/16086) by [@H4vC](https://github.com/H4vC))
- Connection warm-up now covers every catalog provider, not only the official Anthropic API: it re-warms the origin a model's requests actually reach (Copilot plan hosts, `MOONSHOT_BASE_URL`, regional hosts), throttled per host; custom providers, built-in provider ids routed to a gateway, local hosts, and Anthropic gateways are never probed ([#16086](https://github.com/Linxira-OS/linxira-zeta/pull/16086) by [@H4vC](https://github.com/H4vC))

### Removed

- Removed the `toolNamespacesInfo` stream option; Codex requests no longer send `tool_namespaces_info` turn metadata, and `code_mode_tool_names`/`tool_namespaces_info` are no longer reserved client metadata keys.

## [1.2.0] - 2026-10-12

- 版本线推进至 1.2.0；本版无独立用户可见变化。

## [1.1.24] - 2026-10-03

- 网关身份头统一 `x-zeta-*`（消费方同步）；新增 `extractHttpStatusFromError`/`extractRetryHint` 导出。

### Fixed

- Fixed Antigravity chat and image requests sending an outdated client version when the model list came from cache, which could make newer models such as Claude Opus 5.5 unavailable.
- When a DeepSeek model writes a broken DSML tool call (for example with the opening `<｜DSML｜tool_calls>` and `<｜DSML｜invoke>` tags missing), its closing tags are now kept in the streamed text instead of being dropped. This lets the agent remove exactly the broken call while keeping any text after it ([#14202](https://github.com/Linxira-OS/linxira-zeta/pull/14202) by [@H4vC](https://github.com/H4vC)).

Older entries are archived in [packages/ai/CHANGELOG.md@a20cc0d04b64](https://github.com/Linxira-OS/linxira-zeta/blob/a20cc0d04b64f4a68fcc559cbd258743d984c50e/packages/ai/CHANGELOG.md).

Older entries are archived in [packages/ai/CHANGELOG.md@b81a844b520a](https://github.com/Linxira-OS/linxira-zeta/blob/b81a844b520af43d1d190a99fcdc8928e242b315/packages/ai/CHANGELOG.md).
- Fixed DeepSeek and OpenAI Responses requests failing or entering retry loops when replayed tool calls contained repaired arguments, orphaned tool results, or missing reasoning context.
- Fixed requests to models that do not support sampling parameters from failing with HTTP 400 errors when accessed through non-native providers. Sampling parameters are now omitted for incompatible models, including requests made by chat judging, title generation, skill descriptions, and memory extraction.
- Fixed OpenRouter BYOK usage being reported as free; provider inference costs and applicable credits charges are now included in session and status-line cost reporting.
- Fixed Claude background and long-running bash commands losing their requested timeout and being terminated at the default deadline.
- Fixed cleared credential cooldowns being incorrectly restored by another concurrently running session.
- Fixed retryable Cursor provider errors, such as “Unable to reach the model provider,” from prematurely ending a turn.
- Fixed resumed OpenAI Responses sessions losing earlier plaintext reasoning, which could cause self-hosted Responses servers to reprocess the entire context after a restart.
- Fixed non-retryable HTTP 4xx responses being retried when their error messages contained transient-error terms such as “server_error,” “timeout,” or “overloaded.”
- Fixed Cursor models receiving earlier multi-step tool calls as if they occurred simultaneously instead of in their original execution order.

Older entries are archived in [packages/ai/CHANGELOG.md@483bfd489943](https://github.com/can1357/oh-my-pi/blob/483bfd48994357938b5996cfabec020e388ee87b/packages/ai/CHANGELOG.md).
