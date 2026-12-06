# Upstream backport ledger (post-19.3)

Policy: [ADR-0108](adr/0108-omp-19-3-product-fork.md), which supersedes the 19.2.x
freeze in [ADR-0103](adr/0103-freeze-19-2-and-fork-presentation.md), and
[ADR-0105](adr/0105-tsp-open-implementation.md). The runtime tree is fixed at OMP
**v19.3.0**. It is the last full upstream tree and it will not move again.
`omp-upstream/main` and v19.4+ tags are not merge sources.

**Owner ruling 2026-12-06:** upstream PRs are **references only**. Never fetch
`refs/pull/*`, never cherry-pick, rebase, `git am`, or merge an upstream commit.
Read the upstream tag/code/release note, then implement the behavior manually in
Zeta with our own tests. Upstream PR numbers in this file are locators, not
instructions to apply a patch.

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

- Model/catalog data (`models.json`, `rules.json`, provider catalogs).
- Provider/auth/security fixes with their tests.
- Session/format compatibility fixes.
- Self-contained bug fixes that do not touch the Zeta presentation stack.

## Forbidden lanes

- `packages/tui/**`
- `packages/wire/src/tsp.ts`
- `packages/coding-agent/src/ui/**` and presentation controllers under
  `packages/coding-agent/src/modes/**`
- The Zeta Terminal TSP host/renderer (`terminal/frontend/app/view/term/tsp/**`)

Port an idea from those files semantically. Never apply an upstream patch there.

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
   or `feat/omp-<topic>` from `main`. Do not use `backport/*` branches.
3. Write or adapt Zeta tests for the behavior. A missing or skipped test is red.
4. Run the targeted tests plus `bun check`; record the exact commands/results here.
5. Never read, copy, rewrite or delete the user profile (`C:\Users\...`,
   `~/.zeta`, credentials, sessions, local settings). Intake touches repository
   source only.
6. Update this table in the same change. An unrecorded manual implementation does
   not land.

## Ledger

| Date | Upstream reference (tag + PR/issue) | Behavior implemented manually | Lane | Files | Tests | Decisions / differences | Status |
|---|---|---|---|---|---|---|---|
| 2026-12-06 | v19.4.4 + [PR #21693](https://github.com/can1357/oh-my-pi/pull/21693) (`c34db4d5a4`) | A selective commit keeps independently staged rename targets: an existing destination is never adopted/overwritten, and the kept entry is reported in the commit notes | session/VCS fix | `crates/vcs/src/git/patch.rs` (`prepare_commit_index` already refuses an existing destination; test only) | `selective_commit_keeps_an_independently_staged_rename_target` (unique move, rename elsewhere, two sources, two destinations) | Zeta's private-index reconciliation is a different implementation from upstream's `commit_reconciled` adoption logic; it already preserves the staged target, so no source change was needed. Test proves all four shapes keep `:new.txt` at its independently staged content and report `new.txt:` | verified / regression test added |
| 2026-12-06 | v19.4.5 + [PR #21678](https://github.com/can1357/oh-my-pi/pull/21678) (`a67a29ee74`) | Eval model results carry the cell's `log()` lines after printed text under `log():`, bounded by the remaining inline budget, with an omission line when the status log or budget dropped earlier lines | eval data-loss fix | `packages/coding-agent/src/tools/eval.ts`, `packages/coding-agent/src/tools/details/eval.ts` (comment), `docs/tools/eval.md` | `test/tools/eval-display-text.test.ts` (log lines with/without print, cancelled, bounded status log, budget, phase-only) | Adapted to Zeta's multi-cell aggregate result with a separate model-output accumulator; `details.cells[].output` and metadata stay printed-text only. Python and JavaScript share the status-event path | implemented |
| 2026-12-06 | v19.4.5 + [PR #21788](https://github.com/can1357/oh-my-pi/pull/21788) (`f7d7a90fcf`) | ACP/session paths strip Windows `\\?\` and `\\?\UNC\` from the cwd before deriving session directory names, so `session/new` and resume work and prefixed/plain spellings share a bucket | session compatibility fix | `packages/coding-agent/src/session/session-paths.ts` | `test/session-paths.test.ts` (prefixed cwd equals plain; helper prefix/UNC/no-op) | Added the helper exported for tests; legacy absolute-name lookups strip too. No migration needed because the prefixed name could never be created on Windows | implemented |
| 2026-12-06 | v19.4.5 + [PR #21787](https://github.com/can1357/oh-my-pi/pull/21787) (`1ff2b3815f`) | OSC 7577 resume argv places `--restore <file>` directly after the base command, before kept launch flags, so trust rules can match `<base> --restore <pattern>` | session restore fix | `packages/coding-agent/src/utils/program-resume.ts` | `test/program-resume.test.ts` (restore now precedes `--model opus`) | `restartArgv` is unchanged for `/restart` and `/fork`; only `buildResumeArgv` reorders. Test path expectations normalized with `path.resolve` for Windows | implemented |
| 2026-12-06 | v19.4.5 + [PR #21762](https://github.com/can1357/oh-my-pi/pull/21762) (`bc72b0852b`) | A new session whose memory context reset throws now keeps answering: the reset is best-effort, a post-commit failure reconnects the agent in `finally`, and reconnects are guarded by a monotonic disconnect generation plus disposal | session data-loss fix | `packages/coding-agent/src/session/agent-session.ts` | `test/agent-session-new-session-boundary.test.ts` (failed memory reset still delivers events, post-commit failure reconnects, dispose during reset does not reattach) | Upstream's RPC fixture is replaced with direct AgentSession boundary tests; behavior covers the same three failure windows. System-prompt rebuild still surfaces a repeated failure, as upstream documents | implemented |
| 2026-12-06 | v19.4.5 + [PR #21818](https://github.com/can1357/oh-my-pi/pull/21818) (`70f32a953d`) | Non-Git isolation diffs skip unchanged text entries, so mtime-only changes do not emit a bare `diff --git` header and adjacent symlink/empty-file patches apply cleanly | isolation fix | `crates/iso/src/diff.rs` (`plain_change` already returns `Option` and compares type+bytes; tests only) | `crates/iso/src/diff.rs` tests (mtime-only keep.txt omitted; empty-file add/remove applies) | Source behavior was already present in Zeta's `plain_change`; added the upstream oracle cases and deterministic mtimes. Unix-gated test module matches the crate's existing fixtures | verified / regression tests added |
| 2026-12-06 | v19.4.4 + [PR #21728](https://github.com/can1357/oh-my-pi/pull/21728) (`fb9f2ea163`) | A parked subagent spawned under `models.offline` or with per-call model grants no longer pins its disposed session: the dispatch guard is a module-scope function taking only plain data | task memory-leak fix | `packages/coding-agent/src/task/executor.ts` | `test/task/parked-subagent-session-release.test.ts` (`models.offline dispatch guard` case) | Same function extraction as upstream, using Zeta's `assertModelSupportsEffortCeiling`/`Effort` names | implemented |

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
