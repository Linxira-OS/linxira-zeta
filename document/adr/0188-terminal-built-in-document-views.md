# 0188. Terminal built-in documents stay local, bounded, and block-scoped

- **Status:** Accepted
- **Date:** 2026-12-22
- **Deciders:** Zeta owner (built-in Notes, Database, Notebook, Kanban and Canvas view request, 2026-12-22); storage boundaries recorded by the implementation owner
- **Links:** [ADR-0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [ADR-0187](0187-terminal-resource-scopes-and-hard-limits.md), [Terminal guide](../../terminal/mygo-trial/guide/user-guide.md)

## Context

The native Terminal add panel currently opens terminal, browser, preview,
system-info, Resource Manager and Git views. The owner asked for built-in
Notes, Database, Notebook, Kanban and Canvas views, with a screen-cast view
explicitly deferred.

The native host has no document service or sync layer. Its existing persistence
surface for block state is block metadata, already used for title, cwd, browser
URL and preview path. Introducing a server database or a second document store
for these small surfaces would add migration and privacy obligations without a
user-visible need.

## Decision

1. **The views are block-scoped local documents.** Each document belongs to one
   block and is persisted in that block's metadata:
   - Notes: bounded plain/markdown text.
   - Notebook: a versioned JSON cell list.
   - Kanban: a versioned JSON column/card model.
   - Canvas: a versioned JSON bounded scene of notes/shapes.
   - Database: only the chosen file path and last read-only query; query results
     are never persisted.
2. **No new document backend, sync, or network service.** The views do not write
   repository files, do not upload content, and do not share documents between
   blocks. Moving or duplicating a block follows the existing block semantics.
3. **Explicit versioned schemas and bounded sizes.** JSON documents carry a
   schema version and are validated before render. Malformed/unknown-version
   data falls back to a safe empty state without discarding the original text
   until the user edits. Text/cell/card/node counts and stored bytes are capped
   in the view code; larger input is refused or truncated with a visible error.
4. **Database is a read-only SQLite explorer.** It opens a local regular file and
   runs only `SELECT`, `PRAGMA` or `EXPLAIN` statements through a fixed-argument
   process with a timeout and bounded output. It accepts no credentials, no
   external connection string, no DDL/DML and no multiple statements. If no
   `sqlite3` executable is available, the view is explicitly unavailable; it
   does not pretend to read the file.
5. **No arbitrary HTML/JS or code execution.** Notes/Notebook markdown is rendered
   through the existing safe renderer; Canvas is a native MyGo scene. The
   Database view shows text results, not HTML.
6. **Accessibility and reduced motion.** Every action has a keyboard path and an
   accessible label. Canvas/Kanban motion follows the existing MyGo reduced
   motion preference.
7. **View ids remain distinct from the existing generic placeholder id.** The
   Notes view uses `note`; existing snapshots/tests that use `notes` as an
   unknown view keep their fallback. Notebook/Kanban/Canvas/Database use their
   own ids.

## Consequences

- Documents travel with the workspace snapshot and need no new server schema.
- Metadata size is the practical limit; these views are for small working
  documents, not large files or binary data.
- There is no cross-device sync, history, or multi-user editing.
- A failed write leaves the last acknowledged content visible; the UI must not
  claim a save before the backend acknowledges it.
- The SQLite view inherits the platform's `sqlite3` availability and explicitly
  reports it.

## Alternatives

- **Add a document database and RPC service** — rejected for this scope: the
  views are small, block-local, and already have a persistence path.
- **Store documents as repo files** — rejected: it would mix personal documents
  with source control and break block ownership.
- **Bundle a SQL driver for one view** — deferred: the read-only CLI keeps the
  dependency and attack surface small; a native SQLite engine needs its own
  dependency/license ADR.
- **Implement Canvas as embedded HTML** — rejected: arbitrary page execution is
  outside the native host's safety boundary.

## Links

- [ADR-0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [ADR-0187](0187-terminal-resource-scopes-and-hard-limits.md)
- [Native shell](../../terminal/mygo-trial/native/shell), [Terminal guide](../../terminal/mygo-trial/guide/user-guide.md)
