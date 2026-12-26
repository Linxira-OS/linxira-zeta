## [Unreleased]

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [19.3.0] - 2026-11-28

### Added

- Added `Agent.inheritToolDescriptions()` and `Agent.normalizedTools()` so forked agents can reuse their parent’s prompt cache when tool descriptions differ only in wording.
- Added `CompactionSettings.summaryMaxTokens` to control the output token budget for regular compaction summaries. Compaction preserves history that fits alongside the previous summary and the requested output budget ([#18688](https://github.com/can1357/oh-my-pi/issues/18688)).

### Changed

- Capped the default reserve-based compaction threshold at 690,000 tokens for large context windows. Explicit percentage and fixed thresholds, as well as `baseWindowTokens` overrides, remain uncapped.

### Fixed

- Turn-end hooks can now identify calls that did not name a tool through `AgentTurnEndContext.unresolvedToolCallIds` ([#10876](https://github.com/can1357/oh-my-pi/issues/10876)).
- `generateHandoffFromContext` now sets an output limit so handoffs cannot stream indefinitely on servers without their own limit. Handoffs that reach the limit without finishing report an incomplete-output error ([#18031](https://github.com/can1357/oh-my-pi/issues/18031)).
- Reduced authentication-gateway request sizes by excluding internal host state from tool definitions.
- OpenTelemetry chat spans now report the model that actually served the response.
- Fixed shake recovery increasing context size by replacing tool results that were smaller than the replacement text ([#7204](https://github.com/can1357/oh-my-pi/issues/7204)).
- Fixed context token counts used by the status line and compaction to include `$` Python output, `@file` mentions, and terminal images from `!` commands, while excluding `!!` output that is not sent to the model ([#20834](https://github.com/can1357/oh-my-pi/pull/20834) by [@sjawhar](https://github.com/sjawhar)).
- Fixed token counting failing on stored custom messages whose content is neither text nor content blocks ([#20834](https://github.com/can1357/oh-my-pi/pull/20834) by [@sjawhar](https://github.com/sjawhar)).
- Compaction now stops in-flight summary requests and avoids sending new ones after cancellation or failure, including during split-turn compaction ([#20713](https://github.com/can1357/oh-my-pi/pull/20713) by [@sjawhar](https://github.com/sjawhar), [#20887](https://github.com/can1357/oh-my-pi/pull/20887) by [@sjawhar](https://github.com/sjawhar)).

## [19.2.1] - 2026-11-25

### Added

- Added `Agent.peekDeliveringMessages(queue?)` for queued input on its way into the next request that the transcript has not recorded yet; queue listeners hear when it lands.
- Added `Agent.continue(signal, { queuedOnly: true })` to start an idle turn using queued input without making a separate model call for the current context.

### Changed

- Debug logs now time the wait between dequeuing input and the model request that carries it, by phase.

## [19.2.0] - 2026-11-25

### Added

- Added customizable notices for unmet soft tool requirements, allowing hosts to specify the text shown when a required tool call does not satisfy its requirement.
- Added `AgentLoopError` and turn-level error metadata so hosts can distinguish an agent loop that ended because a soft tool requirement was not met from a failed request.
- Added abort-signal support to provider-context transformation and side-request context building.
- Added optional tool detachment when aborting an agent run, allowing tools that support background execution to continue instead of being terminated.
- Agents can accept an asynchronous Cursor handler factory; a session opens its execution bridge on the first Cursor request, including after a model switch.

### Fixed

- Fixed DeepSeek DSML markup leaking into tool-call arguments and being executed or replayed.
- Fixed DeepSeek DSML markup being incorrectly included in conversation history on OpenRouter Responses requests.
- Fixed unmet soft tool requirements leaving tool calls unanswered when a run was continued or retried.

## [19.1.1] - 2026-11-23

### Fixed

- Prevented oversized handoffs from reaching the provider by detecting when prepared context exceeds the target model’s context window.
- Preserved provider error status, error identifiers, retry classification, and cancellation markers on failed or cancelled assistant turns.
- Fixed speculative tool calls hanging when discarded or aborted before execution completed.

## [19.1.0] - 2026-11-21

### Added

- Added standby tools support through `Agent.setStandbyTools()` and `AgentContext.standbyTools`, allowing tools to remain inactive until a request explicitly enables tool use.

## [19.0.0] - 2026-11-18

### Added

- Added support for excluding custom messages from model context and compaction or branch summaries, while allowing queued steering and follow-up messages to continue correctly after excluded messages.

## [9.2.2] - 2026-01-31

### Added

- Added toolChoice option to AgentPromptOptions for controlling tool selection

## [8.2.0] - 2026-01-24

### Changed

- Updated TypeScript configuration for better publish-time configuration handling with tsconfig.publish.json

## [8.0.0] - 2026-01-23

### Added

- Added `nonAbortable` option to tools to ignore abort signals during execution

## [6.8.0] - 2026-01-20

### Changed

- Updated proxy stream processing to use utility function for reading lines

## [6.2.0] - 2026-01-19

### Added

- Enhanced getToolContext to receive tool call batch information including batchId, index, total count, and tool call details

## [5.6.7] - 2026-01-18

### Fixed

- Added proper tool result messages for tool calls that are aborted or error out
- Ensured tool_use/tool_result pairing is maintained when tool execution fails

## [4.6.0] - 2026-01-12

### Changed

- Modified assistant message handling to split messages around tool results for improved readability when using Cursor tools

### Fixed

- Fixed tool result ordering in Cursor mode by buffering results and emitting them at the correct position within assistant messages

## [4.3.0] - 2026-01-11

### Added

- Added `cursorExecHandlers` and `cursorOnToolResult` options for local tool execution with cursor-based streaming
- Added `emitExternalEvent` method to allow external event injection into the agent state

## [4.0.0] - 2026-01-10

### Added

- Added `popLastSteer()` and `popLastFollowUp()` methods to remove and return the last queued message (LIFO) for dequeue operations
- `thinkingBudgets` option on `Agent` and `AgentOptions` to customize token budgets per thinking level
- `sessionId` option on `Agent` to forward session identifiers to LLM providers for session-based caching

### Fixed

- `minimal` thinking level now maps to `minimal` reasoning effort instead of being treated as `low`

## [3.33.0] - 2026-01-08

### Fixed

- Ensured aborted assistant responses always include an error message for callers.
- Filtered thinking blocks from Cerebras request context to keep multi-turn prompts compatible.

## [3.21.0] - 2026-01-06

### Added

- Added `sessionId` option for provider caching (e.g., OpenAI Codex session-based prompt caching)
- Added `sessionId` getter/setter on Agent class for runtime session switching

## [3.20.0] - 2026-01-06

### Breaking Changes

- Replaced `queueMessage`/`queueMode` with steering + follow-up queues: use `steer`, `setSteeringMode`, and `getSteeringMode` for mid-run interruptions, and `followUp`, `setFollowUpMode`, and `getFollowUpMode` for post-turn messages
- Agent loop callbacks now use `getSteeringMessages` and `getFollowUpMessages` instead of `getQueuedMessages`

### Added

- Added follow-up message queue support so new user messages can continue a run after the agent would otherwise stop
- Added `RenderResultOptions.spinnerFrame` for animated tool-result rendering

### Changed

- `prompt()` and `continue()` now throw when the agent is already streaming; use steering or follow-up queues instead

## [3.4.1337] - 2026-01-03

### Added

- Added `popMessage()` method to Agent class for removing and retrieving the last message
- Added abort signal checks during response streaming for faster interruption handling

### Fixed

- Fixed abort handling to properly return aborted message state when stream is interrupted mid-response

## [1.341.0] - 2026-01-03

### Added

- Added `interruptMode` option to control when queued messages interrupt tool execution.
- Implemented "immediate" mode (default) to check queue after each tool and interrupt remaining tools.
- Implemented "wait" mode to defer queue processing until the entire turn completes.
- Added getter and setter methods for `interruptMode` on Agent class.

## [1.337.0] - 2026-01-02

Initial release under @linxiraos scope. See previous releases at [badlogic/pi-mono](https://github.com/badlogic/pi-mono).

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [1.5.42] - 2026-12-26

### Fixed

- Compaction failures keep their `errorId` in the persisted error status, so the failure remains traceable after the failed turn.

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

### Fixed

- Side-request context building accepts a target model so fallback/compaction summaries apply that model’s media limits; unpaired-tool-call recovery ignores context-excluded trailing rows (`!!` bash runs and excluded custom messages).

## [1.5.36] - 2026-12-22

- Version follows the Zeta 1.5.36 release; no package-specific user-facing change.

## [1.5.35] - 2026-12-20

- Version follows the Zeta 1.5.35 release; no package-specific user-facing change.

## [1.5.34] - 2026-12-20

- Version follows the Zeta 1.5.34 release; no package-specific user-facing change.

## [1.5.33] - 2026-12-17

### Fixed

- User messages converted for LLM provider calls no longer forward analytics-only `promptOrigin` metadata.

## [1.5.32] - 2026-12-17

### Fixed

- Prompt and queued messages now receive stable agent-message identity metadata before entering context, and cached wire-tool snapshots refresh when dialect, pruning, or intent-tracing settings change.

## [1.5.31] - 2026-12-15

### Fixed

- Append-only context synchronization compares messages directly and resends tool definitions when `deferLoading` or `native` changes, preventing stale conversation and tool reuse.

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

- Kept agent, compaction and session contracts aligned with the Zetacode 1.5.23 release.

## [1.5.22] - 2026-12-05

### Changed

- Kept package metadata and runtime contracts aligned with the Zetacode 1.5.22 release.

## [1.5.21] - 2026-12-03

### Added

- Added the TSP ambient conversation signal and preserved full job reports, modal focus, and shortcut routing.

## [1.5.20] - 2026-12-01

### Fixed

- Kept transcript and replay envelopes consistent for title usage, advisor forks, and queued deliveries.

## [1.5.19] - 2026-11-30

### Breaking Changes

- `applyShakeRegion()` and `applyShakeRegions()` take the replacement's token count (`replacementTokens`); a block rewrite of an assistant turn adds the tokens it removes to `elidedOutputTokens`, so a replayed Claude turn's count stays lowered after a reload ([#15446](https://github.com/Linxira-OS/linxira-zeta/pull/15446) by [@will-bogusz](https://github.com/will-bogusz))

## [1.5.19] - 2026-11-30

### Added

- `prepareQueuedMessages` receives which queue (`steering` or `followUp`) a batch came from ([#16026](https://github.com/Linxira-OS/linxira-zeta/pull/16026))
- `Tokenizer.countLatestTurn`: counts a message as the transcript's latest assistant turn, which an Anthropic Messages replay keeps byte-for-byte ([#15791](https://github.com/Linxira-OS/linxira-zeta/pull/15791) by [@will-bogusz](https://github.com/will-bogusz))
- `Agent.prioritizeSteering`: moves given pending steering messages ahead of older ones so one-at-a-time delivery takes them first ([#15642](https://github.com/Linxira-OS/linxira-zeta/pull/15642))
- `AgentTool.formatApprovalDetails` receives `ApprovalDetailsOptions`; `compact: true` asks for untruncated bodies so a compact approval prompt can count their lines ([#15550](https://github.com/Linxira-OS/linxira-zeta/pull/15550) by [@H4vC](https://github.com/H4vC))
- `AgentTool.delegationGuidance`: instructions a same-name extension replacement inherits in its description when it delegates to the native tool ([#15477](https://github.com/Linxira-OS/linxira-zeta/pull/15477) by [@iliaal](https://github.com/iliaal))
- `CompactionPreparation.lastSummarizedEntryId` and `CompactionResult.providerReplayThroughEntryId`: a remote compaction that could only fit the history before the kept tail reports the last entry its native history covers; later entries replay normally ([#15712](https://github.com/Linxira-OS/linxira-zeta/pull/15712) by [@H4vC](https://github.com/H4vC))

### Fixed

- Fixed leaked DeepSeek DSML markup reaching saved history from reasoning blocks and from turns that also made a valid tool call ([#15485](https://github.com/Linxira-OS/linxira-zeta/issues/15485))

## [1.5.19] - 2026-11-30

### Breaking Changes

- Removed `estimateImageContentTokens()` from `@linxiraos/pi-agent-core/image-tokens`; use `Tokenizer.imageTokens(size, detail)`, which prices with the reading model's catalog image rule ([#15446](https://github.com/Linxira-OS/linxira-zeta/pull/15446) by [@will-bogusz](https://github.com/will-bogusz))

### Fixed

- Fixed compaction keeping more recent history than `keepRecentTokens` when the latest Claude turn on the Anthropic Messages API ended its tool calls on `stop` or `length`: the replay keeps that turn's signed reasoning, but the cut point counted only its visible blocks ([#15791](https://github.com/Linxira-OS/linxira-zeta/pull/15791) by [@will-bogusz](https://github.com/will-bogusz))
- Fixed Ollama chat history estimates counting stripped native thinking and missing foreign thinking replayed as text, which skewed compaction after model switches ([#16164](https://github.com/Linxira-OS/linxira-zeta/issues/16164))

## [1.5.19] - 2026-11-30

### Changed

- Aligned agent session lifecycle and tool contracts with the OMP 19.3 runtime integration.
- Forked to @linxiraos scope with unified versioning across all packages
- Included in Zeta 1.5.13; no package-specific user-visible changes.

### Fixed

- Fixed screenshots and other non-frame images being counted at the OpenAI rate for every model instead of the reading model's own; Claude billed them about 16% higher ([#15446](https://github.com/Linxira-OS/linxira-zeta/pull/15446) by [@will-bogusz](https://github.com/will-bogusz))
- Fixed OpenAI Responses and Codex context estimates leaving out replayed reasoning: each turn whose encrypted reasoning actually replays now counts its reported reasoning tokens (its ciphertext when the backend reports none), and none while a cold session rebuilds it out of the request, so compaction and snapcompact sizing match billing; branch summaries no longer budget for encrypted reasoning they never send ([#15447](https://github.com/Linxira-OS/linxira-zeta/pull/15447) by [@will-bogusz](https://github.com/will-bogusz))
- Fixed a Claude compaction or branch summarizer receiving assistant reasoning from a snapcompact archive rendered under another model, which Claude refuses (`reasoning_extraction`) ([#15436](https://github.com/Linxira-OS/linxira-zeta/pull/15436) by [@will-bogusz](https://github.com/will-bogusz))
- Fixed native (OpenAI/Codex) remote compaction refusing or truncating sessions that fit the window: its preflight counted the JSON-escaped request, inflating quote-, backslash- and newline-heavy tool output such as disassembly by ~10–20%; it now counts text as the model reads it ([#15712](https://github.com/Linxira-OS/linxira-zeta/pull/15712) by [@H4vC](https://github.com/H4vC))
- Fixed OpenAI V1/V2 remote compaction failing outright when the history, kept tail included, exceeds the context window (a large final response or tool output after the last check); it retries on the history before the kept tail ([#15712](https://github.com/Linxira-OS/linxira-zeta/pull/15712) by [@H4vC](https://github.com/H4vC))
- Fixed fitted output caps overflowing the context window on strict hosts (llama.cpp-family) after turns with many parallel tool results; chat-template framing is now charged per locally counted message ([#15699](https://github.com/Linxira-OS/linxira-zeta/issues/15699))

## [1.5.17] - 2026-11-28

### Changed

- Version 1.5.17 lockstep release; no package-specific source change.

## [1.5.16] - 2026-11-28

### Changed

- Version 1.5.16 lockstep release; no package-specific source change.

## [1.5.15] - 2026-11-27

### Breaking Changes

- Removed the Bun event-loop workaround utilities from `@linxiraos/pi-agent-core/utils/yield`; agent loops no longer insert cooperative sleeps while streaming or between tool calls.
- Removed `ApprovalDetailsOptions`; `formatApprovalDetails` takes only `args` again, since the compact approval prompt no longer shows tool details ([#15642](https://github.com/Linxira-OS/linxira-zeta/pull/15642) by [@H4vC](https://github.com/H4vC))

### Changed

- Released as part of Zeta 1.5.11; no package-specific user-visible changes.

### Fixed

- Fixed Claude context counts reading Opus 5.5 requests about 55% over their billed input: a replayed thinking turn now counts at the output size Claude billed for it, not its signature's bytes ([#15446](https://github.com/Linxira-OS/linxira-zeta/pull/15446) by [@will-bogusz](https://github.com/will-bogusz))

## [1.5.15] - 2026-11-27

### Changed

- Aligned with the OMP 19.2 runtime merge and the Zeta 1.5.15 version line.
- Released as part of Zeta 1.5.2 asset review; no package-specific user-visible changes.
- `prepareCompaction()` runs as the `compaction.prepare` loop phase, so a `ui.loop-blocked` stall from a cold token walk over a long branch names compaction instead of "unknown" ([#15027](https://github.com/Linxira-OS/linxira-zeta/issues/15027), [#18867](https://github.com/Linxira-OS/linxira-zeta/pull/18867) by [@wolfiesch](https://github.com/wolfiesch))
- The failed-tool-call correction sent to DeepSeek models now also covers chat-template tool-call tokens written out as text, not only malformed DSML ([#16216](https://github.com/Linxira-OS/linxira-zeta/pull/16216) by [@H4vC](https://github.com/H4vC))

### Fixed

- Cancelling an `ask` after a background job finishes now reports the user cancellation instead of telling the model to retry a skipped tool ([#15985](https://github.com/Linxira-OS/linxira-zeta/issues/15985))
- Fixed a Cursor tool call re-sent by the server persisting two results under one id; the re-run's result replaces the first ([#15749](https://github.com/Linxira-OS/linxira-zeta/issues/15749))

## [1.5.12] - 2026-11-20

### Changed

- Included in Zeta 1.5.12; no package-specific user-visible changes.

## [1.5.10] - 2026-11-19

### Fixed

- Corrected context cost estimates for requests that omit reasoning history, so billing estimates now include thinking text only when it is sent or reconstructed for a tool call.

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

### Changed

- Switched from local `@linxiraos/pi-ai` to upstream `@mariozechner/pi-ai` package

## [1.4.6] - 2026-10-28

### Added

- Added `AgentTool.approvalRestrictionPaths` so tools can report the paths they read, allowing restricted-folder approvals to cover those paths without remembering approval separately for each path.
- Added `Agent.logContext`, which adds custom context fields to every log record written during an agent run.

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

## [1.3.0] - 2026-10-18

### Fixed

- Fixed Cursor turns failing with `PROVIDER_ERROR` when a follow-up (a finished background job, a late diagnostic, a reminder) arrived while the previous turn was still streaming ([#15821](https://github.com/Linxira-OS/linxira-zeta/pull/15821) by [@robfeldmann](https://github.com/robfeldmann))

### Added

- `agent_start` carries `resumedToolCallIds` when a continued run first executes the calls of an unpaired assistant tail
- Added `AgentLoopConfig.onDetachedToolUpdate`: a tool's `onUpdate` frames that arrive after its run's event stream ended (a returned call whose background job keeps reporting) reach it instead of being dropped; `Agent` forwards them to its subscribers as `tool_execution_update` events

### Changed

- Before-model-call hooks now receive the loop context as a second argument, and `buildProviderContext` receives the summarizer model ([#15436](https://github.com/Linxira-OS/linxira-zeta/pull/15436) by [@will-bogusz](https://github.com/will-bogusz))

## [1.2.0] - 2026-10-12

- 版本线推进至 1.2.0；本版无独立用户可见变化。

## [1.1.27] - 2026-10-07

- 版本线推进至 1.1.27；本版无独立用户可见变化。

## [1.1.25] - 2026-10-03

- 版本线推进至 1.1.25；本版无独立用户可见变化。

## [1.1.24] - 2026-10-03

- 上游 v18.4.11 集成：goal 命令与 Zeta goal/vibe mode 共存（GoalRuntime 共享）；跨面 token 对双端清扫（统一 `__zeta_worker_*`）。

## [1.1.19] - 2026-09-22

- 版本线推进;本版无独立用户可见变化。

## [1.1.18] - 2026-09-22

- 包元数据:author/maintainer 更新为 Linxira-OS,LICENSE 追加 Linxira-OS 版权行(发行面变更)。

## [1.1.16] - 2026-09-19

- 上游 v18.2.5 同步:工具 schema 注入 stamp 记忆化、代理工具调用流式 JSON 解析。

## [0.38.0] - 2026-01-08

### Added

- `thinkingBudgets` option on `Agent` and `AgentOptions` to customize token budgets per thinking level ([#529](https://github.com/badlogic/pi-mono/pull/529) by [@melihmucuk](https://github.com/melihmucuk))

## [0.37.3] - 2026-01-06

### Added

- `sessionId` option on `Agent` to forward session identifiers to LLM providers for session-based caching.

## [0.37.0] - 2026-01-05

### Fixed

- `minimal` thinking level now maps to `minimal` reasoning effort instead of being treated as `low`.

## [0.32.0] - 2026-01-03

### Breaking Changes

- **Queue API replaced with steer/followUp**: The `queueMessage()` method has been split into two methods with different delivery semantics ([#403](https://github.com/badlogic/pi-mono/issues/403)):
   - `steer(msg)`: Interrupts the agent mid-run. Delivered after current tool execution, skips remaining tools.
   - `followUp(msg)`: Waits until the agent finishes. Delivered only when there are no more tool calls or steering messages.
- **Queue mode renamed**: `queueMode` option renamed to `steeringMode`. Added new `followUpMode` option. Both control whether messages are delivered one-at-a-time or all at once.
- **AgentLoopConfig callbacks renamed**: `getQueuedMessages` split into `getSteeringMessages` and `getFollowUpMessages`.
- **Agent methods renamed**:
   - `queueMessage()` → `steer()` and `followUp()`
   - `clearMessageQueue()` → `clearSteeringQueue()`, `clearFollowUpQueue()`, `clearAllQueues()`
   - `setQueueMode()`/`getQueueMode()` → `setSteeringMode()`/`getSteeringMode()` and `setFollowUpMode()`/`getFollowUpMode()`

### Fixed

- `prompt()` and `continue()` now throw if called while the agent is already streaming, preventing race conditions and corrupted state. Use `steer()` or `followUp()` to queue messages during streaming, or `await` the previous call.

## [0.31.0] - 2026-01-02

### Breaking Changes

- **Transport abstraction removed**: `ProviderTransport`, `AppTransport`, and `AgentTransport` interface have been removed. Use the `streamFn` option directly for custom streaming implementations.
- **Agent options renamed**:
   - `transport` → removed (use `streamFn` instead)
   - `messageTransformer` → `convertToLlm`
   - `preprocessor` → `transformContext`
- **`AppMessage` renamed to `AgentMessage`**: All references to `AppMessage` have been renamed to `AgentMessage` for consistency.
- **`CustomMessages` renamed to `CustomAgentMessages`**: The declaration merging interface has been renamed.
- **`UserMessageWithAttachments` and `Attachment` types removed**: Attachment handling is now the responsibility of the `convertToLlm` function.
- **Agent loop moved from `@linxiraos/pi-ai`**: The `agentLoop`, `agentLoopContinue`, and related types have moved to this package. Import from `@linxiraos/pi-agent` instead.

### Added

- `streamFn` option on `Agent` for custom stream implementations. Default uses `streamSimple` from pi-ai.
- `streamProxy()` utility function for browser apps that need to proxy LLM calls through a backend server. Replaces the removed `AppTransport`.
- `getApiKey` option for dynamic API key resolution (useful for expiring OAuth tokens like GitHub Copilot).
- `agentLoop()` and `agentLoopContinue()` low-level functions for running the agent loop without the `Agent` class wrapper.
- New exported types: `AgentLoopConfig`, `AgentContext`, `AgentTool`, `AgentToolResult`, `AgentToolUpdateCallback`, `StreamFn`.

### Changed

- `Agent` constructor now has all options optional (empty options use defaults).
- `queueMessage()` is now synchronous (no longer returns a Promise).
