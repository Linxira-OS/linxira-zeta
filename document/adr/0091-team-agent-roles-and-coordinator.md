# 0091. Team mode should use named roles and a confirming coordinator

- **Status:** Accepted
- **Date:** 2026-11-22
- **Deciders:** Zeta owner (direction and 1.5.14 scope), implementation review
- **Links:** [Team Agent design](../team-agent-mode-design.md), [PiBot](https://github.com/w01fb0ss/PiBot), [Vibe/Team mode](../../docs/vibe-mode.md), [Team surface today](../../docs/team-hub.md), [ADR-0037](0037-team-runtime-governance.md), [ADR-0038](0038-two-lane-agent-hierarchy.md), [ADR-0082](0082-vibe-team-configuration-scopes.md), [ADR-0112](0112-peer-main-sessions-no-pm-leader.md)

## Context

The owner points to PiBot as the desired team-agent shape. PiBot's model is
observable from its repository:

- Named Bots have a role, model, skills, permissions, memory, and a working
  folder. Roles are data packs (`.pibot` role/group definitions), not a hard-coded
  UI list.
- A group has a coordinator. The coordinator writes a plan whose steps name an
  owner, task, dependencies, inputs, deliverables, acceptance, and fix rounds.
  The user confirms the plan before it runs; the group can pause/resume and
  collects per-step results.
- Every tool call goes through one policy engine; bot-level permission overrides
  and an audit log apply even when several bots share a conversation.
- The brain is local and headless; Electron, mobile, CLI/runner, and ACP are
  clients of the same agent brain.
- Plans, handoffs, verification, and retained plan templates are durable data,
  not transient prompt text.

Zeta already has Vibe workers, Team Hub, model roles, task/room records and
approvals (ADR-0037/0038/0082). Its active `/team` is a peer worker tree: a main
session is the root, lifecycle anchor and integration point for direct workers,
and roles are task contracts and capability scopes, not ranks (ADR-0112). The
legacy pull-based Team database that "had no team-wide agent" was deleted in
`b458aa2dd82`, so it no longer constrains this direction. Zeta still does not
have first-class named Bots, a coordinator plan-confirmation flow, per-bot
permission/memory packs, or a headless brain client boundary equivalent to
PiBot's L1–L5 split.

## Decision

If Team mode is extended, it follows these boundaries:

- A Team member is a durable named role with its own model, skills, memory and
  permission profile. Role/group definitions are data and can be imported as a
  pack; they do not become a second runtime.
- A group coordinator may plan and delegate only through the existing Host
  session/worker authority. The plan is shown to the user for explicit
  confirmation before execution, with step owners, dependencies, inputs,
  deliverables and acceptance. A coordinator is not a hidden second agent, not a
  rank, and exists only for one group and round (ADR-0112).
- Pause/resume and per-step results are program state, not model inference.
  Retained plans are durable artifacts.
- Bot-level permissions are overrides on the existing policy engine and audit
  path. A read-only reviewer cannot gain write/send authority from its role
  pack.
- Desktop, TUI, mobile/runner, and ACP remain clients of one Host/session identity
  (ADR-0088). Do not import PiBot's Electron/React stack or its pi dependency;
  borrow the role/plan/policy model.
- The current Vibe worker tree and Team Hub remain the execution substrate until
  a later accepted implementation ADR. This ADR does not enable a hidden
  team-wide auto-dispatcher. The legacy Team queue it was careful not to change
  no longer exists (`b458aa2dd82`), so there are no queue semantics left to
  preserve.

## Consequences

This is a product-direction proposal, not an implemented Team mode. The owner
must accept the scope before code is written. Implementing it requires: a role
pack format, coordinator plan schema and confirmation UI, per-role permission
projection, durable plan/step records, cross-client session identity, and a
headless brain boundary. Existing `/team` and Vibe tests must continue to pass
until the new mode is explicitly cut over.

The legacy Team documentation's statement that there is no team-wide agent applied
only to the legacy Team database, which was deleted in `b458aa2dd82`. There is no
standalone pull-queue Team mode left to contradict: ADR-0112 governs, main
sessions are peers, and a group/round may have one user-confirmed functional
coordinator that holds no rank.

## Alternatives

- **Copy PiBot's app stack.** Rejected: it would introduce a second Electron
  brain/runtime and violate Zeta's one-Host/client boundary.
- **Keep the pull-based Team queue only.** Rejected as the desired experience:
  it cannot provide a coordinator plan the owner confirms and watches.
- **Let a coordinator auto-dispatch without plan confirmation.** Rejected:
  PiBot's own flow requires confirmation, and Zeta's approval boundary requires
  the user to see the plan before work starts.

## Links

- [Team Agent design](../team-agent-mode-design.md)
- [PiBot](https://github.com/w01fb0ss/PiBot)
- [PiBot AGENTS.md](https://github.com/w01fb0ss/PiBot/blob/main/AGENTS.md)
- [PiBot built-in team](https://github.com/w01fb0ss/PiBot/tree/main/packages/teams/builtin)
- [ADR-0088](0088-one-host-many-clients.md)
- [Vibe and Team mode](../../docs/vibe-mode.md)
- [Team surface today](../../docs/team-hub.md)
