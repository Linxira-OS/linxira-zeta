# 0212. Artifact report view serves HTML under the strict report CSP

- **Status:** Accepted
- **Date:** 2026-12-26
- **Deciders:** Zeta owner (1.5.43 feature batch), implementation by the engineering agent
- **Links:** [present](../tools/present.md), [DOCX preview CSP](../../packages/coding-agent/src/server/web-gateway/files.ts), [ADR-0170](0170-rich-markdown-multimodal-and-present.md)

## Context

`present` writes `<artifactsDir>/local/<name>.html`, and the session artifact
route served it as `application/octet-stream` with no CSP
(`packages/coding-agent/src/server/web-gateway/artifacts.ts`). A Terminal pane
or webview loading that URL would download a file, not render a report. A
working strict document CSP already existed for DOCX previews
(`server/web-gateway/files.ts`: `default-src 'none'; img-src data:;
style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';
frame-ancestors 'self'`).

## Decision

1. `GET /api/sessions/:id/artifacts/:name?format=report` serves an `.html`
   artifact as `text/html; charset=utf-8` with that CSP, `nosniff`,
   `no-referrer`, and `no-store`. A non-HTML artifact returns `415 not_html`;
   every other format keeps the raw-bytes download unchanged.
2. `PresentCard` gains `reportPath` (the route for its own artifact, when the
   session has an id). `presentCardTsp(card, gatewayBaseUrl?)` emits a
   sandboxed TSP `web` child when the host supplies its origin, and only the
   Markdown summary otherwise.
3. Containment is unchanged: the route resolves through
   `InternalUrlRouter.locate("local://…")` before reading, so traversal and
   escaping symlinks still fail with `403`, and the 28 MiB read cap still
   applies.

## Consequences

- A report can be rendered in a pane without a new wire node or a second
  static server; the existing `web` TSP node and webview path suffice.
- The document view cannot execute scripts, load remote resources, submit
  forms, or be framed by another origin.
- The Terminal-side pane action (opening `reportPath` detached) is **not**
  implemented in this change; the route and card are ready for it.
- Serving the same bytes as HTML is a small security-surface increase, bounded
  by the fixed CSP and the existing artifact root.

## Alternatives

- A new `/reports/:name` route: rejected — the artifact route already owns the
  same root and auth, and a sibling would duplicate containment.
- Serve reports from the Pages host: rejected — its artifact route pins
  `default-src 'none'; sandbox`, which blocks the inline styles every report
  uses, and it is not the Terminal's loopback path.
- Render in the chat stream: rejected — the present contract keeps reports out
  of the transcript.

## Links

- Tests: [artifact report headers](../../packages/coding-agent/test/web-gateway-artifact-report.test.ts), [present card](../../packages/coding-agent/test/present-tool.test.ts)
- Docs: [present](../tools/present.md)
