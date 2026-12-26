Generate a self-contained HTML report artifact and return a compact card with its title, summary, mode, and `local://<name>.html` path.

Use this tool only when `present.enabled` is on (the tool is absent otherwise). The HTML must be complete and offline-safe: inline CSS/SVG only, no `<script>`, no frames/objects, no external fonts/images/CSS/links, and no `http(s)://` resource references. The report is never executed inside the chat stream; the host opens it in a sandboxed preview. For small answers use normal Markdown; for a prose/section report without the tool, use the `html-report` skill and write `local://<name>.html` directly.

Parameters:
- `title` (required): report title shown on the card.
- `summary` (optional): one or two sentences for the card.
- `html` (required): complete HTML document (max 2 MiB) satisfying the offline rules.
- `filename` (optional): lowercase kebab-case `*.html` basename; no directories or traversal.
- `mode` (optional): report shape; defaults to the `present.mode` setting (`audit` unless configured). Pass it explicitly when the report is not an audit.

Modes and their mandatory sections (keep the order, number sections `01`, `02`, …):

| mode         | mandatory sections                                                                                              |
| ------------ | --------------------------------------------------------------------------------------------------------------- |
| `audit`      | hero · executive summary · status/metrics · heatmap · findings · risks and decisions · appendices               |
| `status`     | hero · executive summary · status/metrics · heatmap · risks and decisions                                       |
| `roadmap`    | hero · executive summary · milestones · dependencies and sequencing · risks and decisions                       |
| `comparison` | hero · executive summary · option matrix · architecture diagrams · tradeoffs · recommendation                   |
| `review`     | hero · executive summary · findings · risks and decisions · decisions needed                                    |
| `handoff`    | hero · executive summary · state and artifacts · next steps · appendices                                        |

Every finding cites its evidence (`path:line`, PR/issue, test, or release). Mark unobserved conclusions `[INFERENCE]`. Do not invent numbers. The filename is derived from the title, not the mode.
