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
| `mode`     | no       | Report shape: `audit`, `status`, `roadmap`, `comparison`, `review`, or `handoff`. Defaults to the `present.mode` setting. |

### Modes

Each mode fixes the sections the report must carry; the prompt and the
`html-report` skill document the same table, and a test keeps them in sync.

| Mode         | Mandatory sections                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------- |
| `audit`      | hero · executive summary · status/metrics · heatmap · findings · risks and decisions · appendices |
| `status`     | hero · executive summary · status/metrics · heatmap · risks and decisions                         |
| `roadmap`    | hero · executive summary · milestones · dependencies and sequencing · risks and decisions         |
| `comparison` | hero · executive summary · option matrix · architecture diagrams · tradeoffs · recommendation     |
| `review`     | hero · executive summary · findings · risks and decisions · decisions needed                      |
| `handoff`    | hero · executive summary · state and artifacts · next steps · appendices                          |

`present.mode` (default `audit`) supplies the mode when a call omits it; the
mode never changes the filename or relaxes the HTML gate.

## Output

The file is written at the session's `local://` root (`<artifacts>/local/<filename>`), and the result includes:

- text summary with the `local://<filename>` path, mode, and byte size;
- `details.card` (`title`, `summary`, `mode`, `url`, `path`, `size`, `sandboxed: true`, `csp`) for compact TSP/TUI cards.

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

## Report view

The gateway serves the written artifact as a document at
`GET /api/sessions/<session>/artifacts/<name>.html?format=report` (the card's
`reportPath`). It returns `text/html; charset=utf-8` with the strict report CSP
(`default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none';
form-action 'none'; frame-ancestors 'self'`), `nosniff`, and `no-referrer`; a
non-HTML artifact is refused with `415`, and the default route still downloads
raw bytes. `presentCardTsp(card, gatewayBaseUrl)` turns the `reportPath` into a
sandboxed TSP `web` pane when the host supplies its origin; without one the card
stays a Markdown summary. The Terminal pane action itself is not wired yet.
