# 0116. TSP targets Zeta Terminal, not upstream Tern host parity

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** Zeta owner
- **Links:** [0105](0105-tsp-open-implementation.md), [0109](0109-tsp-editor-sdk-boundary.md), [TSP acceptance](../tsp-acceptance.md), [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts), [wire types](../../packages/wire/src/tsp.ts), [Zeta SDK fork](https://github.com/Linxira-OS/TSP-sdk)

## Context

`document/tsp-acceptance.md` carried two gates: Gate A required Zeta Terminal to
host the agent through TSP; Gate B required `zetacode` to render correctly inside
the upstream closed-source Tern terminal and to match its pickers, dialogs,
settings and presentation. Gate B is both expensive and misleading:

- Tern is a closed product. Its host is free to add private TSP extensions and
  product-specific rendering, layout and styling that are not part of the open
  wire contract.
- Zeta's product line has retired Work Studio and targets Zeta Terminal
  ([ADR-0100](0100-terminal-product-line-work-studio-retirement.md)). Tern is
  not a shipped Zeta surface.
- The owner has explicitly ruled that Tern compatibility is not required.

The open TSP wire format and the Zeta SDK fork remain useful: they keep
`zetacode` and Zeta Terminal speaking one documented v1 protocol, and they let
other open hosts consume the same program surface.

## Decision

1. **TSP's product host is Zeta Terminal.** The acceptance target is the Zeta
   Terminal host plus the open TSP v1 wire/SDK contract, not a real Tern build.
2. **Remove Gate B.** No real-Tern rendering, picker, dialog, settings, layout,
   theme or evidence requirement is a release gate. Tern-specific private
   extensions and presentation tuning are not copied or chased.
3. **Keep wire-level compatibility.** `packages/wire/src/tsp.ts` remains the
   host-side authority; the Zeta SDK fork and its interop tests remain the
   contract check. Wire identity (`tsp`, `hello`, v1 verbs/fields) does not
   change for this decision.
4. **Unknown hosts degrade gracefully.** A host that does not implement a kind,
   feature or reply still gets the ANSI fallback; this is protocol hygiene, not
   Tern parity.
5. **Zeta-specific TSP additions are ours.** If Zeta Terminal needs a new kind
   or field, change the Zeta SDK fork first, then `packages/wire/src/tsp.ts`,
   then the host/renderer. Do not wait for Tern and do not call the difference a
   compatibility bug.
6. **`tsp-acceptance.md` has one product gate** (Zeta Terminal host) and a
   separate protocol-conformance check. Gate B is deleted from release gating.

## Consequences

- 1.6.0 no longer waits on a Tern build or its private behavior.
- TSP work can optimize for Zeta Terminal's own layout, input and TSP editor
  surfaces instead of reverse-engineering a closed host.
- We keep the open SDK/wire contract, so `zetacode` is not locked to one host.
- Some upstream Tern-only presentation behavior is deliberately unavailable;
  that is a product boundary, not a defect.
- The acceptance document and release gate must be updated in the same change.

## Alternatives

- **Keep Gate B and chase Tern:** rejected. It asks Zeta to match a closed
  product's private rendering and layout, and makes release depend on a build we
  do not ship.
- **Drop TSP and use ANSI only:** rejected. Zeta Terminal is the product line and
  its native surfaces, editor and IDE flow depend on TSP.
- **Fork Tern's UI:** rejected by ADR-0105 and ADR-0100; it reintroduces a closed
  presentation centre Zeta does not own.

## Links

- [TSP acceptance criteria](../tsp-acceptance.md)
- [TSP open implementation](0105-tsp-open-implementation.md)
- [TSP editor/SDK boundary](0109-tsp-editor-sdk-boundary.md)
- [Zeta Terminal product line](0100-terminal-product-line-work-studio-retirement.md)
