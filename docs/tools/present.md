# `present`

Writes one self-contained HTML report artifact and returns a compact card.

**Status:** OFF by default (`present.enabled: false`). When disabled the tool is not registered; agents continue using the `html-report` skill to write `local://<name>.html`.

## Parameters

| Parameter  | Required | Meaning |
| ---------- | -------- | ------- |
| `title`    | yes      | Report title shown on the card and used for the default filename slug. |
| `summary`  | no       | One- or two-sentence summary for the card. |
| `html`     | yes      | Complete self-contained HTML document (max 2 MiB). |
| `filename` | no       | Lowercase kebab-case `*.html` basename; paths and `..` are rejected. |

## Output

The file is written at the session's `local://` root (`<artifacts>/local/<filename>`), and the result includes:

- text summary with the `local://<filename>` path and byte size;
- `details.card` (`title`, `summary`, `url`, `path`, `size`, `sandboxed: true`, `csp`) for compact TSP/TUI cards.

## Safety contract

- No HTML executes in the chat stream. The host opens the artifact in a sandboxed preview with the injected CSP (`default-src 'none'; script-src 'none'; ...`).
- Rejected before writing: `<script>` (including prefixed forms such as `<svg:script>`), frames/objects/embeds/framesets, `<foreignObject>`, forms, event attributes, `javascript:`, `@import`, external/remote CSS, media, document resources, and non-anchor `href`s.
- Only in-document `#anchor` links and `data:image/*` inline images are allowed; plain text URLs are allowed as text.
- The `local://` root containment check rejects traversal; writes go through a temporary file and atomic rename.
- The tool is unavailable while `present.enabled=false`; setting the prompt or a preset cannot enable it.

## Related

- [`html-report` skill](../../skills/official/html-report/SKILL.md)
- [ADR-0170](../../document/adr/0170-rich-markdown-multimodal-and-present.md)
- [TUI rich Markdown degradation](../../packages/tui/src/text/markdown/rich.ts)
