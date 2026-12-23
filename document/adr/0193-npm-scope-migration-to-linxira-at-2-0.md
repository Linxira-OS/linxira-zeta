# 0193. NPM package scope moves to `@linxira` at 2.0; `@linxiraos` remains a reserved legacy scope

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Zeta owner (explicit instruction: drop the OS-bound organization identity; use the newly created `linxira` organization for 2.0; reserve the product name against squatting)
- **Links:** [Renaming an npm organization](https://docs.npmjs.com/renaming-an-organization), [Transferring a scoped package](https://docs.npmjs.com/transferring-a-package-from-a-user-account-to-another-user-account), [npm organization `linxira`](https://www.npmjs.com/settings/linxira/packages), [ADR-0192](0192-gemini-native-wire-format-at-auth-gateway.md), [release policy](../release.md), [package linkage](../../scripts/check-release-chain.test.ts)

## Context

The GitHub repository identity has moved from `Linxira-OS/linxira-zeta` to
`Linxira/linxira-zeta`. NPM trusted-publisher entries store the repository slug,
so all package trust relationships had to be recreated against the new GitHub
identity. That repair is complete for the current release line.

The owner now wants the **npm organization identity** to stop carrying `OS`.
The product is not permanently tied to the Linux/OS distribution: Zeta must be
able to ship even if a particular OS line does not continue. The npm scope
therefore should follow the product name, not the OS line.

NPM does not allow an organization to be renamed from the website or CLI. A
scoped package also cannot be transferred to another organization because its
scope is the organization name. The only supported route is a new organization,
new package names in the new scope, and a controlled migration. The owner has
created the npm organization `linxira` (currently with zero packages), on the
same npm account as `linxiraos`, and wants the new name reserved before public
promotion.

The owner also expects the 2.0 implementation to be written in Go. That line is
intended to start with a fresh npm package history rather than continue the
1.5.x semver line: the first Go packages may publish as `0.1.0`, with the
product label 2.0 mapped separately. This is a planned reset, not a rename of
the existing packages.

## Decision

1. **2.0 uses `@linxira/*`.** The next major product line publishes packages
   under the new npm organization `linxira`, for example `@linxira/zeta`,
   `@linxira/pi-ai`, and `@linxira/pi-natives-linux-x64`. The CLI binary names
   (`zeta`, `zetacode`) do not change. **Keep the upstream-shaped `pi-*` package
   tails** (`pi-ai`, `pi-utils`, `pi-wire`, `pi-catalog`, `pi-tui`, `pi-natives`,
   and their leaves); the scope migration removes `linxiraos`, not the `pi`
   identity. Product-name tails (`zeta`, `zeta-schema`, `zeta-compact`, `ide`,
   `editor`) keep their existing names under the new scope.
2. **1.x stays on `@linxiraos/*`.** Finish the current 1.5/1.6 line on the
   existing scope. Do not rename repository workspaces or publish a second
   scope in the same release train before the 2.0 migration plan is approved.
3. **The new scope is reserved now.** The owner-created `linxira` organization
   is the canonical future scope. It must not be deleted, transferred, or left
   unclaimed between now and 2.0. Creating the organization is the squatting
   protection; packages are added when the 2.0 migration starts.
4. **The old scope is retained as legacy.** `@linxiraos` remains available for
   existing installs and the final 1.x packages. It must not be deleted or
   handed to another owner. After the Go 2.0 packages are live, old packages
   receive a deprecation message pointing at the new names; they are not
   unpublished as part of the migration.
5. **Do not mark old packages deprecated now.** The current `@linxiraos`
   packages include paused, renamed, retired, and orphaned entries, but the
   replacement Go line does not exist yet. No `npm deprecate` call is made in
   this batch. The deprecation pass belongs to the 2.0 migration, after the new
   packages can be installed. Until then the old packages stay installable
   without new public deprecation metadata.
6. **The Go line may reset npm versions to `0.1.0`.** The first `@linxira/*`
   release may start at `0.1.0` rather than `1.5.x` or `2.0.0`; the npm semver
   line and the product “2.0” label are separate mappings. The 2.0
   implementation plan must state the exact first published version, whether
   every package starts there, and how `zeta update` maps product versions to
   package versions.
7. **Migration is a 2.0 implementation slice, not an npm-org rename.** It must
   enumerate and update package names, workspace dependencies, source imports,
   native leaf `optionalDependencies`, package-linkage and release checks,
   update/upgrade paths, docs, and install instructions. The implementation plan
   must include a first-publish bootstrap for each new package, the deferred
   1.x deprecation messages, and trusted publisher entries for
   `Linxira/linxira-zeta` with the correct workflow file.
8. **Trusted publishing remains the only npm publish credential.** The new
   scope is configured with GitHub OIDC trusted publishers. No long-lived npm
   token is added to the repository or release workflow.

## Consequences

- Public npm names become OS-free in 2.0 without breaking 1.x installations.
- The old and new scopes coexist during the migration. After the Go 2.0 packages
  exist, users see a deprecation message on old packages and can move to the new
  names deliberately.
- Until 2.0, stale `@linxiraos` packages stay installable and unmarked. This is
  accepted to avoid pointing users at packages that do not exist yet; it also
  means the old scope has no new warning metadata during that window.
- A 0.1.0 npm start for the Go line is lower than the current 1.5.x semver.
  `zeta update` must not treat 0.1.0 as an automatic downgrade/update for 1.5
  users; the first Go release needs an explicit migration path, not a normal
  semver bump.
- The 2.0 release has a larger package-manager migration surface: every
  `@linxiraos/*` dependency and import must move, and native leaf packages must
  be republished under the new scope before the new core package can install
  them.
- Keeping `@linxiraos` reserved prevents a third party from claiming the old
  scope and impersonating existing packages. Deleting it is a supply-chain risk,
  not a cleanup.
- `zeta update` and any package-name-derived update logic must be updated with
  the scope migration; a package rename can otherwise strand existing users.
- The decision does not rename the GitHub repository again; npm scope and
  GitHub repository identity are separate contracts.
- The deferred 1.x deprecation pass is not optional forever: the 2.0 plan must
  name the exact packages, messages, and timing once the Go packages are live.

## Alternatives

- **Rename the npm organization in place:** not supported by npm; rejected.
- **Transfer existing `@linxiraos/*` packages to `@linxira`:** not supported for
  scoped packages; the scope is the owner name. Rejected as impossible.
- **Migrate immediately in the 1.5 line:** rejected; it would break the current
  release train, all existing installs, and the just-repaired trusted-publisher
  setup.
- **Mark all stale packages deprecated now:** rejected by the owner for this
  batch; the replacement Go packages do not exist yet, and the cleanup belongs
  to the 2.0 migration.
- **Keep `@linxiraos` forever:** rejected by the owner’s product-naming decision;
  the OS-bound name is not the long-term product identity.
- **Delete the old organization after 2.0:** rejected; it frees the scope for
  squatting and breaks old installs. Keep it reserved and deprecated.

## Links

- [npm organization rename policy](https://docs.npmjs.com/renaming-an-organization)
- [scoped package transfer policy](https://docs.npmjs.com/transferring-a-package-from-a-user-account-to-another-user-account)
- [npm organization `linxira`](https://www.npmjs.com/settings/linxira/packages)
- [Current gateway/format ADR](0192-gemini-native-wire-format-at-auth-gateway.md)
- [Release policy](../release.md)
- [Package linkage check](../../scripts/check-release-chain.test.ts)
