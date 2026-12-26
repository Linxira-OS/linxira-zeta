# 0209. Interactive main sessions start with a progressive first prompt

- **Status:** Accepted
- **Date:** 2026-12-26
- **Deciders:** Zeta owner (1.5.43 feature batch), implementation by the engineering agent
- **Links:** [system prompt customization](../system-prompt-customization.md), [prompt tools](../../packages/coding-agent/src/prompts/system/system-prompt.md), [ADR-0197](0197-1-5-line-carries-1-6-scope.md)

## Context

Every request rendered the full prompt: skills, AGENTS/context files, rules,
workspace tree, memory/auto-learn/taste/MCP append blocks, and the complete
tool roster. `DEFAULT_SYSTEM_PROMPT_TOOL_NAMES` (`read`, `bash`, `edit`,
`write`) existed only as a fallback when no tool map was supplied
(`packages/coding-agent/src/system-prompt.ts`).

Two contracts constrain a smaller first request:

- Prefix-bound models (`thinking.prefixBinding`) bind signed thinking to the
  first request's prefix; `SessionTools.#implicitRebuildBinding` freezes the
  prompt after the first primary call and only emits roster-delta notices.
  Rewriting that prefix mid-session is not safe.
- The per-turn hook `SessionTools.buildSystemPromptForAgentStart` runs once per
  user turn, so a phase flip there lands on the next request, not mid-turn.

## Decision

1. Add `prompt.progressive` (boolean, default `true`, `model` tab / `Prompt`
   group) with a zh label. It applies only when `hasUI === true`,
   `agentKind === "main"`, the tool set is unrestricted, the transcript is
   new, and the model is not prefix-bound.
2. The first request renders the **core** phase: block 0 of the bundled
   template and the four core tools (kept top-level even when
   `tools.commands` would mount them under `bash`). The core phase omits
   skills, context files/AGENTS, rulebook and always-apply rules, the
   workspace tree, nested-repository context, memory/auto-learn/taste/MCP
   append blocks, eval-prelude guidance, and the mounted-command catalog.
3. The first completed assistant reply escalates one-way to the **full**
   phase: a `beforeModelCall` hook rebuilds before the next request when the
   turn continues, and turn preparation does it when the reply ended the
   turn. A failed rebuild keeps the core phase so a retry cannot pair a full
   prompt with a core roster.
4. `SystemPromptRebuilder` gains an optional `phase` argument;
   `SessionToolsOptions.progressivePrompt` carries the core and full rosters.
   Resumed/forked transcripts and prefix-bound models render `full` from the
   first request, exactly as before.

## Consequences

- A typical one-shot interactive first turn sends far fewer bytes and four
  tool schemas; a model that only needs to read or edit pays less.
- A one-turn task never sees skills or AGENTS files, by design. Agents that
  need them must take a second turn (or the setting is turned off).
- Prefix-bound models keep byte-stable first prompts; no freeze exception was
  added.
- The escalation rebuild runs inside the model-call path, so its discovery
  cost lands on the second request of the first turn.

## Alternatives

- Escalate before the first reply, on every request after the first
  dispatch: rejected — a first turn that ends with a plain text answer would
  pay the full prompt without ever using it, and a prefix-bound model would
  get an unsafe mid-prefix rewrite. Escalation waits for an actual assistant
  reply.
- Shrink only the tool roster and keep the full prompt: rejected — most of the
  saved bytes are skills/AGENTS/rules.
- Make the setting default off: rejected — the owner asked for progressive as
  the 1.5.43 behaviour; escape hatch is the setting.

## Links

- Tests: [progressive prompt](../../packages/coding-agent/test/progressive-prompt.test.ts),
  [prefix-binding roster](../../packages/coding-agent/test/prefix-binding-tool-roster.test.ts),
  [tool rebuild skip](../../packages/coding-agent/test/agent-session-tool-rebuild-skip.test.ts)
- Docs: [system prompt customization](../system-prompt-customization.md),
  [settings](../settings.md)
