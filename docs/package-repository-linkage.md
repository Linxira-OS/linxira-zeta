# Package repository linkage and zwork → Zeta migration

This page is the contract between Zeta's own product identity and the external
package repositories that distribute it. The machine-readable form is
[`packaging/package-linkage.json`](../packaging/package-linkage.json); the guard
`scripts/check-package-linkage.ts` keeps it aligned with
`desktop/package.json`, `desktop/electron-builder.yml`, the release job and the
published package metadata.

The manifest is deliberately written from the upstream side. It declares what
this repository builds and publishes; it does **not** claim ownership of
distribution package names. Package repositories normalize upstream assets onto
their own package names, and only a name that repository actually publishes is
authoritative for install and upgrade.

## 1. Repositories

| Repository | Visibility | Role | Current state |
| --- | --- | --- | --- |
| `Linxira-OS/linxira-zeta` | public | Source + GitHub release for the product (`v<version>` tags) | `v1.5.1` published 2026-11-10T13:10:33Z at tag `54b0ffeb658` (18 assets incl. `package-linkage.json`); `v1.5.0` remains as the previous release. Planned 2026-11-12 owner-review asset exception is exact `v1.5.2` only (ADR 0033); GitHub stable assets and npm versions can differ because npm remains on 1.5.1 until a separately authorized npm release. |
| `Linxira-OS/packages` | public | Arch PKGBUILDs for Linxira packages; CI builds, signs and publishes pacman repositories | `[linxira-zeta]` rolling release tag `zeta-repo`, updated 2026-11-10T13:18:15Z with 1.5.1 |
| `Linxira-OS/linxira-packages` | public | Signed `[linxira]` pacman repository database + packages on GitHub Pages | `linxira-catalog 3.6.0-1` and the system stack; **no** `linxira-zeta` |
| `Linxira-OS/linxira-catalog` | public | Compiles/publishes the reviewed software catalog database (`catalog-v2.json`, `catalog-v3.json`) | `VERSION` 3.6.0, tag `v3.6.0`; packaged as `linxira-catalog` |

There are two pacman sections:

```ini
[linxira]
SigLevel = Required DatabaseOptional
Server = https://linxira-os.github.io/linxira-packages/$arch

[linxira-zeta]
SigLevel = Required DatabaseOptional
Server = https://linxira-os.github.io/packages/zeta/$arch
Server = https://github.com/Linxira-OS/packages/releases/download/zeta-repo
```

The component packages are too large for the `[linxira]` Git checkout, so they
live only in `[linxira-zeta]`: package files and the signed index are release
assets under the fixed tag `zeta-repo`, mirrored under the same Pages domain at
`packages/zeta/`. The `linxira-zeta` suite package itself is a few kilobytes.
`linxira-pacman-fetch` rewrites those GitHub URLs through an accelerator and
resumes partial downloads.

GitHub's package registry cannot be listed with the tooling used here
(`read:packages` is not granted), so the package state above is read from the
signed repository indexes and release assets, not from the package API.

## 2. Published packages and versions (2026-11-28)

| Ecosystem | Name | Version | Notes |
| --- | --- | --- | --- |
| pacman / `[linxira-zeta]` | `linxira-zeta` | 1.5.15-1 (`any`) | **dependency-only suite meta**; installs no files (`size = 0`); `depends` `linxira-zeta-c-bin>=1.5.15`, `linxira-zeta-ide>=1.5.15`; `optdepends` `linxira-zeta-terminal`; `Provides zeta-suite`; `Replaces`/`Conflicts` `linxira-zetawork`, `zetabin`, `linxira-zeta-desktop-bin`, `linxira-zeta-editor`; 2,731 B |
| pacman / `[linxira-zeta]` | `linxira-zeta-c-bin` | 1.5.16-2 | `Provides zetacode`, `Conflicts zetacode-bin`; installs `/usr/bin/zetacode`; 188,765,049 B |
| pacman / `[linxira-zeta]` | `linxira-zeta-ide` | 1.5.16-1 | `Provides zetaide`; installs `/usr/bin/zetaide`; 18,700,642 B |
| pacman / `[linxira-zeta]` | `linxira-zetawork` | 1.4.1-1 | **retired**; `Provides zetawork`, installs `/usr/bin/zetawork` |
| pacman / `[linxira-zeta]` | `linxira-zeta` | 1.4.10-1 | **retired zwork desktop (historical)** (TUI + GUI), same package name; its desktop payload is removed by the in-place upgrade to the current suite meta |
| pacman / `[linxira]` | `linxira-catalog` | 3.6.0-1 | catalog DB package (separate product) |
| npm | `@linxiraos/zeta` | 1.5.0 | bin `zetacode` (npm publish follows its own release leg) |
| npm | `@linxiraos/ide` | 1.5.0 | bin `zetaide` |
| npm | `@linxiraos/main` | 1.4.10 | **paused**; bins `zetawork`, `zeta`; does not receive 1.5.x |
| npm | `@linxiraos/main-linux-x64` | 1.4.10 | paused platform leaf |
| npm | `zeta-desktop` | private | desktop shell identity; **not published**, so no npm upgrade path |

> **Terminal 1.5.25 artifacts (MyGo host, not yet published).** The Terminal
> release now ships `linxira-zeta-terminal-linux-x64-<version>.tar.zst` (and a
> zip), plus Windows `linxira-zeta-terminal-win-x64-<version>.zip` and
> `linxira-zeta-terminal-win-x64-<version>.exe` (NSIS). The Linux payload is one
> Go binary, `dist/` and `zetacode`; the pacman package should install it under
> `/opt/linxira-zeta-terminal`, link `/usr/bin/zeta-terminal`, and depend on
> `gtk4` and `webkitgtk-6.0` instead of `fuse2`/AppImage. The external
> `linxira-zeta-terminal` PKGBUILD and the meta dependency switch still land in
> the packages repository; this repository only publishes the artifacts.

> **Next Linux batch (not yet published).** The downstream `linxira-zeta`
> PKGBUILD moves `linxira-zeta-terminal` from `optdepends` to a mandatory
> `depends`, and the Terminal package consumes the `zeta-terminal-v*` Linux
> AppImage plus the stable `.desktop`/PNG assets. The `zeta-stack` job builds
> Terminal as a required component; a missing asset fails the suite build
> instead of silently installing a desktop without a terminal. The ISO desktop
> manifest, offline fetch list, build validation and installed-system validator
> also name Terminal; a new ISO still requires a manual
> `fetch-linxira-packages.sh` + `build-direct-iso.sh` run. Do not mark this
> verified in the published-package table until the signed `zeta-repo` index
> contains the rebuilt suite and terminal packages and a rebuilt ISO passes the
> installed-system checks.

Product identity (`desktop/package.json` + `desktop/electron-builder.yml`):

- npm name `zeta-desktop`, product `Zeta`, appId `com.zeta.desktop`,
  executable `zeta-desktop`;
- release tag `v<version>`; asset basename
  `zeta-desktop-<version>-<os>-<arch>.<ext>`;
- Linux: `zeta-desktop-<v>-linux-x64.tar.gz`,
  `zeta-desktop-<v>-linux-amd64.deb`,
  `zeta-desktop-<v>-linux-x86_64.AppImage`; Windows:
  `zeta-desktop-<v>-win-x64.exe` / `.zip`;
- `SHA256SUMS.txt` covers every other release asset.

The deb's control metadata (verified from the 1.5.0 asset) is
`Package: zeta-desktop`, `Version: 1.5.0`, with no `Conflicts`/`Replaces`.

## 3. How version flow works

1. Each component publishes its own release: Zetacode `v<version>`, zetaide
   `zetaide-v<version>`, Terminal `zeta-terminal-v<version>`. A Terminal
   release finishes by calling `Linxira-OS/packages/.github/workflows/notify-sync.yml`.
2. `Linxira-OS/packages` `auto-bump.yml` runs `scripts/sync-upstream.py` to
   refresh the tracked component PKGBUILDs, then `scripts/sync-zeta-suite.py`
   to derive `linxira-zeta` from the newest component and rewrite its
   exact `depends` pins for c-bin, IDE and Terminal. It opens one `chore(bump)` PR.
   The suite script waits while Terminal is older than the suite floor, so a
   stale Terminal PKGBUILD cannot advance the meta package.
3. Squash-merging the PR triggers `packages.yml`. `zeta-stack` builds all three
   components and the suite, then validates the built suite `.PKGINFO` and the
   Terminal payload paths before signing and uploading the rebuilt packages and
   `linxira-zeta.db` to the `zeta-repo` release.
4. Installed systems see it only if the `[linxira-zeta]` section is configured
   (see §6). The desktop shell itself has no app updater: `desktop/src/update-check.ts`
   maps the gateway answer with `app.plan = "none"`; the runtime updates
   through the bundled service, the bundle through a replacement installer.

## 4. zwork → Zeta desktop migration

Identity mapping (explicit, no guessing):

| Old identity | New identity | Automatic |
| --- | --- | --- |
| zetawork GUI (`/usr/lib/zetawork/zetawork-gui`, `zetawork-gui.exe`) | `zeta-desktop` (npm identity, private) / `linxira-zeta` (pacman) / `zeta-desktop` (deb) | no — package/installer semantics below |
| zetawork TUI (`/usr/bin/zetawork`, `@linxiraos/main` bin `zetawork`) | retired; the CLI is `@linxiraos/zeta` (bin `zetacode`) | no |
| `@linxiraos/main` (paused, 1.4.10) | `@linxiraos/zeta` — **not a rename** | no |

Two legacy products exist and they migrate differently. Never claim an
automatic in-place upgrade where the package name or installer identity differs.

| Platform | From | To | Mechanism | Uninstall needed |
| --- | --- | --- | --- | --- |
| Linux (pacman) | `linxira-zeta` ≤ 1.4.10-1 (zwork TUI/GUI) | `linxira-zeta` ≥ 1.5.0-1 | **in place** — same package name; pacman removes the retired desktop file set and installs the dependency-only suite meta, which carries no files and pins `linxira-zeta-c-bin`/`linxira-zeta-ide` | no |
| Linux (pacman) | `linxira-zetawork` ≤ 1.4.1-1 | `linxira-zeta` ≥ 1.5.0-1 | **replace** — the current package declares `Replaces`/`Conflicts` `linxira-zetawork`; `pacman -Syu` applies it. A bare `pacman -U` does not apply `Replaces`, so remove the old package first on that path | no |
| Linux (deb) | `zeta-desktop` ≤ 1.4.13 | `zeta-desktop` ≥ 1.5.0 | in place (`dpkg -i` / `apt install ./…deb`); no deb existed in the 1.4.10 zwork release | no |
| Linux (AppImage) | `linxira-zeta-*` / `zeta-desktop-*` AppImage | `zeta-desktop-<v>-linux-x86_64.AppImage` | replace the file; no package-manager state | no |
| Windows | zwork per-user NSIS (`%LOCALAPPDATA%\Programs\Linxira Zeta`, `HKCU\Software\LinxiraZeta`, no appId) | electron-builder NSIS (`appId com.zeta.desktop`, `%LOCALAPPDATA%\Programs\Zeta`) | **replace**: uninstall then install; the installers share neither appId nor install directory | **yes** |
| npm | `@linxiraos/main` ≤ 1.4.10 | none | not renamed into `zeta-desktop`; the CLI stays `@linxiraos/zeta` (bin `zetacode`). Uninstall the old workbench launcher | — |

`linxira-zeta` no longer `Provides zetawork`. The current suite package
`Provides zeta-suite`, installs no files, and pins `linxira-zeta-c-bin`,
`linxira-zeta-ide` and `linxira-zeta-terminal` as hard dependencies. The external repository also declares
`Replaces`/`Conflicts` for `zetabin`, `linxira-zeta-desktop-bin` and
`linxira-zeta-editor` to retire the other legacy surfaces. No repository
package depends on the dropped `zetawork` virtual; a third-party package that
does must be updated.

### Package-manager fields

- pacman: same-name upgrade for `linxira-zeta`; `replaces`/`conflicts` include
  `linxira-zetawork`, `zetabin`, `linxira-zeta-desktop-bin` and
  `linxira-zeta-editor`; `Provides zeta-suite`; `depends` on
  `linxira-zeta-c-bin>=1.5.15`, `linxira-zeta-ide>=1.5.15` and
  `linxira-zeta-terminal>=next-terminal-version`; `provides zetawork` dropped.
- deb: `Package: zeta-desktop`, no `replaces`/`conflicts` needed because the
  zwork era shipped no deb.
- The external repository owns these names; the manifest mirrors them but does
  not invent additional aliases.

## 5. Config and data compatibility

`~/.zeta` is the shared configuration root and is **preserved**:

- zwork GUI/CLI read `~/.zeta` (`projects.json`, `serve.json`,
  `agent/web.yml`, `agent/sessions/`, `zetawork.toml`);
- the 1.5.x desktop shell finds the service through `~/.zeta/serve.json` and the
  bundled `zeta` CLI owns the same root (`APP_NAME=zeta`);
- package payloads are the component binaries under `/usr/bin` (`zetacode`,
  `zetaide`) plus license files under `/usr/share/licenses`; the suite meta
  package itself installs nothing and never touches `$HOME`.

Not migrated: the Electron shell's own window/workspace state
(`app.getPath('userData')/workspace-state.json`, `desktop-settings.json`) has no
zwork predecessor and starts fresh; `~/.zeta/zetawork.toml` is left on disk but
not read by the shell.

## 6. Update channel and the existing-install gap

New installs get both pacman sections from the installer
(`linxirapacstrap._enable_target_linxira_repo`) and the download adapter
(`_enable_pacman_fetch`). Installs created before that change do not.

Verified gap: an inspected Linxira OS install with `linxira-zeta 1.4.4-1`
(installed 2026-10-27) has only `[linxira]` in `/etc/pacman.conf` and no
`XferCommand`. `linxira-zeta` is absent from `[linxira]`, so `pacman -Syu`
cannot see the current `[linxira-zeta]` release (1.5.15) on that system until
the `[linxira-zeta]` section is added (or the package is installed explicitly
with `pacman -U`). This is why the manifest marks "every existing 1.4.x
install can discover 1.5.x with pacman -Syu" as **unverified** rather than
claiming a guarantee.

The rolling repository now serves 1.5.15 with 1.5.16 components, so systems
that do have the section upgrade from 1.4.x or 1.5.0 in place; systems without
it still do not.

## 7. Verification status

Verified from live sources (2026-11-28 unless noted):

- `v1.5.1` release (2026-11-10): tag `54b0ffeb658`, published
  2026-11-10T13:10:33Z, desktop tar.gz/deb/AppImage and Windows exe/zip
  assets, `SHA256SUMS.txt`; `package-linkage.json` is attached.
- current `[linxira-zeta]` index: `linxira-zeta` 1.5.15-1 (`any`, 2,731 B,
  sha256 `5752efa6…feddd53`) is a **dependency-only suite meta package**:
  `size = 0`, no payload beyond `.PKGINFO`/`.BUILDINFO`/`.MTREE`, `depends`
  `linxira-zeta-c-bin>=1.5.15` and `linxira-zeta-ide>=1.5.15`,
  `replaces`/`conflict` `linxira-zetawork` (plus `zetabin`,
  `linxira-zeta-desktop-bin`, `linxira-zeta-editor`), `Provides zeta-suite`.
  Components: `linxira-zeta-c-bin` 1.5.16-2 (`Provides zetacode`, payload
  `/usr/bin/zetacode`) and `linxira-zeta-ide` 1.5.16-1 (`Provides zetaide`,
  payload `/usr/bin/zetaide`). The 1.5.1 desktop package is historical.
- legacy identity: published `linxira-zeta-1.4.10-1` `.PKGINFO`
  (`Provides zetawork`, `linxira-zeta`), an installed 1.4.4-1 pacman DB, and the
  retired `linxira-zetawork` 1.4.1-1 PKGBUILD;
- deb control fields (1.5.0), npm versions and `zeta-desktop` absence;
- **the pacman upgrade transaction** exercised by
  `scripts/packaging/verify-linux-upgrade.sh`: published
  `linxira-zeta-1.4.10-1` is installed, then upgraded in place to the current
  suite meta package. The script asserts:

  - installed version equals the target package version;
  - `/usr/bin/zetawork` and `/usr/lib/zetawork` are removed;
  - the suite package owns no files and declares the meta contract above;
  - supplied component packages provide `zetacode`/`zetaide` and carry
    non-empty `/usr/bin/zetacode` and `/usr/bin/zetaide`;
  - `~/.zeta` is byte-identical;
  - a synthetic `linxira-zetawork 1.4.1-1` is replaced through pacman `-Su`.

  The 2026-11-10 run that first exercised the transaction used the then-current
  desktop payload (`1.4.10-1 -> 1.5.0-1 -> 1.5.1-1`, old paths removed, bundled
  kernel 1.5.1). That payload retired with ADR-0100; the current script asserts
  the dependency-only meta contract instead and no longer executes a bundled
  desktop. The retired `linxira-zetawork` package is likewise no longer
  published, so its side uses a synthetic 1.4.1-1 package with the real name,
  version and file.

Unverified (see the manifest `verification.claims`):

- deb (dpkg) and AppImage replacement transactions;
- Windows installer replacement (distinct installer identity, requires
  uninstall);
- automatic repo discovery on pre-2026-10-28 installs (blocked, §6): the
  inspected install has no `[linxira-zeta]` section, so the repository's
  1.5.1 is not discoverable there without a one-time configuration or an
  explicit `pacman -U`.
