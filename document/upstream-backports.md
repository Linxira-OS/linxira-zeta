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
| — | — | — | — | — | — | — | — |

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
