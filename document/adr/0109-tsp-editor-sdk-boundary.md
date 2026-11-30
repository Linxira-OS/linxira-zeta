# 0109. Do not fork the Tern SDK for the Zeta editor

- **Status:** Proposed
- **Date:** 2026-12-01
- **Deciders:** Zeta owner
- **Links:** [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts), [TSP renderer](../../terminal/frontend/app/view/term/tsp/renderer.tsx), [Tern SDK](https://github.com/stencil-hq/tern-sdk), [wire types](../../packages/wire/src/tsp.ts)

## Context

`@stencil-hq/tern` `0.2.0` is the MIT-licensed TypeScript producer SDK for the
Tern Surface Protocol. It provides typed nodes, TSX runtime, diffing and flow
control. It does not contain the terminal renderer or the editor.

Zeta's renderer and host are already independent: `terminal/frontend/app/view/term/tsp/`
is roughly 8k lines of host, protocol, renderer and tests, and the wire types
live in `packages/wire/src/tsp.ts`. `zetaide` is a Rust terminal IDE (vendored
TermIDE), so it cannot consume the TypeScript SDK directly. A TSP editor built
inside Zeta would be a producer of TSP frames, not a renderer fork.

## Decision

1. Do **not** fork `stencil-hq/tern-sdk` now. Keep `@stencil-hq/tern` pinned as
   the conformance and interoperability oracle.
2. Build any Zeta TSP editor as a separate producer package that imports the
   SDK's typed JSX and protocol helpers. `packages/wire/src/tsp.ts` remains the
   host-side protocol authority; the two are checked by the existing interop
   test.
3. If the SDK blocks a required editor capability, wrap the missing piece
   locally first. Fork only when upstream is unmaintained or a change cannot be
   expressed through the public SDK; a fork keeps MIT attribution and is
   recorded in `THIRD-PARTY-NOTICES.txt`.
4. Do not add a second TSX/runtime implementation to `terminal/` or duplicate
   TSP node types by hand.

## Consequences

- The editor and the host evolve independently without a vendored SDK tree.
- An SDK update can be tested against the conformance suite before adoption.
- A Rust editor cannot reuse the TSX API; it must emit the same TSP wire frames
  or use a small bridge. This is a deliberate boundary, not a missing feature.
- If upstream stops maintaining the SDK, the fork decision is reopened with the
  missing API and the local wrapper listed as evidence.

## Alternatives

- **Fork the SDK now and make it Zeta's editor SDK:** rejected because the SDK
  has no renderer or editor and a fork immediately duplicates the producer
  surface without removing a dependency.
- **Hand-write a second protocol producer in `terminal/`:** rejected; it would
  drift from `packages/wire` and the conformance oracle.
- **Build the editor only in Rust:** possible for `zetaide`, but it does not
  reuse the TSX SDK and is a separate product decision.

## Links

- [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts)
- [TSP renderer](../../terminal/frontend/app/view/term/tsp/renderer.tsx)
- [TSP wire types](../../packages/wire/src/tsp.ts)
- [Tern SDK repository](https://github.com/stencil-hq/tern-sdk)
