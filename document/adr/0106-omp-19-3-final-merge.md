# 0106. Merge OMP 19.3 as the final whole-tree sync

- **Status:** Accepted
- **Date:** 2026-11-29
- **Deciders:** Zeta owner
- **Links:** [Upstream backports](../upstream-manual-implementations.md), [OMP 19.3 merge](https://github.com/Linxira-OS/linxira-zeta/commit/164e78b593)

## Context

ADR-0103 froze the runtime baseline at OMP 19.2 and replaced whole-tree syncs with PR-level backports. The owner subsequently authorized one final whole-tree integration of OMP 19.3 so Zeta can adopt the upstream Google Gemini Interactions provider, Google API-key login, and the intervening runtime/API fixes without maintaining a growing compatibility fork.

## Decision

Zeta `main` integrates OMP `v19.3.0` as a real, two-stage merge (`v19.2.1` then `v19.3.0`). The resulting tree is the Zeta product surface: Zeta-owned extensions, branding, Team/IM, settings, TSP, and terminal behavior remain authoritative. After this integration, ADR-0103's PR-level backport rule applies again; `omp-upstream/main` is not a merge source and no further whole-tree sync is planned.

The merge preserves the upstream tag ancestry (`git merge-base --is-ancestor v19.3.0 HEAD`) and keeps the release version line at 1.5.x.

## Consequences

- Zeta carries OMP 19.3 runtime/provider behavior, including Gemini Interactions.
- Future upstream fixes arrive only as scoped, traceable backports.
- Zeta-owned compatibility shims retained during the migration must be removed or narrowed as the corresponding product surfaces are revalidated.
- The release source commit must pass the normal CI and release-scope gates before tagging.

## Alternatives

- Remain on 19.2 and port Google changes piecemeal: rejected because the owner requested the final whole-tree integration and the provider changes are coupled across `pi-ai`, catalog, and coding-agent.
- Track `omp-upstream/main`: rejected by ADR-0103 and by the need for reproducible release tags.

## Links

- [OMP 19.3 release tag](https://github.com/can1357/oh-my-pi/releases/tag/v19.3.0)
- [Upstream sync policy](../upstream-sync.md)
