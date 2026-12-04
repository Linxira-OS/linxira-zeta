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
