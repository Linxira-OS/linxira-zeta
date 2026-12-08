# 0117. Keep Agent and IDE entry points with shared page access

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** Zeta owner
- **Links:** [Roadmap](../roadmap.md), [requirements ledger](../requirements-ledger.md) REQ-194

## Context

`zetacode` opens the agent surface. Its `/git` page includes a split diff viewer,
file staging and commit controls. Its live Agent Hub reads the active session
and its observed agents. `zetaide` opens the editor workspace and has a Zeta
ACP provider and a file-at-position entry. These cover separate parts of the
workflow today.

## Decision

Provide two direct entries. `zetacode` opens Agent and `zetaide` opens IDE.
Both entries can open pages provided by the other. The initial routes let
Agent open the IDE workspace, and let IDE open zetacode's Git page and live
Agent Hub. The named pages keep their owning product's behavior and use the
workspace and session relevant to the entry. Returning restores the origin
and its working state.

The standalone Agent page defines the full Zeta Code experience. The IDE
shows a Zeta Code sidebar using its ACP client for the conversation and
opens selected Agent-owned pages on demand. Agent can open the IDE-owned
document viewer with the same workspace context.

## Consequences

Page integration must preserve the workspace, active session, file buffer and
focus across a round trip. Git keeps its repo target. The hub observes the
selected live agent session. The IDE keeps its open files and unsaved changes.
The process boundary, navigation transport and presentation remain design
choices. Each route needs an acceptance case for opening, using and returning
from the actual page.

## Alternatives

Making Agent the only entry would remove direct IDE startup. Leaving both
entries disconnected would leave the Git and Agent Hub workflows outside the
IDE. The owner chose two entries with access to each other's pages.

## Links

- [Git command](../../packages/coding-agent/src/commands/git.ts)
- [Agent Hub opening path](../../packages/coding-agent/src/modes/controllers/selector-controller.ts)
- [TermIDE source snapshot and Zeta ACP provider](../../termide/VENDOR.md)
- [IDE Markdown viewer entry](../../termide/crates/app/src/app/event_handler/file_view.rs)
- [TSP product host decision](0116-tsp-zeta-host-not-tern-parity.md)
