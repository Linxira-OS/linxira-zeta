# 0210. present reports carry one of six modes, with present.mode as the fallback

- **Status:** Accepted
- **Date:** 2026-12-26
- **Deciders:** Zeta owner (1.5.43 feature batch), implementation by the engineering agent
- **Links:** [present tool](../tools/present.md), [html-report skill](../../skills/official/html-report/SKILL.md), [ADR-0170](0170-rich-markdown-multimodal-and-present.md)

## Context

`present` writes one self-contained HTML report and returns a card
(`packages/coding-agent/src/tools/present.ts`). Its schema was
`title, summary?, html, filename?`, so every report had the same shape and the
`html-report` skill's section list was advisory only. The skill already
distinguishes audits, status reviews, roadmaps, comparisons, reviews, and
hand-offs ("When to use"), but neither the tool nor the prompt named a shape.

## Decision

1. `present` accepts an optional `mode`: `audit`, `status`, `roadmap`,
   `comparison`, `review`, or `handoff` (`packages/coding-agent/src/tools/present-modes.ts`).
2. `present.mode` (enum, default `audit`, `tools` tab / `Output` group) is the
   fallback when a call omits `mode`. The card always carries a concrete mode.
3. Each mode fixes the report's mandatory sections; the tool prompt and the
   `html-report` skill carry the same table, and a test asserts both name every
   mode. Validation (`validatePresentHtml`) and the CSP are unchanged, and the
   default filename stays title-derived: the mode never changes the artifact
   name.
4. `present.enabled` stays default off; a disabled tool still refuses and is
   absent from the resolved plan.

## Consequences

- A status review and an audit no longer produce the same section skeleton;
  the model is told which sections are mandatory for the shape it picked.
- The card gains `mode`, so a renderer can label the artifact later.
- Two value lists (the tool schema string union and the setting enum) must stay
  equal; the tests pin both.
- `auto` inference from the title was not added; a call that wants a shape
  other than the configured default must pass `mode`.

## Alternatives

- Infer the mode from the title: rejected — a heuristic in the write path is
  harder to test and produces silent misfires; the prompt asks the model to
  pass it instead.
- Make `mode` required: rejected — it breaks existing callers and the
  skill-only path, and the fallback is cheap.
- Include the mode in the default filename: rejected — a setting change would
  silently rename artifacts, and the card already carries the mode.

## Links

- Tests: [present tool](../../packages/coding-agent/test/present-tool.test.ts)
- Docs: [present](../tools/present.md), [zeta features](../zeta-features.md)
- Setting copy: `present.mode` (en + zh)
