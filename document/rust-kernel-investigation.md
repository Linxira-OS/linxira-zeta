# Rust kernel investigation (Pi Rust reference upstreams)

> **Status:** Investigated / deferred. No source import, no runtime cutover, no
> base selected. This page records the current GitHub facts and the API-fit
> questions; it is not an implementation plan.
>
> Related: [ADR-0081](adr/0081-dual-rust-pi-upstreams.md),
> [ADR-0080](adr/0080-repository-path-governance.md),
> [ADR-0112](adr/0112-peer-main-sessions-no-pm-leader.md).

## 1. Scope

The two reference projects are:

- [`bigfish1913/pi-rust`](https://github.com/bigfish1913/pi-rust) — `rpi-*`
  crates, Rust-native runtime/CLI/TUI and a Rust cdylib plugin ABI.
- [`yannelli/pi-rust`](https://github.com/yannelli/pi-rust) — `pi-*` crates,
  drop-in Pi parity, embedded QuickJS/Node extension host, MCP/RPC/evals.

Neither is a Zeta dependency. `main/` remains reserved; no source is imported.
The current product runtime is still `packages/coding-agent`.

## 2. GitHub API snapshot (2026-12-04)

Facts below came from the GitHub REST API: repository metadata, tags, releases,
commits since 2026-11-21, recursive tree, and workspace manifests. Rust byte
counts are GitHub tree blob sizes, not lines of code.

| Fact | `bigfish1913/pi-rust` | `yannelli/pi-rust` |
|---|---|---|
| Latest tag | `v0.36.1` (2026-12-03) | `v0.12.41` (2026-12-03) |
| Last push | 2026-12-04 | 2026-12-04 |
| License | MIT | MIT |
| Stars / forks | 354 / 63 | 43 / 10 |
| Rust files / bytes | 872 / 16.78 MB | 2,618 / 25.24 MB |
| Commits since 2026-11-21 | 163 | 248 |
| Workspace crates | 11 | 18 |
| Extension model | Rust `cdylib` ABI (`rpi-plugin-sdk`) | QuickJS or Node TS host (`pi-js`) |
| Main strength | Agent loop, durable harness, clean embeddable runtime, Rust plugin ABI | Pi parity, TS extension ecosystem, MCP, RPC, evals, embedded/server surfaces |
| Main risk | Existing Zeta/Pi TS extensions cannot run directly | Larger/younger surface, moving parity target, vendor/QuickJS cost |

### bigfish current shape

- `rpi-agent`: provider-agnostic loop, tools, events, hooks, queues, cancellation.
- `rpi-harness`: session tree, JSONL, crash recovery, compaction, deferred
  responses, resources.
- `rpi-plugin-sdk` + `rpi-extensions`: stable `#[repr(C)]` Rust plugin ABI.
- `rpi-runtime`, `rpi-tools`, `rpi-cli`, `rpi-tui`.
- Web/desktop are external repositories (`rpi-web`, `rpi-work`), not core crates.

### yannelli current shape

- `pi-coding-agent` (large), `pi-durable`, `pi-ai`, `pi-tui`.
- `pi-js`: embedded QuickJS with Node built-in modules, optional Node backend.
- `pi-mcp`, `pi-protocol`, `pi-schema`, `pi-evals`, `pi-server`.
- `pi-chord`, `pi-codemode`, `pi-embedded`, `pi-env`, `pi-env-daemon`.
- Vendored `rquickjs-sys` with a local QuickJS patch; Rust 2024,
  `unsafe_code = "forbid"` in the workspace.

The earlier ADR-0081 component table (2026-11-21 survey) is directionally useful
but now stale. Both projects changed substantially; do not plan against those
older size figures.

## 3. Can either directly replace Zeta's APIs?

No. Both are Pi-line implementations. Zeta-specific contracts are not in either
tree:

- TSP/TSP host and terminal presentation;
- rooms / Team / peer-main messaging;
- Zeta eval/tool bridge and `@linxiraos/*` packages;
- backend attach, IM channel binding, and Zeta session layout;
- Zeta plugins, skills, and permission/policy integration.

A replacement therefore requires an adapter layer even when the core language
matches.

### If preserving existing TypeScript extension/API compatibility is the priority

`yannelli/pi-rust` is the only plausible single base: `pi-js` can host TS
extensions on QuickJS/Node, and `pi-mcp`/`pi-protocol`/`pi-coding-agent` cover
the Pi-compatible surface. This is still a **Pi-compatible replacement**, not a
drop-in replacement of every Zeta API.

### If a clean Rust-native core is the priority

`bigfish1913/pi-rust` is the cleaner base: `rpi-agent` + `rpi-harness` +
`rpi-plugin-sdk` have a small, explicit Rust ABI and no JavaScript runtime. The
cost is a hard API/extension cut: existing TS plugins and tools must be rewritten
or bridged.

### Hybrid runtime

Rejected for now. The two projects have different plugin models, session/durable
semantics, and product goals. Mixing them at runtime would create a third
architecture and a second set of failure modes. Component-level provenance is
only acceptable after one project is selected as the base and a later ADR
defines the boundary.

## 4. Current decision

1. No import of either project now.
2. No base selected; both remain reference upstreams under ADR-0081.
3. No whole-tree merge, no branch merge, no source copy. Any future import
   starts from a named release tag and records provenance per component.
4. `main/` stays reserved and empty of Rust Pi source.
5. `fast-anything` remains a profiling method (replace the slowest functions
   only after measurement), not a reason to rewrite the UI or runtime.
6. Revisit only after the peer-main/TSP/Team contracts stabilize and the two
   upstreams publish another stable tag. Re-measure the tree and API surfaces
   before choosing a base.

## 5. Open questions for the next investigation

- Which Zeta API is non-negotiable: TS extension compatibility, or a Rust-native
  plugin ABI?
- Can `pi-js`/`pi-embedded` host Zeta's existing extension API without a second
  runtime, or is a bridge required?
- Which session/durable format is authoritative for migration: Pi JSONL parity
  or a Zeta-owned format?
- Does `pi-chord`/`pi-server` replace any Zeta backend layer, or is it an
  additional service boundary?
- What is the minimum viable component set (agent loop, durable, provider, JS
  host, MCP) rather than importing the whole workspace?
- What are the exact license/NOTICE/SBOM obligations for a component-level
  import?

Until those are answered, status is **investigated / deferred**, not approved.


## 6. D1 transport/contract candidate list (2026-12-25)

This is a **semantic port** survey for the existing TypeScript runtime, not a
Rust-tree import; the deferred runtime decision above is unchanged. Source:
`yannelli/pi-rust` tag `v0.12.41` (annotated tag object
`f37e6aaf6c4d00fc605d98cceb023269474d35fc`, unsigned; commit
`af99c6c763adb18338549c9560b13829938d856a`), read only via GitHub raw at that
commit. `temp/pi-rust-main` is absent; nothing was cloned or copied.

| # | Contract | Source locator | Zeta owner / decision |
|---|---|---|---|
| 1 | Attachment identity, exact-target fencing, revocation | `crates/pi-protocol/src/protocol.rs` (`SessionTarget`, `AttachmentEnvelope`), `crates/pi-server/src/session_router/attach.rs` | Extend `server/web-gateway/rpc-ws.ts` + `backend/attach-wire.ts`; additive attachment registry and revocation on handoff/takeover/dispose, not exclusive triple-on-every-call. **Next; needs explicit attach-contract ADR update.** |
| 2 | Bounded per-connection send queue | `crates/pi-server/src/transports/unix/connection.rs` (`max_pending_bytes`), `listener.rs` | Extend `server/pages-host/server.ts`, `server/web-gateway/rpc-ws.ts`; shared `utils/ws-backpressure.ts` 64 KiB high-water mark; close the slow socket, keep the session. **Implemented in this batch.** |
| 3 | Request-scoped cancel with terminal `cancelled` outcome | `crates/pi-protocol/src/protocol.rs` (`CancelEnvelope`), `crates/pi-server/src/server/requests.rs` | RPC request registry; not yet needed until a client can issue request-scoped cancel. **Defer.** |
| 4 | Stable logical server id in the target | `pi-protocol/src/protocol.rs` (`ServerId`), `pi-server/src/server/requests.rs` (`wrong_server`) | `runtimeInstanceId`/`runtimeEpoch` already fence the Pages backend; RPC is per-endpoint. **Defer until cross-backend requests exist.** |
| 5 | Release waits admitted calls; per-client ordering | `session_router/attach.rs` (`release_attachment`), `session_router/mod.rs` | Verify Zeta handoff/wrapper disposal first; do not copy pi's head-of-line blocking. **Race test before code.** |
| 6 | Nested tool-call correlation and bounds | `crates/pi-agent/src/nested.rs`, `types.rs` | Zeta subagent frames already carry `parentToolCallId`; only needed with an in-loop nested tool host. **Defer.** |

Explicit rejects: hello-first handshake (Zeta authenticates at upgrade and has
`ready`), CBOR/4-byte framing (Zeta uses capped JSON), awaited event hooks
(synchronous emission is deliberate), 400 ms abort grace (listeners are
synchronous), `finish_turn`/`prepare_*` hooks (extension pipeline owns it),
steering/follow-up queue modes (Zeta's queue is richer), batch tool execution
modes/structured results (not a wire gap), and the TypeBox-compatible Rust
validator (would create a second validator). TSP is not touched; no candidate
maps to `packages/wire/src/tsp.ts`.

S1 of D2 is the bounded send: `utils/ws-backpressure.ts` shared high-water mark,
Pages fan-out and RPC sink close a slow connection, and tests in
`test/utils/ws-backpressure.test.ts` and
`test/server/pages-socket-backpressure.test.ts` prove the session and other
clients survive. Attachment revocation is the next slice and stays deferred
until the attach contract update.
