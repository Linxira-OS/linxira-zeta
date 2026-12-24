# 0161. Rebuild the default branch as owner-only Zeta release history

- **Status:** Accepted
- **Date:** 2026-12-18
- **Deciders:** Zeta owner (decision recorded 2026-12-18)
- **Links:** [ADR-0108](0108-omp-releases-are-manual-reference.md), [ADR-0115](0115-upstream-sync-eligibility.md), [ADR-0160](0160-terminal-native-go-ui.md), [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md), [roadmap](../roadmap.md), [release](../release.md), [BRANCHES.md](../../BRANCHES.md), [clean-history guard](../../scripts/check-clean-release-history.ts), [rebuild tool](../../scripts/rebuild-clean-release-history.ts), [GitHub contributors docs](https://docs.github.com/en/repositories/viewing-activity-and-data-for-your-repository/viewing-a-projects-contributors)

## Context

GitHub computes a repository's Contributors graph and sidebar from commits on
the default branch. As of 2026-12-18, Zeta's `main` inherits long upstream and
external histories: 47,451 commits, three roots and 1,217 distinct author
emails. The repository page therefore lists 922 contributors, mostly upstream
OMP/Wave/Termide authors. That display can be read as upstream endorsement or
authorization even though `NOTICE`, `LICENSE` and
`THIRD-PARTY-NOTICES.txt` already carry the attribution and license terms.

The repository's actual license obligations come from those files and from the
per-vendor ledgers (`terminal/LICENSE` + `terminal/NOTICE`,
`termide/LICENSE` + `termide/VENDOR.md`, and the generated third-party
notices), not from Git commit authors. Keeping the old history is therefore
legally allowed and useful for provenance, but it must not remain the default
branch. A one-commit import would clear Contributors while discarding the
visible record of Zeta's own work; the owner instead wants the default branch
to carry Zeta's own commit history.

Measurements used for this decision (before the cutover commit):

- `v19.3.0..HEAD`: 4,004 commits, including 676 merge commits;
- 3,581 commits carry a Zeta owner, local or bot identity
  (`BOHUYESHAN-APB`, `omp@local`/`zeta@local`, agent/bot/workspace aliases);
- 423 commits belong to upstream/external authors (`the-snowpear` 411,
  `kenny0331` 5, `Pengjie Zhou` 5, `oliclice` 2);
- the mainline first-parent range has 2,077 commits;
- `scripts/release-policy.ts` and `scripts/release-lines.ts` reserve `1.6.0`
  for explicit owner confirmation;
- `scripts/release-v2.ts` pushes `refs/heads/main`, and the npm jobs use
  GitHub OIDC trusted publishing bound to this repository and workflow name.

## Decision

1. **Same repository.** Keep `Linxira-OS/linxira-zeta`; do not transfer the
   repository to a personal namespace and do not create a second repository
   with the same name. GitHub Actions, npm trusted publishing and existing
   release settings remain anchored to this repository.
2. **Rebuild `main` before the 1.6.0 release.** Using
   `scripts/rebuild-clean-release-history.ts`:
   - start with a single root import commit whose tree is the upstream baseline
     snapshot (`856d9375e08dfe79d5e7470e8b92840f1eae772a`), authored under the
     owner identity and carrying the required license/provenance message;
   - retain the Zeta-owned commits from the predecessor line, preserving each
     commit's tree, message, author date and committer date where possible;
   - normalize retained author/committer identities to the owner identity and
     remove non-owner `Co-Authored-By` trailers from retained messages;
   - exclude upstream/external-authored commits from the default branch instead
     of rewriting their authorship; rewire parent relationships through the
     nearest retained ancestors and the root snapshot;
   - verify that the final tree is byte-for-byte identical to the pre-rebuild
     tree and that the derived history has one root, owner-only identities and
     all required license/notice/branch files (including the new root
     `BRANCHES.md`).
3. **Archive, do not delete.** Move the predecessor branch to
   `archive/upstream-pre-2.0` as a non-default read-only branch. It retains the
   complete original history, upstream ancestry, all old tags and all release
   provenance. Nothing may be merged or cherry-picked from the archive into
   `main`. Published tags stay on their original commits and are never moved,
   recreated or deleted. New tags (including 1.6.0 and 2.0) are created from
   the rebuilt `main`.
4. **Root branch explanation.** Commit a root `BRANCHES.md` stating the branch
   roles, archive location, rebuild facts, old-tag policy, license/attribution
   obligations, and the fact that npm trusted publishing and Actions remain on
   the same repository name.
5. **Guards and release flow.** Keep the branch name `main` so
   `scripts/release-v2.ts` and release workflows continue to target it. On the
   rebuilt `main`, replace the upstream merge-lineage check with
   `scripts/check-clean-release-history.ts` in CI and the local merge gate.
   `scripts/check-merge-lineage.ts` remains available only for the archived
   predecessor/upstream reference line. `1.6.0` remains owner-reserved and must
   be confirmed explicitly with its scope recorded in ADR-0162.
6. **Refresh and verification.** After the remote branch switch, allow GitHub's
   contributor display up to about 24 hours to refresh; if it remains stale
   after that, contact GitHub Support. Verify that the default branch
   Contributors list shows only the owner while the archive branch and old tags
   still expose the predecessor history.

## Owner clarification (2026-12-24)

The owner-only identity, non-owner `Co-Authored-By` and upstream-ancestry
checks verify the **one-time rebuild**, not ongoing development. Contributors
other than the owner are allowed to commit to `main` before and after the
rebuild; the goal is only that the rebuilt default branch does not display the
upstream contributor list. `scripts/check-clean-release-history.ts` therefore
runs the tree/structure checks by default, and the rebuild process invokes it
with `--verify-rebuilt-history` for the identity/ancestry verification.

## Consequences

- Default `main` displays roughly 3.5k Zeta-owned commits and a single owner
  contributor; it is no longer a one-commit import and does not claim upstream
  authorship.
- Every rebuilt commit has a new SHA. Direct Git ancestry/ahead-behind
  comparison with upstream `v19.3.0` moves to `archive/upstream-pre-2.0`;
  `v19.3.0` remains present for that comparison through the archive.
- Existing npm provenance attestations and old commit URLs continue to resolve
  through the archive branch and immutable tags. No npm trusted-publisher
  reconfiguration is required.
- The clean history is a deliberate history rebuild, not a normal merge:
  upstream-only commits are omitted rather than falsified, and the complete
  original graph remains available for audit.
- The root import commit introduces upstream code under the existing licenses;
  copyright remains with the upstream authors. `LICENSE`, `NOTICE`,
  `THIRD-PARTY-NOTICES.txt` and vendor ledgers remain mandatory.
- If a future legal requirement demands that the old history not be publicly
  reachable at all, that is a separate repository-archive decision; this ADR
  keeps the archive public for provenance.

## Alternatives

- **Single-root orphan `main` only** — rejected: it clears Contributors but
  reduces the visible project history to one commit, losing the commit-volume
  evidence the owner wants to keep.
- **Transfer to a personal account and create a same-name repository** —
  rejected: it loses issue/PR/release history, resets Actions configuration,
  breaks old npm provenance URLs and still requires the single-root problem.
- **Keep the current default branch and rely only on `NOTICE`** — rejected:
  GitHub's default Contributors display still shows 922 upstream/external
  accounts, which the owner identifies as the remaining implied-endorsement
  risk.
- **Rewrite author metadata on the original commits** — rejected: it forges
  upstream authorship, changes every SHA anyway, and destroys provenance.
- **Move or delete old tags so they point at the rebuilt branch** — rejected:
  published tags and GitHub Releases are immutable release provenance.

## Links

- [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md) — release order
  and scope for 1.6.0 / 2.0.
- [security/release docs](../release.md), [branch registry](../agents/workflow/branch-registry.md)
- [scripts/check-clean-release-history.ts](../../scripts/check-clean-release-history.ts),
  [scripts/rebuild-clean-release-history.ts](../../scripts/rebuild-clean-release-history.ts)
- [GitHub Docs — Viewing a project's contributors](https://docs.github.com/en/repositories/viewing-activity-and-data-for-your-repository/viewing-a-projects-contributors)
