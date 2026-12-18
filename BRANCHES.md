# Branches and release history

This repository keeps a clean owner-only history for its default branch. The
full predecessor history remains available for provenance on an archived
branch. See [ADR-0161](document/adr/0161-owner-only-clean-release-history.md)
and [ADR-0162](document/adr/0162-release-order-clean-main-mygo-team-tsp.md).

## Branches

| Ref | Role | Rules |
| --- | --- | --- |
| `main` | Zeta product and release line. Clean history rebuilt on 2026-12-18. | Every commit is authored/committed under the owner identity. New tags (1.6.0 and later) are created here. Keep the `main` name: release workflows and `scripts/release-v2.ts` target `refs/heads/main`. |
| `archive/upstream-pre-2.0` | Frozen predecessor history (non-default, read-only). | Contains the complete pre-rebuild graph, upstream ancestry, external authors and old tags. Do not merge or cherry-pick from it into `main`. Local checkout uses `refs/archive/upstream-pre-2.0`; remote branch is `archive/upstream-pre-2.0`. |
| Published tags/releases | Immutable historical releases. | Tags created before the rebuild remain on their original predecessor commits. Never move, retarget, recreate or delete a published tag. |

## 2026-12-18 rebuild record

- Predecessor `main` tip: `ca7d64c1936776b23be64980eff9caf53d8fabd2`
- Predecessor tree: `3ef4625f4c631c993a47cd6c94f9b8af674e82d0`
- Predecessor totals: 47,452 commits, 3 roots, 4,005 commits since `v19.3.0`
  (all preserved on `archive/upstream-pre-2.0`)
- Upstream snapshot base: `856d9375e08dfe79d5e7470e8b92840f1eae772a`
  (tree `e772d770c4291d30846051a3dfd3d6245c943767`)
- Clean root commit: `aa2b23b3d93f9f3394d818f4493aa6783ab3a5bd`
- Clean cutover tip: `10fa02982972f98f171f32fb7e640360954f19d7`
  (tree equals the predecessor tree at cutover; this `BRANCHES.md` adds one
  owner commit after the cutover tip)
- Clean history: one root, 3,583 commits at cutover (3,582 retained Zeta-owned
  commits + root), owner-only author/committer identity, no upstream baseline
  ancestor
- Excluded from `main` and preserved only in the archive: 423 external-authored
  commits (`the-snowpear` 411, `kenny0331` 5, `Pengjie Zhou` 5,
  `oliclice` 2)
- Retained commit rules: original trees, messages and dates are preserved;
  author/committer identities are normalized to the owner; non-owner
  `Co-Authored-By` trailers are stripped from the clean history. The original
  commits remain untouched on the archive branch.

## License and attribution

The clean root commit imports the upstream snapshot under its existing
licenses. Copyright in upstream code remains with the upstream authors; the
owner commit identity records Zeta's integration/release history, not ownership
of upstream code. `LICENSE`, `NOTICE`, `THIRD-PARTY-NOTICES.txt`,
`terminal/LICENSE`, `terminal/NOTICE`, `termide/LICENSE` and `termide/VENDOR.md`
remain mandatory.

## Actions, npm and contributor display

- Actions workflows and npm trusted publishing stay on
  `Linxira-OS/linxira-zeta` with the same workflow filenames; no trusted
  publisher migration is needed.
- Old npm provenance links remain resolvable through the archive branch and
  immutable published tags.
- GitHub's Contributors display follows the default branch. After a history
  change it can take about 24 hours to refresh; `main` shows only the owner
  while the predecessor contributors remain visible only on the archive branch
  and old tags.
- Guard: `bun run check:release-history` (CI runs it on `main`). It rejects a
  second root, non-owner identities, external co-author trailers, an upstream
  baseline ancestor, or missing license/notice/branch files.

## Branch policy

- Short-lived work follows `document/agents/workflow/branch-registry.md`.
- No force-push to `main` except owner-approved governance; no new work on the
  archived line.
- 1.6.0 scope and timing follow ADR-0162; the clean branch is a pre-1.6.0 gate.
