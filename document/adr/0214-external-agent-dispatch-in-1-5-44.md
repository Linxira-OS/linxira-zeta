# 0214. External-agent dispatch in 1.5.44: one catalog, explicit consent, and the task closed loop

- **Status:** Accepted
- **Date:** 2026-12-26
- **Deciders:** Zeta owner (explicit 2026-12-26 direction: move external third-party agent dispatch forward from 2.0 to 1.5.44; make it ORCA-like, where one agent dispatches other agents; Team mode should dispatch to them; best through the existing `task` closed loop; third-party agents appear in settings with a default configuration; the user may explicitly let the AI start them with user-side consent, so the settings page need not be exhaustive; at the end, audit which settings the AI cannot self-detect).
- **Links:** [ADR-0126](0126-acp-is-a-host-client.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0175](0175-hexagonal-team-topology.md), [external agents](../acp-external-agents.md), [CC Switch research](../agents/surface/external-agent-dispatch.md), [roadmap](../roadmap.md)

## Context

The 1.5.43 line restored the TUI and shipped the first closed-loop cross-session ask (ADR-0213). Internal `task`, Vibe and Team subagents are already a complete dispatch loop: model/effort selection, cwd/isolation, approvals, completion contracts and `agent://` artifacts.

The owner now wants the same shape for third-party agents (Codex, Claude Code, OpenCode, OMP, Pi, DeepSeek Harness, Antigravity, …): the main agent discovers/selects an environment and model, dispatches a subagent through the existing task contract, gets a result back, and Team mode can use those workers. The settings should carry a default third-party configuration; the AI may start an agent only after explicit user consent. The settings page is already too large to be the only configuration surface, so anything the AI can detect or propose should be reachable from the agent side, with a final audit of settings the AI cannot self-detect.

## Decision

1. **Policy move.** Owner-approved external-agent dispatch moves from 2.0 to **1.5.44**. This is limited to: detect installed agents (no vendoring), a Zeta-side catalog, a launcher with an isolated environment, dispatch through the existing task/Team contracts, and explicit per-agent consent. It does not authorize installing a third-party agent implicitly, copying secrets into each CLI, or declaring fs/terminal client capabilities without the ADR-0126 boundary.
2. **One dispatch contract.** External agents become `task`-compatible workers with the same result/artifact/completion semantics as internal subagents. No second scheduler, no hidden manager. `task` is the primary closed loop; Team mode uses the same worker contract.
3. **Settings + consent.** A settings group carries the default third-party configuration (enabled agents, env, model mapping, cwd policy). The user can explicitly allow "AI may start this agent"; that grant is stored, auditable and revocable. A third-party agent is never started by detection, by opening a panel, or by loading a session. Consent is per agent; Deny/Allow once/Always allow is the model.
4. **Credential broker.** Keys/credentials stay in the existing auth storage/broker; dispatches reference them. A launch injects only the env the agent needs, in a per-launch private environment; no copy of a secret is written into each CLI's config. The local auth-gateway/proxy is the preferred central path where an agent supports it.
5. **Model/environment selection.** The main agent may choose the environment/model per dispatch only when the configured provider/models support that agent and the user requested it; otherwise the main model is the default. The selection is passed through the Zeta SDK/dispatch contract, not reinvented per agent.
6. **Settings self-detect audit.** At the end of 1.5.44, audit which settings the AI cannot discover or propose safely; those remain user-only. Everything the AI can detect, propose, or safely apply (tool behavior, theme/beautification, agent defaults) should be reachable from the agent side with explicit consent, so users are not forced to hunt through the settings page.

## Consequences

- The external-agent surface is a product feature in 1.5.44, not a deferred 2.0 item; the roadmap and pending-investigations entries move with this ADR.
- Terminal consumes the same catalog/consent contract later; it is not the first implementation surface.
- The task closed loop and the internal subagent behavior do not change; external agents are additive workers.
- The settings page may shrink where the agent side can configure safely; the audit is a required deliverable, not a follow-up.

## Non-goals

- No vendoring or automatic `npx` install.
- No silent capability grant; no fs/terminal client capabilities beyond ADR-0126.
- No walking back the standalone-first model; external dispatch does not require `serve`.

## Alternatives

- **Keep the 2.0 deferral.** Rejected: the owner moved external-agent dispatch forward to 1.5.44 so the task/Team closed loop is exercised with third-party agents in this line.
- **A separate external-agent scheduler or manifest runner.** Rejected: external agents are workers on the existing `task` contract, not a second scheduler or hidden manager.
- **A settings-only configuration surface.** Rejected: the settings page is already too large; detection and safe configuration stay reachable from the agent side with explicit consent.
- **Vendoring or auto-installing third-party CLIs.** Rejected: the catalog only detects installed agents and dispatches them; nothing is downloaded implicitly.

## Links

- [ADR-0126](0126-acp-is-a-host-client.md)
- [ADR-0139](0139-standalone-first-serve-optional.md)
- [ADR-0175](0175-hexagonal-team-topology.md)
- [external agents](../acp-external-agents.md)
- [CC Switch research](../agents/surface/external-agent-dispatch.md)
- [roadmap](../roadmap.md)
