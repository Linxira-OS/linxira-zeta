# 0120. Hand the Agent terminal to the IDE in the foreground

- **Status:** Proposed
- **Date:** 2026-12-08
- **Deciders:** Zeta owner ([0117](0117-agent-and-ide-entry-points.md) product decision); Zeta development agent (reversible implementation for review)
- **Links:** [REQ-194 and REQ-195](../requirements-ledger.md), [Zeta features](../../docs/zeta-features.md)

## Context

The Agent TUI can suspend and reacquire both its ANSI and TSP renderers. The existing `/editor` command opens the editor-only product, not the full IDE. `zetaide` owns both its project layout and the Markdown viewer.

## Decision

Prototype two commands in the full Agent TUI. `/ide [file[:line[:col]]]` opens the workspace's IDE page; `/markdown <file>` opens the IDE's read-only Markdown viewer. The remainder of the command denotes one path, including spaces. A file target is resolved by the IDE relative to the active Agent workspace. The child process inherits the terminal; the Agent retains its existing session and resumes the renderer when the child exits or fails to start.

The child interfaces are `zetaide --ide --no-restore [-- file[:line[:col]]]` and `zetaide --view-markdown <file>`. `--ide` holds the normal project claim, opens the IDE page, and refuses a competing instance rather than attaching to one without applying the requested focus. `--view-markdown` opens a temporary viewer without restoring or saving the workspace layout. Neither route exports a session journal or starts a replacement Agent. A remote backend's working directory is not assumed to exist on the client.

Owner review of the public command names and foreground interaction is required before promoting this record to Accepted. The local trial does not change the default host or release scope.

## Consequences

The same terminal is unavailable for Agent input while the IDE has it. Turns and session ownership are unchanged. Editor saves and external-change handling remain in the IDE; closing the Markdown viewer does not write its source. Separate Agent and IDE packages must support the relevant arguments for the round trip to work.

## Alternatives

A detached or separate pane launch does not reliably return input to the original composer across hosts. Reusing the `$EDITOR` invocation would open a clean editor rather than focusing the full IDE workspace. A new navigation service is not needed for these local routes.

## Links

- [ADR-0117: Agent and IDE entry points](0117-agent-and-ide-entry-points.md)
- [Runtime commands](../../docs/zeta-features.md#ide-and-markdown-handoff)
