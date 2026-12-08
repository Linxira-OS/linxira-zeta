# 0118. Preserve hand-edited YAML when saving settings

- **Status:** Accepted
- **Date:** 2026-12-08
- **Deciders:** Zeta development agent (owner delegated reversible local implementation decisions)
- **Links:** [REQ-202](../requirements-ledger.md), [Settings](../../docs/settings.md)

## Context

`/settings` and `zetacode config set` use the same locked settings writer. It merges pending changes with the current YAML values, then serializes the whole mapping. A real write drops comments and can change formatting even where no setting changed. The writer already has the locked source bytes, and Bun defines how those bytes are read today.

The bundled YAML matcher locates an ordinary scalar pair without capturing its trailing comment, but does not expose the concrete tree needed to reliably edit aliases, merge-derived keys, nested flow mappings, and multiline values. The workspace lockfile already resolves `yaml@2.9.1` through development tooling; settings cannot rely on that transitive copy being present in a runtime install.

## Decision

Declare `yaml@2.9.1` (ISC) as a direct runtime dependency of `@linxiraos/zeta`. Use its concrete syntax information only to edit existing settings documents. Bun remains the authority for parsed values. Apply changes to the latest text under the existing file lock, reparse with Bun, and compare with the intended merged settings before atomic publication. Do not regenerate a hand-edited file from a plain object when a source edit cannot be proven safe.

The owner authorized reversible local implementation without waiting for individual decisions. The dependency is scoped to the settings writer; the CLI, file format, and release defaults do not change. Reverting the writer and dependency changes restores the previous implementation without a data migration.

## Consequences

New files can still use the existing serializer. Existing files keep unrelated comments, values, and line endings. The patch must cover setting insertion, replacement and reset, a disjoint external edit, the project model-role write, and an unchanged no-op. Test compatibility with directives, anchors and aliases, duplicate keys, flow collections and multiline scalars before expanding the writer. No change to settings precedence, on-disk schema, locking, or invalid-file recovery is intended.

## Alternatives

- Keep whole-document serialization: simple, but it discards the user's annotations.
- Splice matched lines or pairs: works for individual scalar updates, but a merge-derived setting can have no local pair, and editing a shared anchor can change unrelated settings.
- Switch settings parsing and serialization to `yaml`: not proposed. Local probes showed differing YAML 1.1 and duplicate-key decisions, and whole-document serialization normalizes unrelated formatting.

## Links

- [Locked settings writer](../../packages/coding-agent/src/config/settings.ts)
- [CLI settings writer](../../packages/coding-agent/src/cli/config-cli.ts)
- [Settings save regressions](../../packages/coding-agent/test/config/settings-noop-saves.test.ts)
- [Manual implementation ledger](../upstream-manual-implementations.md)
