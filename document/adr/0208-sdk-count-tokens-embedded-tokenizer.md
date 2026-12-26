# 0208. SDK countTokens counts with the embedded tokenizer and accepts the DeepSeek V4 alias

- **Status:** Accepted
- **Date:** 2026-12-26
- **Deciders:** Zeta owner (1.5.43 feature batch), implementation by the engineering agent
- **Links:** [models](../models.md), [SDK](../sdk.md), [ADR-0197](0197-1-5-line-carries-1-6-scope.md), [pi-ai tokenizer](../../packages/ai/src/tokenizer.ts)

## Context

The embedded offline tokenizers already count DeepSeek exactly:
`crates/natives/src/utok/tables.rs` packs the 128,000-piece base BPE shared by
DeepSeek V3 through V4 (`crates/natives/tools/pack-deepseek.ts`), and
`packages/agent/src/tokenizer.ts` resolves `Model.tokenizer` to it. The
catalog maps every `class === "deepseek"` model to `deepseek-v3`
(`packages/catalog/src/model-tokenizer.ts`), materialized by `buildModel`.

What was missing is a public way to ask the question without a live session:
`packages/ai` exported no count, and the agent's `Tokenizer` requires a full
`Model` and keeps caches and test-only behavior. Callers implementing billing
estimates or budget checks re-implemented the family map.

## Decision

1. `packages/ai/src/tokenizer.ts` owns the one model→native-encoding table and
   exports `tokenizerEncodingForModel`, `resolveTokenizerEncoding`, and
   `countTokens(text, target?, mode?)`. The agent re-exports the same
   declarations instead of keeping a second copy.
2. `target` accepts a `Model`-shaped `{ tokenizer }`, a family name, or the
   generation alias `deepseek-v4` → `deepseek-v3`. Omitted or a model without a
   tokenizer counts in `o200k`, the catalog policy for unknown readers. An
   unknown string throws rather than guessing.
3. The count is exact through the native vocabulary. If the loaded addon
   rejects the encoding (a stale addon that still passes the loader check),
   `strict`/`upperbound` fall back to the UTF-8 byte length (never
   undercounts) and `approximate` to bytes/4. Unrelated failures are rethrown.
4. `packages/coding-agent/src/sdk.ts` re-exports `countTokens` and its types;
   the catalog `ModelTokenizer` union stays frozen (V3 through V4 keep one
   name).

## Consequences

- SDK consumers get exact counts with one call and no session; DeepSeek V4
  callers can name their generation without a new catalog family.
- The tokenizer JSON is **not** shipped as a JS asset: the native table already
  embeds the same vocabulary, and the MIT `tokenizer.json` was used only as
  the test oracle. Licensing and size stay as they were.
- A stale addon silently degrades to an upper bound; callers that need to know
  can inspect `Tokenizer.countTokens`/`checkTokenBudget`, whose result carries
  `exact`.

## Alternatives

- Add a JS BPE parser and bundle the 6.1 MB `tokenizer.json`: rejected —
  duplicates an exact native implementation, startup cost, and a second
  vocabulary to keep in sync.
- Widen `ModelTokenizer` with `"deepseek-v4"`: rejected — the catalog's
  contract is one family per shared base BPE, and a second name would split
  every future count decision.
- Expose the function only from `pi-agent-core`: rejected — the family map
  belongs below the agent, and `pi-ai` already depends on the catalog and
  natives.

## Links

- Tests: [pi-ai tokenizer tests](../../packages/ai/test/tokenizer.test.ts),
  [agent tokenizer tests](../../packages/agent/test/tokenizer.test.ts),
  [natives DeepSeek fixture](../../crates/natives/src/utok/tests/deepseek.rs)
- Docs: [models](../models.md), [SDK](../sdk.md)
