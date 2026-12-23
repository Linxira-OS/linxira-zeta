# 0170. Rich Markdown replies, unified multimodal attachments, and a default-off `present` tool

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Zeta owner (direction in the 2026-12-19 1.5 mainline queue; implementation choices delegated to the agent)
- **Links:** [ADR-0169](0169-1-5-mainline-adr-queue.md), [ADR-0109](0109-tsp-editor-sdk-boundary.md), [ADR-0110](0110-tsp-surface-input.md), [ADR-0116](0116-tsp-zeta-host-not-tern-parity.md), [html-report skill](../../skills/official/html-report/SKILL.md), [TSP markdown renderer](../../terminal/frontend/app/view/term/tsp/markdown.tsx), [TUI rich degradation](../../packages/tui/src/text/markdown/rich.ts), [present tool](../../packages/coding-agent/src/tools/present.ts), [present docs](../../docs/tools/present.md)

## Context

Human input already supports images, audio, video and file attachments, and
Zeta Terminal provides TSP `image`, `media`, `attachment` and `annotate`
capabilities. Assistant replies, however, are mostly long Markdown text: the
TSP `md` renderer in `terminal/frontend/app/view/term/tsp/markdown.tsx` handles
headings, lists, tables, code, quotes, math and Mermaid, but has no native
callouts/details/tabs/columns/cards/timeline/stats/tree/inference/file:line/
diff/SVG/image handling. The TUI marks images as alt text and has no rich
container degradation. OMP v19.6–19.8 added presentation-layer rich Markdown
in its release notes; Zeta reads those notes as a read-only reference and
implements its own contract in Zeta-owned files (ADR-0108/0115).

## Decision

### 1. Inline Rich Markdown is on by default and adds no model tool

The model writes a tolerant Markdown superset in ordinary replies:

- GitHub alerts (`> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFERENCE]`) and
  `:::note|tip|warning|...` callouts (optional title, nested blocks);
- `<details><summary>…</summary>…</details>` and `:::details Title` collapses;
- `:::tabs` with nested `:::tab Label` sections, `:::columns` with
  `:::column`, `:::cards` with `:::card Title`;
- `:::timeline`/`:::steps` ordered steps with optional `[done|active|blocked]`
  status, and `:::stats` (`Label: before -> after (delta)` or `Label: value`);
- fenced `tree`, `diff`/`patch`, and sanitized inline `svg` blocks;
- `[[inference]]` inline badge, bare `path/file.ext:line[:col]` links,
  Markdown images and audio/video links.

TSP (`MarkdownView`) renders these as safe React/native components. TUI,
terminal, IM, ACP and exports use `richMarkdownToPlainMarkdown` to degrade the
same source into ordinary Markdown; terminal surfaces never receive raw inline
SVG markup. Parsing is streaming-safe: unclosed containers remain readable and
raw HTML/JavaScript is never executed.

### 2. Multimodal attachments use artifact/blob references

Images, audio, video and files travel by artifact/blob reference, not inline
base64 in the transcript. TSP uses the existing `image`, `media` and
`attachment` nodes; annotator output (`TspPicture`) returns as a normal image
content block to the agent and only the flattened picture crosses the surface
boundary. Terminal/TUI surfaces show an image protocol or an explicit
path/summary fallback. Model context loads large media on demand.

### 3. Inline SVG sanitization and clickable file references

Inline SVG is allowlisted at the surface boundary: `<script>`, `<foreignObject>`,
frames/objects/embeds, event attributes, remote `href`/`xlink:href`,
`javascript:`, CSS `@import`/remote `url()` and executable style rules are
removed; if the result is not a safe `<svg>…</svg>` the renderer keeps a
non-executing source fallback. `file:line[:col]` references become clickable
links in TSP while remaining readable text elsewhere.

### 4. `present` is default-off and writes a sandboxed self-contained artifact

`present.enabled` defaults to `false`. When disabled, the `present` tool is not
registered and agents keep using the `html-report` skill to write
`local://<name>.html`. When enabled, `present` validates HTML before writing:

- rejects `<script>`, frames/objects/embeds, forms, event attributes,
  `javascript:`, `@import`, remote CSS/media/document resources,
  non-anchor `href`s and meta refresh;
- allows only inline CSS/SVG, in-document anchors, plain-text URLs and
  `data:image/*`; injects a strict CSP meta when absent;
- restricts filenames to a lowercase kebab-case `*.html` basename, writes
  atomically under the session `local://` root, and returns a compact card
  (`title`, `summary`, `url`, `path`, `size`, `sandboxed`, `csp`).

HTML is never executed in the chat stream; previews are sandboxed (browser or
artifact pane, CSP + `sandbox`). External scripts, CDNs and remote resources
are forbidden.

### 5. Security and surface contracts

No new TSP kind is required for this contract: rich replies stay inside `md`,
and existing TSP `image`/`media`/`attachment` nodes carry multimodal content.
Unknown/older hosts degrade safely. No upstream code, tests or files are
copied; behavior is implemented in Zeta-owned files with Zeta tests. The full
2.0 TSP redesign remains deferred (ADR-0162/0163).

## Consequences

- Replies can express callouts, tabs, cards, stats, timelines, trees, diffs,
  clickable `file:line` references and sanitized inline SVG without adding a
  model tool.
- Every non-TSP surface stays readable through one degradation path; streaming
  and malicious inputs cannot execute markup.
- Present reports become one auditable artifact with a strict offline gate and
  sandboxed preview; when off, the existing `html-report` skill remains the
  fallback.
- More CSS/parser surface exists in TSP and TUI, but it is dependency-free and
  covered by renderer/security tests.

## Alternatives

- **Add a rich-output model tool.** Rejected: presentation is a dialect, not a
  tool; adding one would increase schema/tool-tier noise.
- **Render arbitrary HTML/Markdown HTML inside replies.** Rejected: XSS and
  external-resource leakage; raw HTML is not executed.
- **Enable `present` by default.** Rejected by owner direction; default-off
  keeps the existing `html-report` skill path and avoids exposing a new write
  tool unexpectedly.
- **Block external links by deleting them from plain text.** Rejected for
  present only resource attributes/CSS are checked; visible text URLs remain
  readable without being fetched.
- **Wait for the full TSP 2.0 redesign.** Rejected: the 1.5 queue can deliver
  rich replies within the existing wire/kind contract.

## Links

- [ADR-0169](0169-1-5-mainline-adr-queue.md) — 1.5 queue decision.
- [TSP markdown renderer](../../terminal/frontend/app/view/term/tsp/markdown.tsx), [renderer CSS](../../terminal/frontend/app/view/term/tsp/renderer.css), [TSP markdown tests](../../terminal/frontend/app/view/term/tsp/markdown.test.tsx)
- [TUI degradation](../../packages/tui/src/text/markdown/rich.ts), [tests](../../packages/tui/test/markdown/rich.test.ts)
- [`present` tool](../../packages/coding-agent/src/tools/present.ts), [present tests](../../packages/coding-agent/test/present-tool.test.ts), [present docs](../../docs/tools/present.md)
- [Rich Markdown runtime docs](../../docs/rich-markdown.md), [html-report skill](../../skills/official/html-report/SKILL.md)
- [Upstream manual implementation ledger](../upstream-manual-implementations.md)
