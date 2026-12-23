# Rich Markdown and media replies

Zeta accepts a tolerant Rich Markdown superset in ordinary assistant replies.
TSP (`Zeta Terminal`) renders it natively; TUI, terminal, IM, ACP and export
surfaces degrade the same source into readable ordinary Markdown / plain text.
No model tool is required for rich replies.

## Syntax

| Construct             | Syntax                                                                  | TSP rendering                                    | Other surfaces                      |
| --------------------- | ----------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------- |
| Callout / alert       | `> [!NOTE]`, `> [!WARNING]`, `:::note Title` … `:::`                    | colored callout card                             | blockquote with bold title          |
| Inference             | `> [!INFERENCE]`, `:::inference` … `:::`, `[[inference]]`               | warning badge + note                             | `**Inference**` / `**[INFERENCE]**` |
| Details               | `<details><summary>Title</summary>body</details>` or `:::details Title` | collapsible section                              | bold summary + body                 |
| Tabs                  | `:::tabs` with `:::tab Label` children                                  | interactive tabs (first active)                  | `### Label` sections                |
| Columns               | `:::columns` with `:::column` children                                  | responsive grid                                  | sequential sections                 |
| Cards                 | `:::cards` with `:::card Title` children                                | card grid                                        | bold title + body                   |
| Timeline              | `:::timeline` with `- [done\|active\|blocked] Title — body`             | numbered timeline with status color              | numbered list                       |
| Stats                 | `:::stats` with `- Label: before -> after (delta)` or `- Label: value`  | metric cards                                     | bullet list with `→`                |
| Tree                  | fenced `tree` block                                                     | monospace tree                                   | same code block                     |
| Diff                  | fenced `diff` / `patch` block                                           | add/remove/hunk highlight                        | highlighted code block              |
| Inline SVG            | fenced `svg` block                                                      | sanitized inline `<svg>` (or source fallback)    | `[inline SVG omitted]`              |
| File reference        | bare `path/file.ts:123[:col]`                                           | clickable `file:` link                           | readable text                       |
| Image / audio / video | `![alt](src)`, `.mp4`/`.webm`, `.mp3`/`.wav` links                      | `<img>`, `<video>`, `<audio>` or attachment chip | image link / readable summary       |

Containers are tolerant while streaming: an unclosed `:::` container keeps the
remaining text readable instead of dropping it. Nesting is supported for
`tabs`/`column`/`card` children.

Callout titles follow the directive name: `:::note Title`, `:::warning Disk full`,
and quoted titles such as `:::warning "Disk full"` (the generic
`:::callout note Read me` form is also accepted). An `:::inference` callout
renders its warning badge once; a custom title is shown only when supplied.

Code fences accept 3 or more backticks or tildes, an arbitrary info string
(including spaces or a title such as `ts title="Example"` after the fence),
and must be closed by a fence of the same character with at least the opener's
length. Fenced code is literal: `:::`, `<details>`, reference definitions and
image syntax inside a fence are never interpreted. Blockquotes render nested
paragraphs, lists, code blocks and tables as blocks; nested lists keep their
own ordered/unordered marker per level.

## Safety

- Raw HTML is never executed in replies; only the documented `<details>` /
  `<summary>` collapse is parsed.
- Inline SVG is sanitized by allowlist before rendering: only known SVG
  elements and presentation attributes survive; `href`/`xlink:href` and CSS
  `url()` may only reference the same document (`#id`). Scripts (including
  prefixed `<svg:script>`), `foreignObject`, frames, objects/embeds, `<style>`
  blocks, event attributes, `javascript:`, CSS `@import` and remote `url()` are
  removed. Elements and attributes outside the allowlist are dropped, and an
  unclosed, mismatched or unparseable figure falls back to non-executing source
  text.
- Image/media sources must use a safe scheme (`http(s)`, `file:`, `local:`,
  `artifact:`, relative, or `data:image/*`); `javascript:` and `data:text/html`
  are rejected. TSP renders `local:`/`artifact:` images as readable attachment
  chips because their bytes are not available to the Markdown view.
- TSP link routing opens safe `http(s):`, `mailto:`, `file:path:line`,
  `file:`, `local:`, `artifact:` and relative links through a scheme
  allowlist and path-containment check: target files must resolve inside the
  user's home, workspace/app data, or a session `local://`/`artifact://` root,
  and symlinks are revalidated. `javascript:`, `data:`, protocol-relative and
  unknown schemes never navigate.
- File links use the `file:` scheme and are rendered as plain text outside TSP.

## Multimodal attachments and annotation

Images, audio, video and files travel through artifact/blob references, not
base64 in the transcript. TSP `image`, `media` and `attachment` nodes render
the attachments; terminal/TUI surfaces use the terminal image protocol when
available or a path/summary fallback. The TSP image annotator (`annotate`
feature) returns the flattened annotated picture as image content to the
agent; the original blob and annotation marks stay local.

## `present` HTML reports

`present` is **default-off** (`present.enabled=false`). When disabled, use the
[`html-report` skill](../skills/official/html-report/SKILL.md) with
`local://<name>.html`. When enabled, the tool writes a self-contained offline
HTML artifact under the session `local://` root and returns a compact card;
scripts, external resources and non-anchor links are rejected, and a strict CSP
meta is injected. See [`docs/tools/present.md`](tools/present.md).

## Related

- [ADR-0170](../document/adr/0170-rich-markdown-multimodal-and-present.md)
- [TSP markdown renderer](../terminal/frontend/app/view/term/tsp/markdown.tsx)
- [TUI degradation](../packages/tui/src/text/markdown/rich.ts)
