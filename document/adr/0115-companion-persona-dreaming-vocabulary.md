# 0115. 伴生模式（Companion） is the persona profile label; 梦境, 凝练, and 演化 stay distinct

- **Status:** Accepted
- **Date:** 2026-12-05
- **Deciders:** Zeta owner
- **Links:** [Agent modes](../../docs/agent-modes.md), [Default workspace](../../docs/default-workspace.md), [IM runtime UI](../../docs/im-runtime-ui.md), [Zeta features](../../docs/zeta-features.md), [ADR-0114](0114-persona-memory-scopes.md), [IM presets](../../packages/coding-agent/src/channels/im-config.ts), [Chinese catalogue](../../packages/coding-agent/src/i18n/zh.ts)

## Context

The vocabulary conflated three different things: the personal workspace surface,
the persona profile/preset carried by that surface, and the runtime's top-level
session modes. The conflation produced two bad readings: “Personal Harness is a
mode” and “Companion is a fourth mode.”

**Current (verified).** `SessionMode` is exactly `normal`, `vibe`, or `team`
(`packages/coding-agent/src/modes/view-model/overlays/session-selector.ts`).
`ImAgentPreset` is a separate type, `companion`, `read-only-chat`, or `roleplay`
(`packages/coding-agent/src/channels/im-config.ts`). The `companion` value is a
tool preset on an IM Agent Profile, not a `SessionMode`; migrated legacy profiles
are written with `preset: "companion"` in `web-config.ts`. There is no session
mode selector or engine named Companion.

**Current (verified).** Persona support exists independently of any mode switch.
The default workspace ships `PERSONA.md` and appends it as a system-prompt block
for sessions whose cwd is that workspace. An IM Agent Profile has a required
`persona` object with `inline` text, `file`, or `workspace` mode. Persona text is
prompt context; it grants no tools, permissions, or routing.

**Current (verified).** Memory backends can consolidate automatically. The local
backend's startup pipeline extracts and consolidates past sessions into
`MEMORY.md`, `memory_summary.md`, and generated skills; other backends keep their
own stores and consolidation behavior ([Memory](../../docs/memory.md)). This is
backend behavior, not dreaming. The generated `skills/` output is that backend's
consolidation artifact today, not the planned 凝练 layer, and it does not make
dreaming a skill packager. Taste is a separate coding-preference layer learned
from user prompts.

**Current (verified, absence).** No dedicated dreaming, distillation, or evolution
module, setting, scheduler, or prompt exists in this tree. The local memory
backend's consolidation does write generated skill playbooks; that is current
memory behavior and a precursor to 凝练, not a dedicated 凝练 pass.
[ADR-0114](0114-persona-memory-scopes.md) recorded the same dreaming absence and
kept dreaming Proposed. This ADR fixes vocabulary only; it does not add runtime
behavior.

**Prior art, not commitments.**

- OpenClaw's `memory-core` dreaming is enabled by default, runs light → REM →
  deep phases on a nightly cron, promotes durable candidates into `MEMORY.md`,
  and writes a human-readable `DREAMS.md` diary. Its deep phase uses a tool-free
  completion and does not reply in chat. OpenClaw keeps Skill Workshop as a
  separate self-learning system ([Dreaming](https://docs.openclaw.ai/concepts/dreaming),
  [Skill Workshop](https://docs.openclaw.ai/tools/skill-workshop)).
- MiMo-Code exposes `/dream` (recent session traces → project memory) and
  `/distill` (repeated manual workflows → skills, subagents, or commands) as
  separate operations. Automatic runs are off by default, with 7-day and 30-day
  intervals, a memory-write gate, a project-age gate, and a 10-second spawn gap;
  automatic runs create sessions titled `Auto Dream` / `Auto Distill`
  ([README](https://github.com/XiaomiMiMo/MiMo-Code), [Dream & Distill analysis](https://daiw.org/manual/mimo-code/dream-distill)).

These references explain the design space. They do not set Zeta defaults,
schedules, storage shapes, or output surfaces.

## Decision

1. **One human-facing label, no mode inflation.** **伴生模式（Companion）** is the
   human-facing label for the persona profile/preset; **人设模式** is its
   plain-language alias. It is not a `SessionMode`, not a fourth engine, and not a
   peer mode next to Coding, Vibe, or Team. `SessionMode` remains exactly
   `normal`, `vibe`, or `team`. In technical tables the thing itself is a
   **伴生 Agent / `companion` preset** under the Personal Harness.
2. **Personal Harness is the personal workspace/surface.** It is the kept default
   workspace plus personal main agents, relay and bot sessions, and IM hosting.
   It is not a mode name, not a `SessionMode`, and not a synonym for the persona
   label. A 伴生 Agent normally runs on this surface; a session explicitly bound
   to a repository follows that repository's cwd without becoming a new mode.
3. **Every 伴生 Agent has a persona.** The product contract is that a Companion /
   伴生 Agent always has a persona. The sources that exist today are
   `PERSONA.md` for the default workspace and the IM Agent Profile `persona`
   (`inline`, `file`, `workspace`). Persona is prompt context, never permission
   or transcript history. Enforcing a non-empty persona at session start and
   exposing a first-class selector remain **PARTIAL** and are not claimed as
   shipped.
4. **The `companion` id is stable.** `companion` is currently an `ImAgentPreset`
   id (`ImAgentTools.preset`). This ADR does not rename it, does not add a
   `SessionMode` value, and does not change existing config keys. A future
   user-facing selector may use the human-facing label while keeping the stored
   id.
5. **Dreaming is optional memory maintenance for the persona profile.** Dreaming
   (梦境) is default off and is not implemented. When implemented it must run
   without a new visible conversation and without a new `AgentSession` or
   transcript: host-side work or a tool-free completion. It must not create a
   compaction-summary database or index; the raw session JSONL stays
   authoritative, and compaction/handoff summaries remain context maintenance,
   not memory. It emits no channel or IM output.
6. **Memory may run without Dreaming.** A memory backend may consolidate
   automatically on its own schedule; Dreaming is an additional, optional pass.
   Dreaming must respect the selected memory backend and its write gates, and a
   write needs an owner-approved review and retention policy. A persona fact may
   never grant tools, permissions, routing, or approval.
7. **梦境, 凝练, and 演化 are distinct.**
   - **梦境 (dreaming)** — persona-memory consolidation: decide what durable
     persona facts to keep, merge, supersede, or drop.
   - **凝练 (distillation)** — repeated procedures → skills, subagents, or
     commands. It needs its own evidence, output, and review; dreaming must not
     package skills as a side effect. The local memory backend's current
     generated `skills/` output is pre-existing consolidation behavior and does
     not define a dedicated 凝练 pass; that pass is not implemented, so 凝练 is
     **PARTIAL** because only the existing generated output exists.
   - **演化 (evolution)** — the umbrella term for memory maintenance and
     procedural learning. It is not a runtime mode, not an automatic capability
     mutation, and grants no tools by itself.
   - **Taste** remains a coding-preference layer; it is not persona memory and is
     outside dreaming.
8. **No prior-art default is adopted.** OpenClaw's default-on nightly schedule,
   `DREAMS.md` shape, and phase model are not adopted. MiMo-Code's Auto
   Dream/Auto Distill sessions, 7/30-day defaults, and automatic skill packaging
   are not adopted. Zeta keeps dreaming default off, sessionless, and separate
   from distillation until an owner-approved implementation says otherwise.

## Consequences

**Easier.** Docs, settings, and future UI can name the persona surface without
inventing a fourth mode. `SessionMode`, `ImAgentPreset`, and existing config keys
stay compatible. Dreaming can be discussed without being confused with
compaction, a second transcript, or automatic skill creation. The 凝练 and 演化
boundaries stop one background pass from silently acquiring new permissions or
outputs.

**Harder.** The product now needs two precise phrasings: “Personal Harness” for
the workspace surface and “伴生 Agent / `companion` preset” for the persona
profile. A future selector must use the human-facing label without pretending to
be a `SessionMode`. Dreaming still needs an implementation, a review/retention
surface, backend write gates, and a scheduler decision; none is created here.
Persona enforcement remains partial until session start can reject an empty
persona.

**Cost of doing nothing.** The tree keeps calling the Personal Harness a mode and
leaves the persona surface unnamed. That invites a fourth mode, a second
transcript for dreaming, or a compaction-summary store presented as memory—each
of which conflicts with the raw-JSONL contract and the single-scope memory
backend.

## Alternatives

- **Keep Personal Harness as the mode name.** Rejected: a workspace surface and a
  persona profile are different ownership units, and the name cannot describe
  both.
- **Add Companion as a fourth `SessionMode`.** Rejected: no engine, selector,
  transcript type, or config key exists for it; the only shipped `companion`
  value is an IM tool preset.
- **Use Companion as a synonym for Personal Harness.** Rejected: every Companion
  must have a persona, while the Personal Harness also hosts plain personal
  chats.
- **Fold dreaming into compaction or handoff summaries.** Rejected: compaction is
  context maintenance inside a conversation, not durable persona memory; a new
  summary store would become a second index beside the authoritative JSONL.
- **Copy OpenClaw's default-on nightly dreaming.** Rejected: Zeta's owner set
  dreaming default off, and an unreviewed background writer must not reach a
  channel or silently change persona memory.
- **Copy MiMo-Code's Auto Dream/Auto Distill sessions.** Rejected: Zeta forbids a
  new visible conversation or `AgentSession` for dream work, and keeps
  distillation separate rather than an automatic side effect.
- **Merge 梦境 and 凝练 into one “evolution” task.** Rejected: memory facts and
  procedural skills have different evidence, outputs, and review needs. The
  umbrella term does not erase the two jobs.
- **Do nothing.** Rejected: the stale “Personal Harness is the mode” reading
  remains and the new terms would drift.

## Links

- [Agent modes, workspaces, and IM routing](../../docs/agent-modes.md)
- [Default workspace](../../docs/default-workspace.md)
- [IM runtime UI](../../docs/im-runtime-ui.md)
- [Zeta features](../../docs/zeta-features.md)
- [Memory](../../docs/memory.md)
- [ADR-0114: Persona and conversation memory scopes for IM agents](0114-persona-memory-scopes.md)
- [IM agent presets](../../packages/coding-agent/src/channels/im-config.ts)
- [Session mode selector](../../packages/coding-agent/src/modes/view-model/overlays/session-selector.ts)
- [OpenClaw Dreaming](https://docs.openclaw.ai/concepts/dreaming)
- [OpenClaw Skill Workshop](https://docs.openclaw.ai/tools/skill-workshop)
- [MiMo-Code README](https://github.com/XiaomiMiMo/MiMo-Code)
- [MiMo-Code Dream & Distill analysis](https://daiw.org/manual/mimo-code/dream-distill)
