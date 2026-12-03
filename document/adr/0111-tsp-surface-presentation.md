# 0111. Keep TSP page, transcript and theme ownership explicit

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** Zeta maintainers
- **Links:** [TSP SDK boundary](0109-tsp-editor-sdk-boundary.md), [Surface input](0110-tsp-surface-input.md), [Terminal UI](../../docs/tui.md)

## Context

A guest can open a page over a conversation or place a dialog above its transcript. Detaching a page changes where it is drawn. Resume can replace all the history while retaining the same terminal surface. These operations have different focus and scroll semantics. The guest already resolves the theme and knows what its tools report.

## Decision

- A closable screen uses the SDK's `closable` and `gone` messages. Its guest routes dismissal through the page's cancel handler. A sheet uses an addressed action or its existing cancel key. The foremost dialog owns interaction while it is open.
- A detached page has one rendering owner. The right-hand split takes focus. Closing the split returns a live page to its source. Dismissing the guest page removes its split as well.
- A completed history replacement for a different conversation changes its scroll identity. The renderer starts at the latest message. During updates it follows the tail only while already there, and it retains the viewport across temporary navigation.
- The guest supplies its resolved palette through the SDK's scoped `styles` sheet. Window transparency remains a Terminal setting. Semantic tool nodes supply the status and changes the renderer summarizes. The TSP tool-display preference affects presentation only.

## Consequences

The same guest and history support ANSI and TSP. Familiar page actions use the same cancellation and submit paths. A scroll, theme or split operation does not change conversation ownership or write to its transcript.

## Alternatives

Duplicating the same page in two panes gives both copies interactive controls. Choosing colors independently in the renderer makes the ANSI palette and the native palette drift. Deriving change counts from arbitrary tool output can misstate what happened.

## Links

- [Terminal UI and settings](../../docs/tui.md)
- [TSP SDK](https://github.com/Linxira-OS/TSP-sdk)
