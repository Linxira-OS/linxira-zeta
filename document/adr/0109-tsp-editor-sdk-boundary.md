# 0109. Read the TSP contract from the SDK; keep and publish our own SDK fork

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Zeta owner
- **Supersedes:** the 2026-12-01 "do not fork the SDK" draft of this ADR
- **Links:** [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts), [TSP renderer](../../terminal/frontend/app/view/term/tsp/renderer.tsx), [Tern SDK](https://github.com/stencil-hq/tern-sdk), [Zeta SDK fork](https://github.com/Linxira-OS/TSP-sdk), [wire types](../../packages/wire/src/tsp.ts), [manual implementation ledger](../upstream-manual-implementations.md)

## Context

`@stencil-hq/tern` `0.2.0` is the MIT-licensed TypeScript producer SDK for the
terminal surface protocol (TSP). It provides typed nodes, TSX runtime, diffing and
flow control. It does not contain the terminal renderer or the editor.

Upstream OMP changes TSP in every release and its product centre is a closed
client. The Zeta product line is fixed at OMP v19.3.0 ([ADR-0108](0108-omp-19-3-product-fork.md))
and will not follow those changes. Zeta's goal is a fully open implementation of
the protocol ([ADR-0105](0105-tsp-open-implementation.md)). The owner also keeps an
SDK fork, `Linxira-OS/TSP-sdk` (local clone outside this repository).

Zeta's renderer and host are already independent: `terminal/frontend/app/view/term/tsp/`
is the host, protocol, renderer and tests, and the wire types live in
`packages/wire/src/tsp.ts`. `zetaide` is a Rust terminal IDE, so it cannot consume
the TypeScript SDK directly.

## Decision

1. The SDK is the TSP **contract source**. Field names, types, comments and
   examples are read from it, not from the OMP tree. OMP 19.4+ TSP changes are
   never applied as patches (forbidden lanes in the manual implementation ledger).
2. Zeta keeps its own SDK fork (MIT attribution kept, recorded in
   `THIRD-PARTY-NOTICES.txt`). When the contract lacks something Zeta needs, the
   order is: change the fork, then `packages/wire/src/tsp.ts`, then the host and
   renderer. The fork is pushed to GitHub with its changes.
3. Wire-level identity stays compatible with the SDK: handshake, `hello`, message
   and field names do not change.
4. `packages/wire/src/tsp.ts` remains the host-side protocol authority; the fork
   and the wire types are checked by the existing interop test.
5. Do not add a second TSX/runtime implementation to `terminal/` or duplicate TSP
   node types by hand.
6. The expansion of "T" in TSP is a naming decision. Proposed: **Terminal Surface
   Protocol**; the abbreviation and wire identifiers do not change. Pending owner
   confirmation before any repository-wide text change.

## Consequences

- Zeta no longer depends on upstream's TSP direction; its gaps are tracked in the
  TSP gap table of the manual implementation ledger and implemented from the SDK contract.
- Zeta carries a fork to maintain: it must be rebased on the SDK intentionally,
  never automatically.
- A Rust editor cannot reuse the TSX API; it must emit the same TSP wire frames or
  use a small bridge. This is a deliberate boundary.

## Alternatives

- **Do not fork; pin `@stencil-hq/tern` only:** rejected on 2026-12-02. It leaves
  Zeta unable to fix contract gaps without waiting on a closed-product upstream.
- **Hand-write a second protocol producer in `terminal/`:** rejected; it would
  drift from `packages/wire` and the SDK.
- **Build the editor only in Rust:** possible for `zetaide`, a separate product
  decision.

## Links

- [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts)
- [TSP renderer](../../terminal/frontend/app/view/term/tsp/renderer.tsx)
- [TSP wire types](../../packages/wire/src/tsp.ts)
- [Tern SDK repository](https://github.com/stencil-hq/tern-sdk)
- [Zeta SDK fork (`Linxira-OS/TSP-sdk`)](https://github.com/Linxira-OS/TSP-sdk)
