Generate a self-contained HTML report artifact and return a compact card with its title, summary, and `local://<name>.html` path.

Use this tool only when `present.enabled` is on (the tool is absent otherwise). The HTML must be complete and offline-safe: inline CSS/SVG only, no `<script>`, no frames/objects, no external fonts/images/CSS/links, and no `http(s)://` resource references. The report is never executed inside the chat stream; the host opens it in a sandboxed preview. For small answers use normal Markdown; for a prose/section report without the tool, use the `html-report` skill and write `local://<name>.html` directly.

Parameters:
- `title` (required): report title shown on the card.
- `summary` (optional): one or two sentences for the card.
- `html` (required): complete HTML document (max 2 MiB) satisfying the offline rules.
- `filename` (optional): lowercase kebab-case `*.html` basename; no directories or traversal.
