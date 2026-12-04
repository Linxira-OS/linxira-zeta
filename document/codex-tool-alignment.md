# Codex tool-surface alignment (investigated, not enabled)

> **Status:** Investigated. No behavior change. Do not switch defaults from this
> document alone. The main beneficiaries are GPT-5/Codex-family models and some
> Chinese open models with similar tool-call training; a universal switch is not
> justified.
>
> Related: [OMP Codex parity notes](https://github.com/openai/codex), ADR-0111
> (TSP presentation), `packages/metaharness/`.

## 1. What Codex actually does

Codex's implementation is not simple; its **model boundary** is:

- around 5–6 directly exposed tools by default: shell (`exec_command`,
  `write_stdin`), `apply_patch`, `update_plan`, `view_image`, `web_search`,
  plus feature-gated MCP/approval/collaboration tools;
- per-model instruction files (`gpt_5_codex_prompt.md`, `gpt_5_2_prompt.md`,
  `gpt-5.1-codex-max_prompt.md`, …) selected from model metadata;
- `apply_patch` as a **freeform custom tool** with a Lark grammar, not a JSON
  function argument;
- planning sections removed from the prompt when `update_plan` is not exposed;
- stable shell output envelope: `Exit code`, `Wall time`, `Output`;
- environment context (`cwd`, approval/sandbox, roots) injected separately.

The internal registry/exposure/code-mode/tool-search machinery is large; the
model does not see it.

## 2. Zeta/OMP current surface

- 19 built-ins are enabled by default after the recent repair; the top-level
  surface is roughly 12–13 tools because some tools mount as shell commands.
- The system prompt is one long, model-independent strategy:
  Engineering, Runtime, Tool Policy, Workflow, Delivery, Critical.
- `systemPromptTemplates` exists but is config-only, not a default model
  mapping.
- Default edit representation is `hashline`, not `apply_patch`.
  - `[PATH#TAG]`, seen-line enforcement, re-read guidance.
  - Non-custom providers need the patch body as a JSON string.
- `apply_patch` already exists as an edit mode and the catalog already declares
  freeform apply_patch for first-party GPT-5/6 Responses models.
- `task` and `eval` are default tools and have large descriptions/schemas.
- `time`, `calendar`, and `board` had been left unregistered (orphaned). They
  are now registered; `time` is on, `calendar`/`board` are on but still
  discoverable/mountable rather than top-level.

## 3. Likely model-impact points

| Point | Why it can hurt | Confidence |
|---|---|---|
| Default `hashline` for GPT-5/Codex | Those models were trained on `apply_patch`-style diffs, not a tag DSL | High for GPT/Codex, low for others |
| Generic long prompt | Weak/strong models get the same attention load; Codex selects a model prompt | Medium |
| Repeated tool guidance | System prompt and tool descriptions repeat batch/edit/read rules | Medium |
| `task`/`eval` always visible | Adds large schemas and orchestration choices to single-agent tasks | Medium |
| Shell/result shape | Zeta adds UI notices and richer fields; Codex gives a fixed envelope | Low–medium |
| JSON-escaped patch body | Multi-line code is a common failure surface on non-custom providers | High when it applies |

### Important counter-evidence

- `docs/ERRATA-GPT5-HARMONY.md` records Harmony tool-argument leakage concentrated
  in `edit`/`eval`; the official `*** Begin Patch` envelope is a strong
  collapse target and apply-patch recovery is weaker than hashline recovery.
- There is **no Zeta vs Codex head-to-head** in the repository.
- Zeta's Terminal-Bench arm already uses a lean tool allowlist and
  `edit.mode: replace`, so existing TB numbers cannot validate the default
  `hashline`/full-prompt configuration.
- Some models benefit from Zeta's verification/cleanup discipline; deleting it
  wholesale may regress quality.

## 4. Parked changes (not enabled)

1. Model-specific edit representation: GPT-5/5.x/6/Codex → `apply_patch`,
   other models keep `hashline`/`replace`; A/B for leakage and abort rate.
2. Model-specific compact prompt profile, preserving verification/cleanup rules.
3. Remove duplicated generic rules from tool descriptions.
4. Lean single-agent profile omitting `task`/`eval` unless requested.
5. For OpenAI/Codex profiles, trim shell schema/result metadata at the model
   boundary.
6. Shorter freeform parse-error envelopes (no raw payload dump).
7. If `todo`/planning is absent from a profile, remove the corresponding prompt
   sections.

Do **not** switch all models to `apply_patch`, do **not** shorten the prompt for
every model, and do **not** remove `task`/`eval` globally without a profile.

## 5. Required experiment

Use the existing edit adapter (`--edit-variant`), not a whole-tree rewrite:

- same model, fixtures, prompt;
- arm A `hashline`; arm B `apply_patch`;
- metrics: task success, edit success, patch failures, calls/task, tokens/task,
  Harmony leakage/abort;
- decision: only adopt if success improves materially without leakage/token
  regression.

Then use the scope adapter for the compact-prompt A/B. A universal default
requires evidence across model families, not just GPT.

## 6. Related orphan-tool finding

`TimeTool`, `CalendarTool`, and `BoardTool` were defined but missing from
`BUILTIN_TOOL_NAMES`/`BUILTIN_TOOLS`. They are now registered so settings and
`/tool` cannot advertise a tool the constructor cannot create. This is an
injection correctness fix, not a Codex-alignment change.
