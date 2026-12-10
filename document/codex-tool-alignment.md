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

## 7. Freehand (2026-12): the one-Bash harness is real, but not Codex

Microsoft Research's Freehand (arXiv `2612.02442`, MIT, `microsoft/FreeHand`)
makes the leanest case yet: a ~200-word runtime description, **one `bash`
tool**, a model-editable transcript, model-set command timeouts, and a meter
(context, tokens, cost, elapsed) after every turn. Automatic compaction is
optional and off by default.

Reported results: across five benchmarks and three frontier model families
(11 settings), highest score and lowest cost in every setting; +5.1 points and
45% lower cost versus each model's first-party harness, 17-62% faster in a
controlled rerun. The result **reverses for weaker models** (Codex, Claude Code
and DeepSeek Harness beat Freehand on GPT-6 Sol, Claude Sonnet 5.5 and
DeepSeek V4.1 Flash on Terminal-Bench 4). This is a pre-print and an Alpha
project; it has no sandbox and no approval prompt.

This does **not** mean Codex is one Bash. Codex's model boundary remains shell
(`exec_command`/`write_stdin`) + `apply_patch` + `update_plan` +
`view_image` + `web_search`, plus feature-gated tools; `apply_patch` is a
freeform grammar tool, not a Bash subcommand. Freehand and Codex are two
different bets:

| Boundary | Freehand | Codex | Zeta today |
|---|---|---|---|
| Execution | one `bash` | shell + apply_patch | `bash` + structured `read`/`edit`/`grep`/… |
| Editing | model writes via shell | freeform `apply_patch` | `hashline`/`replace`/`apply_patch` modes |
| Planning | model decides | `update_plan` | todo/plan tools + prompts |
| Context | model edits transcript | model + compaction | automatic/method-ordered compaction |

Zeta's `bash` already has the *capability* to read, write, grep and run
anything. The other tools are not missing capability; they are typed
contracts, result envelopes, approval tiers, UI rendering and model-training
compatibility. That is exactly why they should be a **profile**, not a global
deletion.

**Experiment to run (not enabled):** a `bash-only` profile that exposes one
`bash` tool plus the meter, with `read`/`edit` optional and no `task`/`eval`,
on frontier models only. Compare against the current 12-tool profile on the
same fixtures: success, calls/task, tokens/task, edit failures, time. Keep the
standard profile for weaker models and for Team/Vibe governance surfaces.

Do not remove `read`/`edit`/`grep` for every model, and do not treat Freehand's
no-sandbox model as a Zeta security stance: Freehand itself says the human
draws the boundary; Zeta's boundary remains the harness.

## 8. FrontierHarness Eval: what the public board actually measures

<https://frontierharness.org/live/> (v1.1, latest run 2026-11-16) runs 22
harness configurations on 5 models × 62 command-line tasks × 4 scored
attempts. It measures a **single coding agent**: pass rate, cost per pass and
time per pass. It does not run Team/Vibe, multi-agent governance, leases or
rooms.

The relevant v1.1 rows (cost per pass, pass rate) are:

| Harness | Cost per pass | Pass rate |
| --- | ---: | ---: |
| Codex CLI | $0.937 | 61.1% |
| Pi | $0.976 | 57.7% |
| OpenCode v2 | $0.978 | 57.3% |
| Oh My Pi | $0.983 | 57.3% |
| ZCode | $1.06 | 61.9% |
| mini-SWE-agent | $1.29 | 58.6% |
| Claude Code | $1.55 | 58.9% |

Two observations matter for the tool-surface decision:

- The spread between a full Codex surface and a bash-only mini-SWE-agent is a
  few pass-rate points, and cost per pass is not ordered by tool count. This is
  evidence for model/profile matching, not for deleting tools globally.
- **Oh My Pi is already on the board** (`18.12.6`, 57.3%, $0.983). Zeta is an
  OMP downstream, but there is **no Zeta submission** in the repository and no
  public Runta dashboard link; do not claim a Zeta result from OMP's row.

### Submitting Zeta (not done)

The Arena procedure requires:

1. Run the public `frontier-harness-eval/frontier-harness-eval-lite` dataset on
   Runta with a custom external agent (Python `CustomAgent`), smoke first,
   then the full run.
2. Enable the public dashboard link.
3. Open an issue/PR in `frontier-harness-eval/arena` with harness name/version,
   model, and that link.

This needs the owner's Runta credentials and a Zeta Harbor adapter; neither is
in the repo. Until both exist, the board remains external evidence only.

### Team mode is a different benchmark

A team agent needs spawn/room/lease/role/tracking controls. Those are
governance surfaces, not extra file I/O: a single `bash` can read and write,
but it cannot enforce a path lease, a role catalog, room delivery or a
writer boundary. Exposing them as one `team` CLI under `bash` reduces the
model-facing schema count, but the governance logic still has to run in the
host; an MCP server that registers six team tools is the same exposure as six
native tools. The right split is:

- **single coding profile**: 1–2 execution tools + optional structured edit;
- **team profile**: the same execution surface plus the governance commands,
  measured by a team benchmark, not by FrontierHarness.
