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

## Freeze record

- Baseline line: upstream **19.3.0** (`828ffec8b1250c7da95df78d6ce27857ae9a8df7`), merged into
  `main` as `a6548c0891`; `git merge-base --is-ancestor v19.3.0 HEAD` passes.
- Final merge tag: **v19.3.0**, decided by the owner on 2026-12-02. No later tag is merged.
- `v19.4.0` (`b28a3d938d`) and `v19.4.1` (`4d358eb90b`) were fetched for inspection
  only. Their TSP changes touch only forbidden lanes; their non-TSP fixes (per-model
  rate limiting, retry-after parsing, shell/builtins) are reference material for
  manual Zeta implementations, never tag or PR applications.
- The earlier 19.2.x freeze (`v19.2.1` available, `v19.2.2` pending) is superseded.
