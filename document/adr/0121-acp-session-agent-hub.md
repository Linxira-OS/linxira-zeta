# 0121. Open the Agent Hub on its owning ACP session

- **Status:** Proposed
- **Date:** 2026-12-08
- **Deciders:** Zeta owner ([0117](0117-agent-and-ide-entry-points.md) product decision); Zeta development agent (reversible prototype for review)
- **Links:** [REQ-194 and REQ-195](../requirements-ledger.md), [IDE handoff](../../docs/zeta-features.md#ide-and-markdown-handoff)

## Context

The IDE's Zeta ACP panel already owns a connection to the live conversation. Its ACP handle is not necessarily the durable session ID. The full Agent Hub renders live and saved child agents from the Agent process. Looking up a session by directory or opening its journal in a second Agent process can show the wrong conversation or create a second writer.

## Decision

On the existing ACP connection, advertise `_meta.zetaAgentHub: 1` in the initialize response. `_zeta/agentHub` takes the selected panel's ACP `sessionId` and an `action`: `open`, `update`, or `close`. Open takes the viewport dimensions (`columns`, `rows`); update takes the same dimensions, the last rendered `revision`, and an optional keyboard input `key` with canonical ID and optional printable text. Open returns an opaque per-view `viewId`; update and close require it. A reply reports `closed`, or returns a `revision` and the current ANSI-styled `lines` when that revision is new. The IDE displays those frames in a temporary overlay and closes the view when the overlay goes away.

The handle must resolve on that ACP connection. The view pins the durable session it opened on and closes when that session changes or ends. The Agent applies the Hub's existing roster and transcript projection only to the selected root's artifacts and its provable live descendants. Input goes to that view only; it cannot address a transcript by path or start or switch the root conversation. The IDE receives the rendered content, not a backend authentication credential or an unscoped transcript reader. No new listener or journal writer is introduced.

## Consequences

The IDE and agent need matching support to open this page. Frame polling is scoped to the open overlay and sends a new frame only after a change; normal ACP prompt and cancellation handling stays independent. Closing the view does not close the conversation or save the IDE layout. This proposal does not change the default Terminal host.

## Alternatives

A second CLI session would not observe the original live process and could mutate its journal. A loopback API adds listener and credential handling. Reimplementing the Hub as an IDE-owned roster would diverge from the Agent page and its actions.

## Links

- [ADR-0117: Agent and IDE entry points](0117-agent-and-ide-entry-points.md)
- [ACP session owner](../../packages/coding-agent/src/modes/acp/acp-agent.ts)
- [Agent Hub view](../../packages/coding-agent/src/ui/overlays/pickers/agent-hub.tsx)
