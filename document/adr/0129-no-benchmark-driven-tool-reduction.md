# 0129. No benchmark-driven tool reduction; improve tool selection instead

- **Status:** Accepted
- **Date:** 2026-12-10
- **Deciders:** Zeta owner
- **Links:** [Codex tool-surface investigation](../codex-tool-alignment.md), [tool policy](../../packages/coding-agent/src/tools/tool-policy.ts), [tool settings](../../packages/coding-agent/src/tools/settings.ts), [Freehand](https://arxiv.org/abs/2612.02442), [FrontierHarness](https://frontierharness.org/live/)

## Context

FrontierHarness Eval v1.1 measures a **single coding agent** on 62
command-line tasks. Codex CLI ranks first by cost per pass ($0.937, 61.1%);
Oh My Pi is fourth ($0.983, 57.3%); ZCode is $1.06 at 61.9%. The spread
between full harnesses and bash-only mini-SWE-agent ($1.29, 58.6%) is small,
and the ordering is not explained by tool count.

Freehand shows the opposite extreme: one `bash`, a ~200-word prompt, a
model-editable transcript and a meter. It wins on frontier models, but the
result reverses on weaker models in the same paper. Codex itself is not a
one-Bash harness: its model boundary is shell (`exec_command`/`write_stdin`),
freeform `apply_patch`, `update_plan`, `view_image`, `web_search`, plus
feature-gated tools.

There is a temptation to copy the Codex/SWE-shaped surface because models may
be trained against Codex-like harnesses. That is benchmark overfitting unless
the change is justified by Zeta's own tasks and traces. Zeta is also not a
single coding agent: Team/Vibe, rooms, roles, leases and tracking are product
surfaces that a five-tool SWE profile does not measure.

## Decision

1. **Do not add a `codex` tool profile or model-based automatic tool
   reduction.** The existing `tools.profile` values remain
   `super-minimal` (4), `minimal` (5), `standard` (12), and `full` (default).
2. **Do not change the default tool surface from FrontierHarness, Freehand or
   any other SWE benchmark result.** A benchmark can motivate an experiment,
   not a default.
3. **Treat tool exposure as a product/policy choice, separate from model
   quality.** Team/Vibe keeps its governance surface; coding profiles are not
   copied into Team.
4. **Invest in tool-selection quality instead.** For every tool the model can
   see, require:
   - a correct one-line summary and applicability boundary;
   - parameter descriptions that match the schema and failure behavior;
   - at least one concrete use example and one "do not use" example where the
     boundary is non-obvious;
   - a stable result envelope that says what changed and what failed;
   - prompt guidance for _when_ to call it, not only what it does.
5. **Measure selection, not just count.** Review traces for wrong tool,
   missing tool, premature call, late call (after the fact), wrong arguments
   and unnecessary retries. A smaller surface is only better if these
   indicators improve on Zeta's own tasks.
6. **Any future reduction requires its own ADR and a Zeta-specific
   evaluation.** FrontierHarness may be cited as external evidence; it cannot
   be the acceptance test for a Zeta default.

## Consequences

- No new profile code, no model-to-profile mapping, no default change in this
  decision.
- Existing profiles remain available for users who want a small surface.
- The near-term work is documentation/schema/prompt quality and trace-based
  tool-selection tests, not deleting tools.
- If tool descriptions are already sufficient, the correct output is evidence
  of correct selection, not a smaller tool list.
- A Codex-like profile can be revisited only with a Zeta benchmark showing a
  material gain for a named model family.

## Alternatives

- **Add an opt-in `codex` profile** — rejected for now: no Zeta-specific
  evidence; it would encode an SWE-benchmark shape into the product.
- **Auto-select by model family** — rejected: model detection is fragile and
  the training-distribution claim is not proven for Zeta's tasks.
- **One Bash for every agent** — rejected: loses typed contracts, edit
  recovery, UI, approval tiers and Team governance; Freehand's own results
  reverse on weaker models.
- **Use FrontierHarness as the release gate** — rejected: it measures a
  single coding agent, not Zeta's product surfaces, and Zeta has no submission.

## Acceptance

- `tools.profile` still has exactly the four existing values.
- No model-based tool-profile selection exists.
- Tool descriptions and examples are reviewed against the actual schemas;
  every tool names when to use it and when not to.
- Tool-selection traces are captured for representative tasks and classify
  wrong/missing/premature/late calls.
- No default change is claimed from FrontierHarness or Freehand.

## Links

- [Codex tool-surface investigation](../codex-tool-alignment.md)
- [Tool policy](../../packages/coding-agent/src/tools/tool-policy.ts)
- [Tool settings](../../packages/coding-agent/src/tools/settings.ts)
- [Freehand paper](https://arxiv.org/abs/2612.02442)
- [FrontierHarness Eval](https://frontierharness.org/live/)
