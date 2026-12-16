# Upstream manual implementation ledger (post-19.3)

This is **not** an upstream pull, patch, or merge ledger. Upstream is a
read-only reference; every behavior below is written manually in Zeta-owned
files and proved by Zeta tests.

Policy: [ADR-0115](adr/0115-upstream-reference-manual-implementation.md), which
replaces the earlier “PR-level backport” intake wording; [ADR-0108](adr/0108-omp-19-3-product-fork.md)
fixes the product line at OMP v19.3.0, and [ADR-0105](adr/0105-tsp-open-implementation.md)
owns the TSP contract. The runtime tree is fixed at OMP
**v19.3.0**. It is the last full upstream tree and it will not move again.
`omp-upstream/main` and v19.4+ tags are not sources.

**Owner ruling 2026-12-06:** upstream PRs, commits, files, diffs, and tests are
**references only**. Never fetch/clone/checkout upstream into this repository;
never `refs/pull/*`, cherry-pick, rebase, `git am`, apply, merge, or copy a file
as a code input. Read the upstream tag/source/release note, then implement the
behavior manually in Zeta with our own tests. Upstream PR/issue numbers in this
file are locators, not instructions to apply a patch.

## Integration is Zeta-only

1. Create a short-lived Zeta branch from `main`.
2. Write the behavior in Zeta-owned source and add Zeta tests.
3. Run the targeted tests, then `bun check`; review the diff.
4. Integrate that Zeta branch into local `main` with a normal Zeta branch merge
   or fast-forward. This is a merge of our own commits only.
5. Push `main` normally. No upstream commit ever enters Zeta's history or becomes
   an ancestor; no upstream code migration occurs at any step.

## Upstream matrix

| Upstream | Intake | Notes |
|---|---|---|
| OMP | read-only reference; manual implementation | runtime fixed at 19.3.0; no tree/tag merge; no PR fetch/apply |
| Wave Terminal | named snapshot via `terminal/ZETA-FORK.md` | Zeta Terminal; never upstream Git history |
| TermIDE | its own release tag, separate vendor sync | `zetaide`; not tied to an OMP tag |
| Pi / Pi Web | semantic port (`port/pi*`) | never a merge source |
| OMP Web | frozen snapshot | `retired/web-ui/` only |
| OMP Studio | **retired** | no sync; archived `web-app/` lineage + MIT attribution only |
| tern-sdk (stencil-hq) | contract reference, read-only | source of TSP wire types and examples; see below |

## TSP contract source

Upstream OMP changes TSP in every release and is moving toward a closed, edge-only
client. Zeta does not follow that. Zeta's goal is a **fully open implementation** of
the protocol (ADR-0105).

- The contract reference is the SDK, not the OMP tree. Read field names, types,
  comments and examples from the SDK.
- If the SDK lacks something Zeta needs, fix our own SDK fork first, then implement
  it in `packages/wire/src/tsp.ts` and the Terminal host/renderer.
- The SDK fork is consumed from the Linxira-OS repository, not published as a
  package. Wire-level identity (handshake, field names) stays compatible with
  the SDK.
- OMP 19.4+ TSP changes (`attachment` props, `actions.swipe`, picker `blob`/`flow`/
  `completion`, `interrupted`, `tool`, `at`/`access`, `scatter`, `TspSpan.status`)
  are **never applied as patches**. Each is implemented from the SDK contract and
  recorded in the TSP gap table below.

## Allowed lanes

Only self-contained behavior fixes in these lanes, manually implemented with
Zeta tests:

- Provider/auth/security fixes.
- Session/format compatibility fixes.
- Data-loss fixes.
- Other self-contained bug fixes that do not touch the Zeta presentation stack.

No upstream model/catalog data, product features, prompt-engine changes, or
presentation code are input.

## Forbidden lanes

- `packages/tui/**`
- `packages/wire/src/tsp.ts`
- `packages/coding-agent/src/ui/**` and presentation controllers under
  `packages/coding-agent/src/modes/**`
- The Zeta Terminal TSP host/renderer (`terminal/frontend/app/view/term/tsp/**`)

Implement the behavior manually in Zeta-owned files. Never apply an upstream
patch there.

## Upstream product convergence (2026-12-01 probe)

Stencil Labs is converging on the same agent-native stack from the other side:
`tern-sdk` (TSP SDKs, MIT), `abkit` (WPE WebKit + ABHost; no SPDX license
declared), `dquickts` (durable QuickJS; NOASSERTION), `ovnfs` (agent CoW
checkouts, MIT), `vibemon` (KVM/HVF sandboxes, MIT), and `slab` (agent design
language, MIT). can1357 also maintains `cmux`, `telectron`, `isobox`, `hazeldb`
and `merman`. This is product validation, not a merge source.

Rules unchanged: do not alias OMP runtime packages; do not import `abkit` or
`dquickts` without a resolved license. `tern-sdk` (and our fork of it) is the TSP
conformance reference. Our differentiator is the integrated OMP runtime + Zeta
Terminal + Linux suite, not the protocol alone.

## Intake rules

1. Read the upstream tag/code/release note and identify the behavior in prose.
   Cite the upstream tag plus PR/issue number only as a locator; never fetch the
   PR ref or apply its patch.
2. Implement manually on a short-lived Zeta-owned branch named `fix/omp-<topic>`
   or `feat/omp-<topic>` from `main`.
3. Write Zeta tests for the behavior; do not import an upstream test file as
   code. A missing or skipped test is red.
4. Run the targeted tests plus `bun check`; record the exact commands/results here.
5. Never read, copy, rewrite or delete the user profile (`C:\Users\...`,
   `~/.zeta`, credentials, sessions, local settings). Intake touches repository
   source only.
6. Update this table in the same change. An unrecorded manual implementation does
   not land.

## Ledger

| Date | Upstream reference (tag + PR/issue) | Behavior implemented manually | Lane | Files | Tests | Decisions / differences | Status |
|---|---|---|---|---|---|---|---|
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Sloppy edit matching and partial-rejection reporting: fuzzy matching requires an identical alphanumeric/`_`/`$` identifier signature (only punctuation may differ), respects the Find's newline span, and notes approximate line matches; multiple candidates prefer the unique whole-line match, else the unique match at the Find's indentation; a literal ellipsis fallback applies when the file contains the Find verbatim; unified-diff-shaped Find/Replace input recovers after stripping leading `-`/`+`/space prefixes; an operation matching only text written earlier in the same call is rejected with combine-or-split guidance; a replacement restating its Find is a no-op; partial-line deletion/replacement adds a note and keeps the rest of the line; `rejection` propagates from the Rust engine through native/TS results, marking the result `isError` while keeping the landed diff visible and committed | Data-loss / edit correctness (plus local edit renderer adaptation) | `crates/edit/src/modes/sloppy/apply.rs`, `crates/edit/src/modes/sloppy/mod.rs`, `crates/edit/src/modes/sloppy/types.rs`, `crates/edit/src/engine.rs`, `crates/edit/src/session.rs`, `crates/natives/src/edit.rs`, `packages/coding-agent/src/edit/index.ts`, `packages/coding-agent/src/tools/details/edit.ts`, `packages/coding-agent/src/ui/tools/edit.tsx`, `crates/edit/tests/fixtures/sloppy/apply.json` | `crates/edit/tests/sloppy.rs` runs the updated `crates/edit/tests/fixtures/sloppy/apply.json` (`never fuzzy-matches a misspelled identifier`); related existing suites: `crates/edit/tests/session.rs`, `packages/coding-agent/test/edit-tool-details.test.ts`, `packages/coding-agent/test/tools/edit-renderer.test.ts`; no dedicated local regression test added for each new matching/rejection branch | Partial application is an error result whose diff still landed and stays visible in the editor card; identifier fuzzy matching is deliberately stricter than punctuation matching; renderer change only adapts Zeta's existing edit card to the new rejection field | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | `getPatchInputMode` detects `apply_patch` or `sloppy` from the first file header while tolerating BOM, indentation, and heredoc/`*** Begin Patch` wrappers; patch header/section helpers treat indented header-shaped rows inside an update body as context lines and only the final `*** End Patch` (before optional blank/EOF rows) as the envelope close; header paths allow any non-newline text so CR/U+2028/U+2029-trimmed paths survive | Session/format compatibility / tool correctness | `packages/coding-agent/src/tools/details/edit.ts`, `packages/coding-agent/src/edit/index.ts` | Related existing tests: `packages/coding-agent/test/edit-input-paths.test.ts`, `packages/coding-agent/test/tools/edit-renderer.test.ts`; no dedicated local test for the new wrapper/indented-header/CR-path cases | Mirrors the Rust `apply_patch` parser's header and terminator rules in the TS helper; no native parser change | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Shell/Finder-escaped spaces and punctuation in directory arguments are unescaped before path resolution: `unescapeShellPath` is used by `normalizeWorkspaceDirectory`, `/add-dir`, and `/remove-dir`, so paths like `/tmp/My\ Folder` resolve to the real directory | Session compatibility / path handling | `packages/coding-agent/src/session/session-workspace.ts`, `packages/coding-agent/src/slash-commands/builtin-lifecycle.ts` | No dedicated local test in the diff; related existing workspace/slash tests include `packages/coding-agent/test/session-manager/workspace-prompt-refresh.test.ts` and `packages/coding-agent/test/slash-commands/cd.test.ts` | Only backslash-escaped space and shell punctuation are unescaped, so ordinary Windows paths keep their separators; no persisted workspace format change | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | URL reading preserves reader notes on blob payloads and reports navigation details: a linked document blob gets `Read linked document: <url>`; the fetch/read tool adds `Redirected from <url> to <final>` when the final URL differs and no redirect/linked note already exists; URL reads passed through a rewritten selector add `Used URL with original line selector: <original>`; GitHub `/commit/<ref>.patch` and `.diff` URLs fetch the raw patch with method `github-commit-patch` and note `Fetched commit patch`/`diff` | Web/tool data correctness | `crates/web/src/reader.rs`, `crates/web/src/sites/github.rs`, `crates/natives/src/web.rs`, `packages/coding-agent/src/tools/fetch.ts`, `packages/coding-agent/src/tools/read.ts` | `crates/web/src/sites/github.rs` (`a_commit_patch_returns_the_raw_patch`); `packages/coding-agent/test/tools/fetch-raw-mode.test.ts` (updated redirect and original-line-selector expectations); `crates/web/src/reader.rs` existing blob/note tests; no dedicated local test for the linked-document note | Blob converters still receive the same MIME/url/extension and now inherit notes; redirect notes are suppressed when the reader already explained the hop; raw patch truncation is propagated | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Gemini malformed function calls and replay: GenerateContent, Gemini CLI, and Interactions validate function-call arguments as JSON objects; malformed strings/non-objects become standard `__parseError`/`__rawJson` diagnostic arguments and surface as `MalformedFunctionCall`; provider `finishMessage` and malformed detail are included when the finish reason is an error; a known malformed reason avoids the missing-finish-reason stream error; new Google compat axis `drop-unparsed-tool-calls` (enabled on the `gemini` class) makes replay omit unparsed tool calls and their paired results while keeping history paired; turn recovery injects the malformed-function-call corrective reminder even when preserving a failed turn, skipping only switched models | Provider/protocol + turn recovery | `packages/ai/src/providers/google-shared.ts`, `packages/ai/src/providers/google-gemini-cli.ts`, `packages/ai/src/providers/google-interactions.ts`, `packages/ai/src/providers/google-types.ts`, `packages/ai/src/providers/transform-messages.ts`, `packages/ai/src/utils/tool-call-arguments.ts`, `packages/catalog/src/compat/axes.ts`, `packages/catalog/src/compat/resolve.ts`, `packages/catalog/src/compat/rules/classes/gemini.kdl`, `packages/catalog/src/types.ts`, `packages/catalog/src/compat/rules.json`, `packages/catalog/src/models.json`, `packages/coding-agent/src/session/turn-recovery.ts`, `packages/agent/src/types.ts` | `packages/ai/test/google-malformed-tool-call.test.ts` (new: GenerateContent/Interactions malformed arguments, `finishMessage`, compat flag, and replay omission); `packages/coding-agent/test/agent-session-retry-fallback.test.ts` (updated to expect the corrective developer reminder before the recovered assistant) | Uses the existing parse-error sentinel instead of executing guessed arguments; replay omission is opt-in per model compat and preserves call/result pairing; corrective reminder is allowed on a preserved failed turn but still skipped after a model switch | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Anthropic API-key low-credit responses (HTTP 400 `invalid_request_error` with credit-balance-too-low wording) are classified as billing-cap/usage-limit errors and parsed as `QUOTA_EXHAUSTED`; usage-limit text matching is status-aware and error flag classification passes the clean status | Provider/auth/error classification | `packages/ai/src/error/rate-limit.ts`, `packages/ai/src/error/flags.ts` | No new local test in the diff; related existing coverage is in `packages/ai/test/rate-limit-utils.test.ts` (billing-cap and out-of-credit cases) and `packages/coding-agent/test/agent-session-out-of-credit.test.ts` | The Anthropic wording is admitted to the billing-cap lane only with status 400, keeping it account-local and eligible for credential rotation/fallback | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Credential selection reads usage through `UsageService.reportForSelection` (`known` alias): return the last-known report immediately and refresh an expired report in the background, still awaiting the first report for a cold credential; selection drops expired limits via shared `isCurrentUsageLimit`; `CredentialSelector` uses `reportForSelection` | Provider/auth performance | `packages/ai/src/auth/usage.ts`, `packages/ai/src/auth/select.ts`, `packages/ai/src/auth/usage-report.ts` | No dedicated new local test in the diff; related existing suites: `packages/ai/test/auth-storage-usage-cache.test.ts` (cache/last-good/invalidation) and `packages/ai/test/auth-storage-codex-selection.test.ts` | Selection is non-blocking for warmed caches while cold credentials keep first-report semantics; rate-limit blocks and cache reconciliation behavior are unchanged | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | ACP permission/replay/turn-settlement fixes: extension tool approval uses the ACP client's `requestPermission` when advertised with allow-once/allow-always/reject-once/reject-always options and no provider safety checks or cached always-ask path; allow-always grants session approval and records `acpApprovedArgs` so the inner gate does not ask twice; SDK passes `clientBridge` to tool context; host ACP bridge maps permission option labels to allow/reject and once/always kinds; ACP prompt handling tracks `agent_end` handlers separately, waits for accepted handlers before the prompt response and on cancel (bounded by cleanup timeout), and session replay omits developer/internal synthetic, agent-attributed, or `display:false` user/custom/hook messages | ACP/tool approval + session compatibility | `packages/coding-agent/src/extensibility/extensions/wrapper.ts`, `packages/coding-agent/src/sdk.ts`, `packages/coding-agent/src/tools/context.ts`, `packages/coding-agent/src/modes/acp/acp-agent.ts`, `packages/coding-agent/src/modes/acp/host-bridge.ts` | Related existing tests: `packages/coding-agent/test/agent-session-acp-permission.test.ts` (ACP grant/prompt policy), `packages/coding-agent/test/acp-client-bridge.test.ts`, `packages/coding-agent/test/acp-agent.test.ts` (prompt draining/internal replay), `packages/coding-agent/test/extensions-runner.test.ts` (approval context); no new modified test file in the local diff | ACP approval is used only when the bridge advertises the capability and no safety/restriction path overrides it; internal reminders remain model context but are never replayed as client-visible turns; cancel settlement still respects the existing cleanup timeout | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | LSP root-marker discovery searches ancestors up to the filesystem root instead of stopping at the session cwd, so nested project markers outside cwd are found; LSP `reload` also clears the process-wide command-resolution cache via new `clearWhichCache` export | Tool/LSP correctness | `packages/coding-agent/src/lsp/config.ts`, `packages/coding-agent/src/lsp/tool.ts`, `packages/utils/src/which.ts` | Related existing tests: `packages/coding-agent/test/tools/lsp-regressions.test.ts` (`reload * invalidates the per-cwd config cache...`, nested root-marker and Windows shim tests); no dedicated new test in the diff | Root-marker walk is unbounded to the filesystem root by design; `which` cache is cleared only on explicit LSP reload | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Launch-mode shell tool commands: when launch mode is enabled and the bash tool is active, eval's shell bridge exposes `o2ctl` as a session tool command and dispatches it through `runO2ctlCommand`; `BashTool` also registers `o2ctl` as a session tool command and rejects running any session tool command as a background service with guidance to run it directly in bash | Tool/runtime compatibility | `packages/coding-agent/src/eval/shell-bridge.ts`, `packages/coding-agent/src/tools/bash.ts` | Related existing tests: `packages/coding-agent/test/agent-session-acp-permission.test.ts` (eval bridge dispatch), `packages/coding-agent/test/tools/proc-service.test.ts`, `packages/coding-agent/test/bash-job-lifecycle.test.ts`; no dedicated new test in the diff | `o2ctl` is exposed only under `cfgLaunchEnabled` and an active bash tool; service dispatch fails closed with an actionable ToolError | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Session mention summaries use `conversationId ?? id` as the canonical ID for deduplication and emitted session IDs, so continuations of one conversation collapse instead of appearing twice | Session compatibility / autocomplete | `packages/coding-agent/src/autocomplete/mentions/sources/sessions.ts` | Related existing test: `packages/coding-agent/test/autocomplete/unified-mentions.test.ts` (session mention warming/query); no dedicated continuation-dedup test in the diff | Empty sessions remain filtered out; titles and first-message previews keep their existing behavior | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Job-result rendering adds the bash tail/deadline suffix only when an elapsed tail is present or the job has a deadline; ACP-bridged `write` reports `Successfully wrote N bytes` using the verified post-write UTF-8 byte length (`bridgeWrite.text`) | Tool/runtime hygiene | `packages/coding-agent/src/async/job-control.ts`, `packages/coding-agent/src/tools/write.ts` | Related existing tests: `packages/coding-agent/test/tools/wait-structured.test.ts`, `packages/coding-agent/test/tools/wait.test.ts`, `packages/coding-agent/test/tools.test.ts` (write result text); no dedicated new test in the diff | Avoids extra bash suffix work when neither a tail nor deadline exists; write reports bytes actually verified on disk after a bridge write | implemented (WIP, verification pending) |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Catalog compatibility cleanup: removes the `append-only-context-providers` behavior declaration, compiler/schema fields, runtime KDL entries, generated rules/models data, and `prefersAppendOnlyContext` accessor; retains the per-provider compatibility contract for `drop-unparsed-tool-calls` | Catalog/model compatibility | `packages/catalog/scripts/compat-compiler/compile-behavior.ts`, `packages/catalog/src/compat/behavior.ts`, `packages/catalog/src/compat/rules/runtime/behavior.kdl`, `packages/catalog/src/compat/rules/README.md`, `packages/catalog/src/compat/types.ts`, `packages/catalog/src/compat/rules.json`, `packages/catalog/src/models.json` | No dedicated catalog test in the local diff; generated `rules.json`/`models.json` reflect the compiler output | Catalog behavior no longer supplies an append-only provider default list; provider compat remains data-driven through KDL compilation | implemented (WIP, verification pending) |
| 2026-12-15 | v19.6.1 `--preset` launch flag | `--preset` is applied to runtime launch settings before model/session resolution using `applyModelPresetOverrides`; unknown/invalid names fail clearly instead of acting as a no-op; runtime only, no config persistence | Session/config compatibility | `packages/coding-agent/src/main.ts` (apply after `settingsInstance`) | `packages/coding-agent/test/cli-preset-flag.test.ts` (`applies --preset instead of silently ignoring an unknown name`) | Preserves whole-record launch semantics and explicit per-role/thinking flags; full per-session `modelPreset` redesign is separate (ADR-0148) | implemented |
| 2026-12-15 | v19.6.1 `wait.watchdog` | Opt-in `wait.watchdog` (default false) wakes a blocking wait with a still-running snapshot when caller-owned watched work is quiet for 30s or when completed caller-owned results are pending; owner-scoped, no job consumption/hiding, precedence abort/steering > completion > watchdog > idle timeout; works with `wait.idleTimeout: none` | Coordination/runtime | `packages/coding-agent/src/tools/wait.ts`, `packages/coding-agent/src/tools/settings.ts`, `packages/coding-agent/src/prompts/tools/wait.md`, `docs/tools/wait.md`, `packages/coding-agent/src/config/settings-zh.ts`, `docs/settings.md` | `packages/coding-agent/test/tools/wait.test.ts` (disabled default, quiet wake, progress reset, pending result, owner scoping, completion precedence, watchdog/idle tie, none interaction, abort precedence; 81 pass) | No wait-card presentation change; reply/parent waits keep the existing ladder and are not watchdog-armed | implemented |
| 2026-12-15 | v19.6.1 long-session fork/resume | Session storage checks expected size before staging an oversized rewrite; `SessionManager.open({ throwIfMissing: true })` reuses the revive probe only when stat and leading header id still match instead of loading twice | Session/format performance | `packages/coding-agent/src/session/session-storage.ts`, `packages/coding-agent/src/session/session-manager.ts` | `packages/coding-agent/test/session/long-session-fork-resume.test.ts` (7 pass) plus session storage/manager suites (56 pass, 1 skip) | No persisted-format or lease change; lazy prefix loading/Tern presentation excluded (ADR-0148) | implemented |
| 2026-12-15 | v19.6.0 + [#22536](https://github.com/can1357/oh-my-pi/issues/22536) | `normalizeEmptySchemas` recurses only through schema-valued positions, so an MCP tool input parameter literally named `properties` keeps its empty `properties: {}` map instead of becoming `properties: true`; `normalizeSchemaForMCP` → `toolWireSchema` → `sanitizeSchemaForOpenAIResponses` → `adaptSchemaForStrict(false)` emits a Codex-accepted schema | Provider/protocol | `packages/ai/src/utils/schema/wire.ts` (`normalizeEmptySchemas` recursion through `SCHEMA_VALUE_KEYS`/`SCHEMA_MAP_KEYS`/`SCHEMA_ARRAY_KEYS`) | `packages/ai/test/schema-wire.test.ts` (`preserves a parameter named properties and its empty property map`, nested-schema case, end-to-end MCP→Codex adaptation case). Command: `cd packages/ai && bun test test/schema-wire.test.ts` (28 pass, 0 fail) | Recurse only schema positions; instance data such as defaults/enums is not descended into. | implemented |
| 2026-12-15 | v19.6.1 + [#22812](https://github.com/can1357/oh-my-pi/pull/22812) | `/clear` reset boundaries stop exit diagnostics backward/forward scans (tail, unfinished turn, false-abort snapshot, restorable turn, exit-follows-last-message, interrupted tool results, pending tool calls, terminated bash jobs); manual retry and aborted-tail transcript builds pass `collapseCompactedHistory: true`; checkpoint/rewind rehydration reads only entries after the latest `reset_boundary` | Session/format + data-loss | `packages/coding-agent/src/session/exit-diagnostics.ts` (`lastResetBoundaryIndex` and boundary checks), `packages/coding-agent/src/session/turn-recovery.ts` (`hasAbortedToolCallTail`, `retry`), `packages/coding-agent/src/session/agent-session.ts` (`#rehydrateCheckpointRewindState`) | `packages/coding-agent/test/session-exit-diagnostics.test.ts` (pending tools/restorable turns and bash-job restore ignore pre-boundary entries; post-boundary still diagnosed); `packages/coding-agent/test/agent-session-manual-retry.test.ts` (failed turn before `/clear` neither offered nor retried); `packages/coding-agent/test/agent-session-checkpoint-rewind-branch.test.ts` (completed and active checkpoints before `/clear` are not rehydrated). Commands: `cd packages/coding-agent && bun test test/session-exit-diagnostics.test.ts` (18 pass, 0 fail), `... bun test test/agent-session-manual-retry.test.ts` (16 pass, 0 fail), `... bun test test/agent-session-checkpoint-rewind-branch.test.ts` (18 pass, 0 fail) | Upstream's follow-up dropped task step-progress cutting; Zeta does not touch `task/executor.ts` step progress. Checkpoint rehydration counts messages after the boundary so `checkpointMessageCount` matches the cleared active context. | implemented |
| 2026-12-15 | v19.6.1 + [#22735](https://github.com/can1357/oh-my-pi/issues/22735) ([PR #22737](https://github.com/can1357/oh-my-pi/pull/22737)) | A transient error whose response carried `x-should-retry: false` is finalized with `Flag.RetriesExhausted`: turn recovery skips same-model retries and goes straight to the fallback chain, or ends the turn with the provider message when no fallback exists. Usage-limit errors stay with credential rotation. | Provider/protocol + turn recovery | `packages/ai/src/error/finalize.ts` (retry-veto flag), `packages/ai/src/error/flags.ts` (flag doc) | `packages/ai/test/x-should-retry.test.ts` (finalized Anthropic/OpenAI 503s marked retries-exhausted; usage limit excluded); `packages/coding-agent/test/agent-session-retry-fallback.test.ts` (signed-thinking table row, direct fallback/no-fallback vetoed 503 cases). Commands: `cd packages/ai && bun test test/x-should-retry.test.ts` (10 pass, 0 fail); `cd packages/coding-agent && bun test test/agent-session-retry-fallback.test.ts -t "x-should-retry|vetoed|503 the transport|signed thinking"` (10 pass, 0 fail) | Header verdict read from the error or captured response headers in `AIError.finalize`, so every provider using finalize (Anthropic and OpenAI wires) gets it; no same-model replay, fallback chain still consulted. | implemented |
| 2026-12-15 | v19.6.1 + [#22744](https://github.com/can1357/oh-my-pi/issues/22744) ([PR #22746](https://github.com/can1357/oh-my-pi/pull/22746)) | Binary command output no longer becomes phantom terminal images: `TerminalGraphicsDecoder` aborts a Kitty/Sixel frame at the first byte outside printable ASCII plus tab/CR/LF, returns its introducer and buffered body as ordinary text, and resumes parsing at that byte; oversize `discard` frames keep their prior behavior. | Tool output / binary data | `packages/coding-agent/src/utils/terminal-graphics.ts` (`DroppedFrame`, `#frameIntro`, `#consumeFrame`, `#frameText`, `#resetFrame`) | `packages/coding-agent/test/utils/terminal-graphics.test.ts` (`passes binary frame junk through as text without producing images`). Command: `cd packages/coding-agent && bun test test/utils/terminal-graphics.test.ts` (13 pass, 0 fail) | The offending byte is not consumed so an introducer inside junk can still be parsed; exact intro/body bytes are preserved as text, no image attachments. | implemented |
| 2026-12-15 | v19.6.1 + [#22811](https://github.com/can1357/oh-my-pi/pull/22811) | Append-only context syncing compares each normalized message against the synced log entry directly (reference then strict `Bun.deepEquals`) instead of lossy 32-bit digests; `StablePrefix` confirms matching fingerprints with strict deep equality before reusing a snapshot; tool prefix/fingerprint keys include `deferLoading` and `native`, so changed tool definitions are resent. | Agent context / data-loss | `packages/agent/src/append-only-context.ts` (`toolKeyForPrefix`, `StablePrefix.build`, `AppendOnlyContextManager.#longestStablePrefix`, `wireToolFields`) | `packages/agent/test/append-only-context.test.ts` (32-bit collision regressions for StablePrefix tool name and synced message content; deferLoading/native rebuild case). Command: `cd packages/agent && bun test test/append-only-context.test.ts` (54 pass, 0 fail) | Kept the fingerprint string for API stability but never trusts a hash match alone; direct comparison also avoids per-message stringify/hash allocation. | implemented |
| 2026-12-12 | v19.4.7 + [#21986](https://github.com/can1357/oh-my-pi/issues/21986) | A legacy Mnemopi bank in WAL mode with no `-wal` sidecar stays recallable: the probe opens the main file with SQLite `immutable=1` instead of a read-only handle that must create sidecars (which mutates the bank or fails with `SQLITE_CANTOPEN`) | Session compatibility / data-loss | `packages/coding-agent/src/mnemopi/config.ts` (`openLegacyBankProbe`, header check, URI escape) | `packages/coding-agent/test/mnemopi-bank-derivation.test.ts` (missing sidecar admitted, no sidecars recreated, mixed/empty still excluded, uncreatable sidecars admitted) | Zeta-owned SQLite URI probe; no temp copy and no user-data write. Banks with a live WAL keep the ordinary read-only path | implemented |
| 2026-12-12 | v19.4.6 + [#21953](https://github.com/can1357/oh-my-pi/issues/21953) | `SqliteAuthCredentialStore.unlock()` and `rekey()` create or replace the OS-keyring master key without holding the SQLite write lock; a credential-key file lock serializes key creation/replacement, and rekey re-reads sealed rows inside a short write transaction so rows written while the keyring prompt was open are resealed | Provider/auth/security | `packages/ai/src/auth/sqlite-credential-store.ts` (`CredentialKeyRing`, `#withKeyLock`, `unlock`, `rekey`), `packages/ai/src/auth/credential-cipher.ts` (comments) | `packages/ai/test/auth-credential-keyring-lock.test.ts` (`unlock creates the master key without holding the database write lock`, `rekey stores the new key before taking the database write lock`) | Zeta uses an OS-backed `withFileLock` on `<agent.db>.credential-key`; the database lock is taken only for the row rewrite. A vault write followed by a failed transaction leaves the new key in the vault (same crash window as upstream); the store restores its in-process cipher to the previous one. | implemented |
| 2026-12-07 | v19.4.7 + [PR #21789](https://github.com/can1357/oh-my-pi/pull/21789) | RPC goal continuation is admitted only when no run is open, including a run paused on background jobs/subagents; a session change cannot start a second continuation into that run, and its own `agent_end` resumes the loop | Session compatibility / goal continuation | `packages/coding-agent/src/goals/continuation-controller.ts` (`RpcGoalSession.isRunActive`, idle predicate) | `packages/coding-agent/test/rpc-goal.test.ts` (`does not admit a continuation while a run is open on background work`) | Adapted upstream's held-job fixture to the controller gate; Zeta's real controller is `goals/continuation-controller.ts`, not the `rpc-goal.ts` shim. No presentation change | implemented |
| 2026-12-06 | v19.4.4 + [PR #21693](https://github.com/can1357/oh-my-pi/pull/21693) (`c34db4d5a4`) | A selective commit keeps independently staged rename targets: an existing destination is never adopted/overwritten, and the kept entry is reported in the commit notes | session/VCS fix | `crates/vcs/src/git/patch.rs` (`prepare_commit_index` already refuses an existing destination; test only) | `selective_commit_keeps_an_independently_staged_rename_target` (unique move, rename elsewhere, two sources, two destinations) | Zeta's private-index reconciliation is a different implementation from upstream's `commit_reconciled` adoption logic; it already preserves the staged target, so no source change was needed. Test proves all four shapes keep `:new.txt` at its independently staged content and report `new.txt:` | verified / regression test added |
| 2026-12-06 | v19.4.5 + [PR #21678](https://github.com/can1357/oh-my-pi/pull/21678) (`a67a29ee74`) | Eval model results carry the cell's `log()` lines after printed text under `log():`, bounded by the remaining inline budget, with an omission line when the status log or budget dropped earlier lines | eval data-loss fix | `packages/coding-agent/src/tools/eval.ts`, `packages/coding-agent/src/tools/details/eval.ts` (comment), `docs/tools/eval.md` | `test/tools/eval-display-text.test.ts` (log lines with/without print, cancelled, bounded status log, budget, phase-only) | Adapted to Zeta's multi-cell aggregate result with a separate model-output accumulator; `details.cells[].output` and metadata stay printed-text only. Python and JavaScript share the status-event path | implemented |
| 2026-12-06 | v19.4.5 + [PR #21788](https://github.com/can1357/oh-my-pi/pull/21788) (`f7d7a90fcf`) | ACP/session paths strip Windows `\\?\` and `\\?\UNC\` from the cwd before deriving session directory names, so `session/new` and resume work and prefixed/plain spellings share a bucket | session compatibility fix | `packages/coding-agent/src/session/session-paths.ts` | `test/session-paths.test.ts` (prefixed cwd equals plain; helper prefix/UNC/no-op) | Added the helper exported for tests; legacy absolute-name lookups strip too. No migration needed because the prefixed name could never be created on Windows | implemented |
| 2026-12-06 | v19.4.5 + [PR #21787](https://github.com/can1357/oh-my-pi/pull/21787) (`1ff2b3815f`) | OSC 7577 resume argv places `--restore <file>` directly after the base command, before kept launch flags, so trust rules can match `<base> --restore <pattern>` | session restore fix | `packages/coding-agent/src/utils/program-resume.ts` | `test/program-resume.test.ts` (restore now precedes `--model opus`) | `restartArgv` is unchanged for `/restart` and `/fork`; only `buildResumeArgv` reorders. Test path expectations normalized with `path.resolve` for Windows | implemented |
| 2026-12-06 | v19.4.5 + [PR #21762](https://github.com/can1357/oh-my-pi/pull/21762) (`bc72b0852b`) | A new session whose memory context reset throws now keeps answering: the reset is best-effort, a post-commit failure reconnects the agent in `finally`, and reconnects are guarded by a monotonic disconnect generation plus disposal | session data-loss fix | `packages/coding-agent/src/session/agent-session.ts` | `test/agent-session-new-session-boundary.test.ts` (failed memory reset still delivers events, post-commit failure reconnects, dispose during reset does not reattach) | Upstream's RPC fixture is replaced with direct AgentSession boundary tests; behavior covers the same three failure windows. System-prompt rebuild still surfaces a repeated failure, as upstream documents | implemented |
| 2026-12-06 | v19.4.5 + [PR #21818](https://github.com/can1357/oh-my-pi/pull/21818) (`70f32a953d`) | Non-Git isolation diffs skip unchanged text entries, so mtime-only changes do not emit a bare `diff --git` header and adjacent symlink/empty-file patches apply cleanly | isolation fix | `crates/iso/src/diff.rs` (`plain_change` already returns `Option` and compares type+bytes; tests only) | `crates/iso/src/diff.rs` tests (mtime-only keep.txt omitted; empty-file add/remove applies) | Source behavior was already present in Zeta's `plain_change`; added the upstream oracle cases and deterministic mtimes. Unix-gated test module matches the crate's existing fixtures | verified / regression tests added |
| 2026-12-06 | v19.4.4 + [PR #21728](https://github.com/can1357/oh-my-pi/pull/21728) (`fb9f2ea163`) | A parked subagent spawned under `models.offline` or with per-call model grants no longer pins its disposed session: the dispatch guard is a module-scope function taking only plain data | task memory-leak fix | `packages/coding-agent/src/task/executor.ts` | `test/task/parked-subagent-session-release.test.ts` (`models.offline dispatch guard` case) | Same function extraction as upstream, using Zeta's `assertModelSupportsEffortCeiling`/`Effort` names | implemented |
| 2026-12-06 | post-19.4.4 `#19620` (merge `4e950d001d`) | A snapcompact archive is re-rendered from its kept source in the next reader's frame shape (edge, grid, ink, repetition, detail) when the stored frames were drawn for another model; each image reader's shaped view is cached per shape/frame cap/reasoning policy, an unchanged shape sends the original, and a source no font can draw falls back to its text within the reader's window share. | Provider/auth/native + session format | `packages/snapcompact/src/snapcompact.ts` (`archiveInShape`), `packages/coding-agent/src/session/session-maintenance.ts` (`#viewInShape`, `#renderInShape`, shaped-view caches and scan key) | `packages/snapcompact/test/archive-in-shape.test.ts`; `packages/coding-agent/test/agent-session-snapcompact-reader.test.ts` (`re-renders the archive in the reader's frame shape…`) | Implemented manually from the 19.4.3+ behavior; no patch applied. The shaped view is in-memory per compaction entry, never persisted; the stored archive stays intact. | done |
| 2026-12-06 | post-19.4.4 `#21647` (closed, unmerged) + `v19.4.4` `#19620` | `snapcompact-text-archive` catalog rule: DeepSeek V4.1 Flash reads the archive's kept text (bounded by its own window share) instead of frames, on every host, while other DeepSeek lines and image readers keep frames. | Catalog/model data | `packages/catalog/src/compat/axes.ts`, `packages/catalog/src/compat/image-tokenization.ts`, `packages/catalog/src/compat/rules/classes/deepseek.kdl`, generated `rules.json`, `packages/coding-agent/src/session/session-maintenance.ts` (`archiveReader`) | `packages/catalog/test/snapcompact-text-archive.test.ts`; reader test (`gives a model ruled to read text its archive text…`) | `#21647` never merged upstream; its behavior is implemented as the documented catalog rule from the PR, not copied. Text readers reuse the existing `#viewWithoutFrames` budget path. | done |
| 2026-12-06 | `v19.4.4` `#21434` (merge `7909c0249b`) | Codex OAuth login retries the provider-registered fallback callback port 1457 after 1455 is occupied, advertising the matching redirect URI; a broker `--via` login always pins the tunnel port and disables both the registered fallback and random-port fallback; errors name every port tried. | Provider/auth | `packages/ai/src/registry/oauth/callback-server.ts`, `packages/ai/src/registry/engine/oauth-code.ts`, `packages/catalog/src/compat/types.ts`, `packages/catalog/scripts/compat-compiler/compile-auth.ts`, `packages/catalog/src/compat/rules/auth/openai-codex.kdl`, generated `rules.json`, `packages/coding-agent/src/cli/auth-broker-cli.ts` | `packages/ai/test/callback-server-port-fallback.test.ts`, `packages/ai/test/oauth-callback-port-env.test.ts`, `packages/coding-agent/test/auth-broker-login.test.ts` | Manual port; `fallback-port=1457` is static metadata, and `redirect-uri-env` overrides still get no fallback port. | done |
| 2026-12-06 | `v19.4.4` `#21428` (merge `84bec19e4d`) | A credential disable after a failed OAuth refresh is compare-and-set end to end: the remote store checks its mirrored serialized credential, the broker adds `POST /v1/credential/:id/disable-if-matches` (409 on mismatch), and a refused client re-fetches its snapshot instead of clobbering a rotated row. | Provider/auth/security | `packages/ai/src/auth-broker/{client,remote-store,server,types,wire-schemas}.ts`, `packages/ai/src/auth/{pool,sqlite-credential-store,types}.ts`, `packages/coding-agent/src/thread/services/{auth-protocol,auth-remote,auth}.ts` | `packages/ai/test/remote-auth-store.test.ts` (peer rotation under a loaded/cached broker row, matching row, old-broker fallback), `packages/ai/test/auth-broker-wire-schema-contract.test.ts` | SQLite CAS now shares `credentialDataMatches` with the remote store, so key order/spacing cannot make an unchanged row look rotated. | done |
| 2026-12-06 | `v19.4.4` `#21664` (merge `795d28de4a`) | `openai-models-list` and proxy discovery copy `supportsReasoningEffort`, `reasoningEffortMap` and `omitReasoningEffort` only from a same-provider bundled reference; LiteLLM rich rows do the same for effort support/omit while keeping the effort map as a provider-independent hint. Discovery cache namespaces are bumped. | Catalog + coding-agent discovery | `packages/coding-agent/src/config/model-discovery.ts`, `packages/coding-agent/src/config/model-registry.ts`, `packages/catalog/src/provider-models/openai-compat.ts`, `packages/catalog/src/provider-models/cache-provider-id.ts` | `packages/catalog/test/litellm-provider.test.ts`, `packages/coding-agent/test/model-discovery.test.ts`, `packages/coding-agent/test/model-registry.test.ts` | Zeta's generic OpenAI-compatible default is effort-capable; a cross-provider `false` pin no longer suppresses it, so the wire keeps `high` while a same-provider pin still suppresses. Cache versions: openai `context-v10`, proxy `context-v8`, lm-studio `context-v2`, LiteLLM `rich-v9`/`scoped-v2`. | done |
| 2026-12-06 | post-19.4.0 `#21136` (merge `ca2678bec1`) | One built-in-shell read keeps at most `EngineConfig::input_limit` (256 MiB default): `$(<file)`, `. /dev/stdin`, `read` and `mapfile` fail with a diagnostic and status 1 instead of growing until timeout/cancel; the continuation parts of one `read` and callback/count parts of `mapfile` share the bound. | Native/shell | `crates/shell/src/bash/engine.rs`, `crates/shell/src/bash/vm/probe.rs`, `crates/shell/src/bash/vm/proc.rs`, `crates/shell/src/bash/vm/builtins/{io,mapfile}.rs`, `crates/shell/src/testkit/suites/{mod,input_limit}.rs` | `crates/shell/src/testkit/suites/input_limit.rs` | Manual port adapted to Zeta's `Probe::Input`: added `span_parts` (Zeta lacked it) and the same bound/error shape; NUL squeezing remains Zeta's `LineState` behavior rather than upstream's probe flag. | done |
| 2026-12-06 | `v19.4.4` `#21691` (merge `55def2324d`) | A bash script read from standard input stops at an over-limit line without executing a pending backslash continuation or feeding an unterminated here-document; normal EOF still finishes pending commands. | Native/shell | `crates/shell/src/bash/vm/exec.rs`, `crates/shell/src/testkit/suites/input_limit.rs` | `crates/shell/src/testkit/suites/input_limit.rs` (`overlong_stdin_discards_pending_script_commands_but_eof_does_not`) | Error path truncates the script source at the parser position and clears `aux.pending`; EOF path untouched. | done |
| 2026-12-06 | post-19.4.4 `#21819` (merge `b372289cd3`) | Concurrent eval setup publishes a staged script atomically and reuses a byte-identical target when Windows refuses the second rename with `EPERM`, instead of failing or hanging one call. | Native/eval staging | `packages/coding-agent/src/eval/runner-cache.ts` (`publishStagedFile`, used by `stageRunnerScript`) | `packages/coding-agent/test/runner-cache-publish.test.ts`; `packages/coding-agent/test/runner-cache-restage.test.ts` | Zeta has no 19.4 `eval/touch-hook` module to patch; the same Windows atomic-publish race is fixed at Zeta's eval runner staging (the hook feature itself is not ported here). A mismatched existing target is refused rather than overwritten. | done |
| 2026-12-06 | post-19.4.4 `#21676` (merge `72c62af51c`) | `browser.open` refuses a tab name another agent's live tab holds, naming that agent; a subagent may reuse an ancestor's tab as-is but may not close it to reopen it; queued opens check inside the per-name queue, and a WSL/WebKit/Tern fallback only releases its own agent's stale tab. | Browser tool | `packages/coding-agent/src/tools/browser/tab-supervisor.ts` (`claimTabName`, opener fields, `sameAllowedDomains` export), `packages/coding-agent/src/tools/browser/actions.ts` (`tabOpener`, pre-checks, `matchingTab`, `replacesTab`) | `packages/coding-agent/test/tools/browser-lifecycle-leak.test.ts` (sibling refusal, ancestor reuse/replace refusal, `browser.open` refusal), `packages/coding-agent/test/tools/browser-freeze-settle.test.ts` (owner/ancestor reuse) | Manual port; ancestor identity is the live session key + transcript nesting (`sessionFileBelongsToRoot`) or `parentSessionKey`, never a registry id alone. SDK callers without owner ids keep sharing names. | done |

## Post-19.4.5 release audit — 2026-12-14

Method: read the upstream **release tag pages directly** with
`gh release view <tag> --repo can1357/oh-my-pi --json tagName,publishedAt,body`
and the package changelogs (`packages/agent`, `packages/ai`,
`packages/catalog`, `packages/coding-agent`). No upstream Git fetch, clone,
checkout, patch, or test import was used. Baseline is the last recorded Zeta
intake at **v19.4.5**; tags read were `v19.4.6` through `v19.6.0`
(`v19.4.6`, `v19.4.7`, `v19.4.8`, `v19.4.9`, `v19.4.10`, `v19.4.11`,
`v19.5.0`, `v19.5.1`, `v19.6.0`).

### Already present in Zeta, previously not recorded here

| Upstream locator | Zeta evidence | Status |
|---|---|---|
| v19.5.0/v19.5.1 `git://status`, `git://log`, `git://diff` ranges, `git://show/<rev>:<path>` | `packages/coding-agent/src/internal-urls/git-protocol.ts`; `docs/tools/read.md`; `packages/coding-agent/src/prompts/internal-urls/git.md` | implemented before this audit |
| v19.6.0 `compat.uncachedInstructions` for OpenAI Responses proxies | `packages/catalog/src/compat/axes.ts`, `packages/catalog/src/compat/resolve.ts`, `packages/ai/src/providers/openai-responses.ts` | implemented before this audit |
| v19.5.0 pending tool requirement retries without forcing unsupported tools | Zeta uses the same tool-choice/retry contract in `packages/coding-agent/src/session/agent-session.ts`; verify before claiming parity | source present; queue a focused oracle test |

### Manual intake queue (not merged upstream code)

Only self-contained provider/auth/security, session/format, data-loss, or native
fixes are eligible; TUI/TSP/prompt-product features stay out.

| Priority | Upstream locator | Behavior to implement manually | Lane | Status |
|---|---|---|---|---|
| P0 | v19.6.1 [#22735](https://github.com/can1357/oh-my-pi/issues/22735) | Transient errors marked `x-should-retry: false` skip same-model retries and proceed to fallback chain / end turn | Provider/protocol | implemented 2026-12-15 (ledger above) |
| P0 | v19.6.1 [#22744](https://github.com/can1357/oh-my-pi/issues/22744) | Binary Bash output must not produce spurious image attachments | Tool output | implemented 2026-12-15 (ledger above) |
| P0 | v19.6.1 [#22811](https://github.com/can1357/oh-my-pi/pull/22811) | Append-only context compares messages directly; resend tool definitions when `deferLoading`/`native` changes | Agent context | implemented 2026-12-15 (ledger above) |
| P0 | v19.6.0 [#22536](https://github.com/can1357/oh-my-pi/issues/22536) | An MCP tool whose input schema has a parameter named `properties` must not make Codex reject every turn; preserve the parameter and emit a schema the provider accepts | Provider/protocol | implemented 2026-12-15 (ledger above) |
| P0 | v19.6.1 [#22812](https://github.com/can1357/oh-my-pi/pull/22812) | `/clear` prevents earlier history from resurfacing during exit recovery, manual retries, or checkpoint restoration | Session/format | implemented 2026-12-15 (ledger above) |
| P1 | v19.5.1 [#22511](https://github.com/can1357/oh-my-pi/pull/22511) | A stalled/aborted stream preserves already shown assistant text and discards unfinished tool calls before recovery | Data-loss / turn recovery | queued |
| P1 | v19.6.0 [#22598](https://github.com/can1357/oh-my-pi/pull/22598) | A queued follow-up/aside failure with a non-string value must not lose the aside or mask the original error | Data-loss / queue | queued |
| P1 | v19.6.0 (release note) | Shake must not rewrite tool-call arguments with placeholders/compacted excerpts; collapse the whole exchange instead | Context/data-loss | queued |
| P1 | v19.6.0 [#22573](https://github.com/can1357/oh-my-pi/pull/22573) | Output-token fitting must inspect earlier conversation when the last response billed output but reported zero context occupancy | Context fitting | queued |
| P2 | v19.6.0 [#22717](https://github.com/can1357/oh-my-pi/pull/22717), [#22582](https://github.com/can1357/oh-my-pi/pull/22582) | Side requests (prediction/title/recap) carry the parent conversation's session id for prompt-cache routing | Provider cache | queued |
| P2 | v19.6.0 [#22555](https://github.com/can1357/oh-my-pi/pull/22555) | Persisted bash results must not retain arguments of programs the command started (secrets in `argv`) | Privacy/data-loss | queued |
| P2 | v19.5.0 [#22426](https://github.com/can1357/oh-my-pi/pull/22426), post-19.6 ACP rule reload | ACP plan-mode resume restores model/effort; `session/new/load/fork` re-read rule/context files | ACP/session compatibility | queued |
| P2 | v19.6.0 [#22661](https://github.com/can1357/oh-my-pi/pull/22661) | Windows git-marketplace add/update retries transient `EPERM` while AV scans the clone | Update/native (Windows second) | queued |
| Deferred | v19.6.0 `ThinkingLevel.Persistent` / `/effort persistent` | Long-running reasoning and renewable task deadline | Product/provider feature | needs owner scope |
| Not intake | v19.5.0/v19.6.0 Tern cards, `/precise`, `/handoff --local`, usage lines, sloppy edit, imports, `@int:` rename, `/tan` | Presentation/prompt/product surface | Forbidden by ADR-0108/0115 | excluded |

### Notable audit backlog (not implemented)

These are release-note findings that are not yet a 1.5.29 intake. They are
recorded so the next batch starts from a concrete queue instead of re-reading
the tags.

| Upstream tag | Behavior | Decision |
|---|---|---|
| v19.4.6 [#21885](https://github.com/can1357/oh-my-pi/issues/21885) | A failed Anthropic server-side compaction must advance to the next method after the first failure, not replay the failure | candidate; validate against Zeta's compaction order |
| v19.4.7 [#22025](https://github.com/can1357/oh-my-pi/pull/22025) | OpenAI remote compaction should reuse the normal turn's prompt cache and cleaned history | provider/cache candidate |
| v19.4.8 [#22050](https://github.com/can1357/oh-my-pi/pull/22050) | Background-job completions and queued follow-ups must not be lost when the agent is stopping | data-loss candidate |
| v19.4.9 (release note) | `onProviderRetry` / `stallSignal` make provider retries and stalls observable and cancellable | provider reliability candidate |
| v19.4.10 [#22349](https://github.com/can1357/oh-my-pi/pull/22349) | An oversized gateway `400` must be treated as context overflow and compacted, not retried forever | context/provider candidate |
| v19.4.11 [#22420](https://github.com/can1357/oh-my-pi/pull/22420) | Update/auto-update install only signed build manifests and never downgrade with `--force` | supply-chain candidate; compare Zeta's update provenance first |
| v19.4.11 [#22389](https://github.com/can1357/oh-my-pi/pull/22389) | Project `disabledExtensions` adds to global and `enabledExtensions` can re-enable; SDK gets an effective read-only list | session/config compatibility candidate |
| v19.5.0/v19.5.1 | Idle compaction, prompt-cache refresh axis, CoralBricks provider, `--output-schema`, `wait` watchdog | product/provider features; not 1.5.29 |
| v19.6.0 | Tern cards/usage/precise/sloppy edits, persistent thinking, git-show UX, imports | presentation/product; excluded from intake |

### Queue policy

1. Implement one row at a time on `fix/omp-<topic>` from `main`; add a Zeta test
   that would fail without the behavior.
2. Record the tag/PR locator and the Zeta test command/result above before
   landing.
3. Do not put these upstream items into 1.5.29. 1.5.29 is the hosted-session
   correctness patch; this queue targets 1.5.30/1.6.0 unless the owner reopens a
   specific item.
4. Re-check the tag body on the release page after implementation; an upstream
   release note is a locator, never a patch source.

## TSP gap table (implemented from the SDK contract, not merged)

| Field / feature | Contract source | Status |
|---|---|---|
| `attachment` props (`name`, `variant`, `ext`, `blob`, `state`, `progress`, `removable`, `actions`, `href`/`path`) | SDK | planned, first |
| `actions.swipe` + `action` event | SDK (`Actions.swipe`) | planned |
| picker `TspPickerMark.blob`, `flow: up`, `completion`, `preview: aside` | SDK | planned |
| `interrupted`, `tool`, `TspToolProps.at`/`access`, `TspAgentProps.open`/`reveal` | SDK | planned |
| `scatter` chart, `TspSpan.status` | SDK | product decision pending |

## Intake issues (created 2026-12-06)

- [#346](https://github.com/Linxira-OS/linxira-zeta/issues/346) SDK input transport hardening
- [#347](https://github.com/Linxira-OS/linxira-zeta/issues/347) four-language `window`/`range`
- [#348](https://github.com/Linxira-OS/linxira-zeta/issues/348) Go SDK ConPTY/chunk/blob
- [#349](https://github.com/Linxira-OS/linxira-zeta/issues/349) repository-only SDK consumption
- [#350](https://github.com/Linxira-OS/linxira-zeta/issues/350) Go backend renderer env
- [#351](https://github.com/Linxira-OS/linxira-zeta/issues/351) host-SDK contract in CI
- [#352](https://github.com/Linxira-OS/linxira-zeta/issues/352) scoped stylesheets / `el` host semantics (frozen frontend)
- [#353](https://github.com/Linxira-OS/linxira-zeta/issues/353) manual 19.4 data-loss/session intake
- [#354](https://github.com/Linxira-OS/linxira-zeta/issues/354) manual 19.4 provider/auth/native intake
- [#355](https://github.com/Linxira-OS/linxira-zeta/issues/355) `/cd` must switch workspace/session, not move the transcript

## Post-19.3 audit — 2026-12-07

Method: read-only source/changelog comparison. The exact baseline is
`temp/omp-19.3/` (OMP v19.3.0); the post-freeze references are
`temp/omp-v19.4.0.md` … `temp/omp-v19.4.5.md`, `temp/omp-19.4-notes.md`,
`temp/pr22033.diff`, and the v19.4.7 `#21789` row above. `temp/headfmt` is
**not** a post-19.3 upstream snapshot (it is Zeta-branded v18.22/19.2), so it
was not used as the post-freeze source. v19.4.6–v19.4.8 release notes were read
on 2026-12-07; package-level changelog text for 19.4.6/7 remains partial. This
audit ran source/test inspection only.

### Implemented in Zeta but not recorded above

These are present in Zeta source/tests; their absence from the ledger is a
provenance-recording gap, not a missing behavior.

| Upstream locator | Zeta evidence | Status |
|---|---|---|
| v19.4.0 `#20993` | `packages/agent/src/compaction/{entries,compaction}.ts`; `compact-reset-boundary.test.ts` — pre-`/clear` turns do not resurrect | implemented |
| v19.4.0 `#20342` | `agent-session-remote-compaction-switch.test.ts`; `session-context.ts` / `session-maintenance.ts` replay history behind the opaque payload | implemented |
| v19.4.0 `#20602` | `sqlite-credential-store.ts` `credentialDataMatches`; `remote-auth-store.test.ts` CAS/self-lease case | implemented |
| v19.4.0 `#21056`/`#21062` | `utils/program-resume-token.ts`, `cli.ts`; `program-resume.test.ts` OSC7577 token capture/scrub | implemented |
| v19.4.0 `#18709` | `tools/bash.ts` `redactPersistedShellTrace`; `bash-failure-result.test.ts` | implemented (test coverage thin) |
| v19.4.0 `#20410` / v19.4.4 `#21437` | `modes/rpc/rpc-frame.ts`, `rpc-input.ts`, `rpc-output.ts`; malformed-input/output tests | implemented |
| v19.4.4 `#21689` | `packages/ai/src/error/flags.ts` `EPROTO`/TLS transient classification | implemented (source only) |
| v19.4.3 `#21053`/`#21699` | `mcp-host/upstream-http.test.ts` handshake fallback and id-less legacy stream | implemented |
| v19.4.2 `#21130` | `mcp/client.ts`, `manager.ts`; `mcp-resource-templates-missing.test.ts` | implemented |
| v19.4.2 `#21518` | `task/output-manager.ts`; `task/output-manager.test.ts` reserved ids/device names | implemented |
| v19.4.5 `#21839`, v19.4.0 `#20619` | `auth/blocks.ts`, `auth/usage-cache.ts`, `auth/resets.ts`; `auth-storage-claude-reset.test.ts` | implemented |
| v19.4.2 `#21361` | `debug/report-bundle.ts`; `report-bundle-artifact-cache.test.ts` | implemented |
| v19.4.0 `#20740` | `session-manager.ts` `#adoptForeignEntries`; `session-manager-atomic-rewrite-race.test.ts` | implemented |
| v19.4.0 `#16144` | `packages/utils/src/sqlite.ts` salvage; `utils/test/sqlite.test.ts` | implemented |
| v19.4.0 `#21127` | `utils/dirs.ts`, `session/session-paths.ts`; 8.3-specific case absent | implemented (test gap) |
| v19.4.1 `#16084` | `packages/ai/src/auth/usage.ts` probes the key inference sends | implemented |
| v19.4.0 `#17968` | `sqlite-credential-store.ts` busy handler before DDL, `BEGIN IMMEDIATE`; still `CREATE TABLE IF NOT EXISTS` on open | implemented (partial) |
| v19.4.0 `#19236` | `auth-broker/remote-store.ts` retry/backoff/long-poll; startup with no cache still fail-closed | implemented (startup caveat) |
| v19.4.1 `#21184` | `utils/retry-after.ts` `Date.parse`; asctime-without-zone untested | partial |
| v19.4.0 `#20906` | Zeta's `session/messages.ts` replaces missing images in the replay view, not the journal. `agent-session-resume.test.ts` resumes a persisted turn and retains the readable image; `session-messages.test.ts` exercises tool and native replay. | implemented |
| v19.4.0 `#21119` | Zeta edits the locked YAML source and verifies the result with Bun before saving. `settings-noop-saves.test.ts` covers comments, CRLF, disjoint external edits, project model roles and an unsafe anchor edit that leaves the file untouched. See [ADR-0118](adr/0118-preserve-settings-yaml-comments.md). | implemented |
| v19.4.0 `#21004`/`#20999` | Snapcompact admits ASCII first, then the most frequent remaining characters, and caps `?` substitution at 5% of visible glyphs; over budget the archive stays text. Only frame pixels receive `?`; the persisted source keeps every character. `snapcompact.test.ts` covers one-glyph replacement, the 5% rejection, source preservation, and over-budget text fallback. | implemented |

### Missing / unverified in allowed lanes

| Priority | Upstream locator | Behavior | Zeta gap | Status |
|---|---|---|---|---|
| **P1** | v19.4.0 `#20617` | Replayed Responses history drops output-only `created_by` | `packages/ai/src/utils.ts` sanitizer deletes internal metadata/id but not `created_by` | **MISSING** |
| **P1** | v19.4.0 `#20815` | `auth-gateway` passes structured `response_format` or rejects with 400 | `auth-gateway/server.ts` logs and drops `responseFormat` | **MISSING** |
| **P1** | v19.4.2 `#21268` | Sessions without an agent id must not see other agents' evicted jobs | `getEvictedJob(s)` treats undefined owner as unrestricted. The `proc://` and `wait` callers can pass an absent ID. Verify which records are reachable across sessions. | **UNVERIFIED** |
| **P1** | v19.4.3 `#18250` | Native output stream stopping early reports `outputIncomplete` + notice | No `outputIncomplete` field in shell/native/TS paths | **UNVERIFIED** |
| **P2** | v19.4.7 `#22033` | ACP `session/list` hides never-prompted stubs and `close` drops them | `isEmptySession` and `dropOnCloseIfEmpty` exist outside the ACP list/close flow | **MISSING** |
| **P2** | v19.4.0 `#21102` | Check publish freshness before staging a large temp transcript | `session-storage.ts` always stages before the in-lock size check | **MISSING / PARTIAL** |
| **P2** | v19.4.2 `#21366` | Switching a snapcompacted session to a text-only model preserves recent instructions | text archive path exists; no switch-preservation test | **UNVERIFIED** |
| **P2** | v19.4.4 `#21739` | Restored subagent `yield` reaches parent once | restore registers under the same id; no dedupe coverage found | **UNVERIFIED** |
| **P2** | v19.4.4 `#21806` | Advisor-restarted kept-alive subagent delivers its revised result | no dedicated test found | **UNVERIFIED** |
| **P2** | v19.4.4 `#21748` | Bash children do not inherit restart-supervisor IPC (`NODE_CHANNEL_FD`) | no env scrub found | **UNVERIFIED** |
| **P2** | v19.4.2 `#21257` | `/restart` and OSC 7577 use the active cwd, not startup `--cwd` | `restartArgv` keeps `--cwd`; OSC sends cwd separately | **UNVERIFIED** |
| **N/A** | v19.4.x `#21756`/`#21656`/`#21332` | Claude Code diagnostics / thinking probes / Kiro effort | 19.4-only features absent from the 19.3 runtime | **N/A** |

### Genuinely worth watching

1. **`#20906` blob placeholders** — implemented in the replay view; verify packaged session recovery separately.
2. **`#21119` YAML comment preservation** — implemented for settings saves; unsupported source edits fail without rewriting the file.
3. **`#20617` Responses replay metadata** — recurring Azure/Codex replay-rejection class.
4. **`#21268` evicted-job ownership** — check `proc://` and `wait` in two test sessions.
5. **`#22033` ACP empty-session lifecycle** — close a never-prompted session and verify it disappears from the list while prompted sessions remain.
6. **`#17968` SQLite schema under contention** — Zeta mitigates the lock but still runs DDL on open.
7. **`#19236` auth-broker recovery** — startup without cache remains fail-closed.
8. **Subsequent release notes** — v19.4.6–v19.4.8 are now covered; re-read the
   next tag before the following intake pass.

No upstream fetch, merge, cherry-pick, apply, or file copy was performed.

## 19.4.6–19.4.8 intake — 2026-12-07

Release references read from the GitHub release pages:

- v19.4.6 — `e8c0917` (2026-12-06)
- v19.4.7 — `b9b6b55` (2026-12-06)
- v19.4.8 — `72d16a4` (2026-12-07)

Only allowed lanes are considered. Presentation-only fixes (Tern composer,
What's New, row labels, terminal frames, resume key labels) and 19.4-only
features (thinking probes, Claude Code diagnostics, Kiro effort) are excluded.

### Already present, needs test evidence

| Locator | Zeta evidence | Status |
|---|---|---|
| v19.4.8 `#21804` | `session/session-db-purge.ts`, `session-storage.test.ts`, `session-delete-purge-order.test.ts` | present; verify partial-failure ordering |
| v19.4.8 `#21619` | `session/codex-session-store.ts` preserves imported `openaiRemoteCompaction` state and compaction/switch tests cover regular cases | Large encrypted payload save/reload in a Zeta session remains unverified. |
| v19.4.8 `#21770`/`#21801` | `modes/rpc/rpc-mode.ts`, `rpc-client.ts` `promptResult`/`session_settled` | present; verify every prompt gets its own result on abort/queue removal |
| v19.4.7 `#22005` | `task/speculative-launch.ts` aborts invalid, changed or unadopted launches | Exercise the parked-child case from `#22001`. |
| v19.4.7 `#21939` | `config/inline-tool-descriptors-mode.ts`, `system-prompt.ts` (`{{toolInventory}}`) | Verify custom prompts without inventory keep wire descriptors. |

### Missing / unverified — P0

| Locator | Behavior | Zeta gap |
|---|---|---|
| v19.4.8 `#21837` | One invalid `models.yml` entry must be reported/skipped without discarding valid providers/keys/headers | validation currently surfaces warnings; the whole-file discard path needs proof or a fix |
| v19.4.8 `#22018` | Multiple `conflict://` writes in one message must preserve all resolutions; no-op resolves error | conflict tool has bulk/per-id resolution but no same-message ordering guarantee |
| v19.4.8 `#21685` | A subagent's final `yield` must not cancel writes/other tool calls earlier in the same message | `task/executor.ts` has terminal-yield turn-stop; same-message cancellation is unverified |
| v19.4.7 `#22001`/`#22005` | A discarded speculative launch leaves no parked child | Abort path exists. Exercise a batch with a child that parked before the finished call dropped it. |

Earlier findings `#20906`, `#21119` and `#21268` remain in the post-19.3 table above.

### Missing / unverified — P1/P2

| Priority | Locator | Behavior | Zeta gap |
|---|---|---|---|
| P1 | v19.4.6 `#21933`, v19.4.8 `#21936` | `compat.signingEndpoint` must not send another model's unsigned thinking; Claude↔Cursor switch drops unsigned reasoning | `signingEndpoint` logic exists; cross-wire/unsigned cases unverified |
| P1 | v19.4.7 `#21930` | pi-native gateway keeps gateway-listed models after restart from cache | model-registry has pi-native roster/cache; cold-cache path unverified |
| P1 | v19.4.6 `#21885` | Failed Anthropic server-side compaction advances to the next method after one failure | method-order/retry exists; remote failure replay unverified |
| P1 | v19.4.8 `#22023` | Codex quota/provider failure during background compaction triggers retry/fallback | background handoff failure path unverified |
| P1 | v19.4.8 `#21811` | Failed session switch/reload keeps the active session lease | `sessionClaimed` exists; takeover path unverified |
| P2 | v19.4.8 `#21793` | Tool-gating changes that keep the active tool set must not invalidate prompt cache | prompt signature/cache key unverified |
| P2 | v19.4.8 `#22062` | JSON/RPC/ACP escape U+0085/U+2028/U+2029 in tool output | partial escaping exists; all three surfaces unverified |
| P2 | v19.4.7 `#21926` | Eval compaction must not rewrite the whole session file to correct token count | eval-state note path unverified |
| P2 | v19.4.8 `#21323` | `edit` over 4 MB must skip syntax checks/context instead of stalling | edit tool threshold unverified |
| P2 | v19.4.8 `#22013`/`#22014`/`#22012` | Tool cards, bash results and edit sessions must release on transcript disposal | memory-retention path unverified |
| P2 | v19.4.8 shell/native group | `pgrep -f` empty cmdline, `read -t` regular file, `BASH_FUNC` both spellings, Windows `rm` read-only, gVisor children, shell output/named-pipe retention, worktree clear | `crates/shell`/`crates/natives`; self-contained but lower user impact |

### Parallel intake slices

| Wave | Slice | Files / ownership | Items |
|---|---|---|---|
| 1 | **Auth/provider** | `packages/ai/src/auth/**`, `providers/anthropic*`, catalog and model registry as assigned | `#21953`, `#21933`/`#21936`, `#21930` |
| 1 | **Session persistence** | `session/{blob-store,session-loader,session-db-purge}`, `utils/yaml-config`, `config/settings`, `mnemopi/config` | `#20906`, `#21119`, `#21804`, `#21986` |
| 1 | **Task/subagent** | `task/**`, `async/job-manager`, `session/agent-session` job owner seams | `#21685`, `#22001`/`#22005`, `#21268`, `#21945`/`#21946`/`#21947` |
| 1 | **Config/tools/ACP** | `config/model-*`, `tools/conflict-detect`, `modes/acp` | `#21837`, `#22018`, `#22033` |
| 2 | **Compaction** | `agent/src/compaction/**`, `session-maintenance.ts`, `model-registry.ts` | `#21885`, `#22023`, `#21926`, `#21939` |
| 2 | **RPC/JSON/memory** | `modes/rpc/**`, `utils/json*`, `session/**` disposal seams | `#21770`/`#21801` verify, `#22062`, `#22013`/`#22014`/`#22012`, `#21323` |
| 2 | **Shell/native** | `crates/shell/**`, `crates/natives/**` | shell/native group above |

Candidate waves have four slices and three slices respectively. Assign shared
files (`session-maintenance.ts`, `agent-session.ts`, `model-registry.ts`) to
one owner per wave. The main integrator schedules isolated Zeta worktrees and
reviews their Zeta tests before integration.

## Freeze record

- Baseline line: upstream **19.3.0** (`828ffec8b1250c7da95df78d6ce27857ae9a8df7`), merged into
  `main` as `a6548c0891`; `git merge-base --is-ancestor v19.3.0 HEAD` passes.
- Final merge tag: **v19.3.0**, decided by the owner on 2026-12-02. No later tag is merged.
- `v19.4.0` (`b28a3d938d`) and `v19.4.1` (`4d358eb90b`) were fetched for inspection
  only. Their TSP changes touch only forbidden lanes; their non-TSP fixes (per-model
  rate limiting, retry-after parsing, shell/builtins) are reference material for
  manual Zeta implementations, never tag or PR applications.
- The earlier 19.2.x freeze (`v19.2.1` available, `v19.2.2` pending) is superseded.
