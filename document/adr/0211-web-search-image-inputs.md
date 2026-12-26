# 0211. web_search exposes image inputs, gated by a provider capability

- **Status:** Accepted
- **Date:** 2026-12-26
- **Deciders:** Zeta owner (1.5.43 feature batch), implementation by the engineering agent
- **Links:** [web_search tool](../tools/web_search.md), [DeepSeek adapter](../../docs/tools/web_search.md#adapters), [ADR-0197](0197-1-5-line-carries-1-6-scope.md)

## Context

`web_search` exposed only text parameters (`query`, `recency`, `limit`,
`max_tokens`, `temperature`, `num_search_results`), and `SearchSource` had no
image field. DeepSeek's Search API (`POST /v1/tools/search`) shipped image
search: `type: "text_to_image" | "image_to_image"`, an optional
`image: { url | base64, region }`, and results carrying
`image.{originurl, image_alt, url, thumbnail_url}`.

Not every search provider supports pictures; forwarding `images` to a text
provider would silently return pages, which is worse than refusing.

## Decision

1. `web_search` accepts `images?: boolean` (text-to-image) and `image?:
   string` (http(s) URL, image-to-image; implies `images`). They project onto
   `SearchParams.imageSearch` through one exported helper
   (`imageSearchParams`) in `web/search/index.ts`.
2. `SearchProvider` gains `supportsImageSearch` (default `false`); only
   `DeepSeekProvider` sets it. An image request skips providers that do not
   advertise it in the auto chain and fails with a 400 when the caller pinned
   such a provider.
3. `SearchSource` gains an optional `image: { url?, thumbnailUrl?, alt?,
   originUrl? }`, mapped from DeepSeek's response fields. The LLM-facing text
   lists `Image:`, `Image alt:`, and `Image source:` lines; TUI rendering keeps
   its existing text rows (no new TUI component work in this change).
4. DeepSeek enforces the API limits locally before dispatch: an input image on
   text-to-image, image-to-image without an image, a non-http(s) URL, a base64
   payload over 32 MiB, and an empty query on a text search are all 400s. An
   image-to-image query may be empty. The 10,000-character query cap is
   unchanged.

## Consequences

- Image search works through the normal role chain and lands on DeepSeek when
  it is configured; a text-only chain refuses the request instead of degrading
  it.
- `SearchSource.image` is additive; no existing provider changes.
- Local file paths and `data:` URIs are not accepted yet (no resize/base64
  pipeline in this slice); callers must host the image at an http(s) URL.
- The schema is shared by every model, so capability gating happens at
  selection/execution, not in the schema.

## Alternatives

- Add image fields only to the DeepSeek provider (no schema change): rejected —
  the model could never request them.
- Silently ignore `images` on text providers: rejected — a wrong answer the
  caller cannot detect.
- Read local image paths and inline base64 in this slice: deferred — needs the
  image resize/read pipeline and a size policy; the URL form covers the
  documented API.

## Links

- Tests: [DeepSeek provider](../../packages/coding-agent/test/web/search/deepseek.test.ts)
- Docs: [web_search](../tools/web_search.md)
- External contract: <https://api-docs.deepseek.com/guides/search>
