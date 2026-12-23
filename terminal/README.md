<!-- Zeta modification; see terminal/ZETA-MODIFICATIONS.md. -->
<!-- Zeta fork notice: read ZETA-FORK.md. Report all Zeta-specific issues to Zeta
maintainers first; do not open upstream issues, PRs, or security reports for this fork. -->

<p align="center">
  <a href="https://linxira-os.github.io/zh/">
    <img alt="Zeta Terminal" src="./assets/zeta/zeta-terminal-256.png" width="160">
  </a>
</p>

# Zeta Terminal

<div align="center">

[English](README.md) | [繁體中文](README.zh-TW.md)

</div>

Zeta Terminal is the first-party terminal of the Zeta project, forked from
[Wave Terminal](https://github.com/wavetermdev/waveterm) under Apache-2.0. It is
built as part of the Zeta product family, not as a separate upstream product.

**Status: OFFICIAL/IMPLEMENTED.** Zeta Terminal is one of the three product
surfaces, not an experiment. Its product host since 1.5.25 is MyGo; Electron is
the rollback reference and is not packaged. The native TSP surface is still
**OFFICIAL/PARTIAL** and opt-in; the TUI remains the default. Canonical status:
[Product status](../rep-docs/product.md#product-status); host decision:
[ADR-0124](../document/adr/0124-terminal-1-5-25-mygo-host.md).

**Current platform scope: Linux and Windows.** macOS is not built or released in
this phase; the target may return later. Linux x64 and Windows x64 are the default
builds; arm64 is manual/nightly.

## What is different in this fork

- **Short user guide:** [English](mygo-trial/guide/user-guide.md) · [简体中文](mygo-trial/guide/user-guide.zh-CN.md). The native host embeds the same guide behind `F1` and the sidebar Help block, and packaged builds carry it under `docs/`.
- Zeta branding, logo, icons, About window, and documentation links.
- Built-in Wave cloud AI is removed; the agent surface is Zeta Code over ACP,
  with an optional TSP page on the right. The ACP panel keeps the former
  right-side slot.
- Nushell is the recommended cross-platform default shell. Bash and Fish remain
  the common Linux choices. PowerShell 7+ is supported on Windows; Windows
  PowerShell 5.1 and `cmd.exe` are explicitly unsupported.
- Per-window shell selection and shell/CWD tracking are on the roadmap. The
  current `term:localshellpath` remains the low-level override.
- Chinese localization is being introduced through a typed i18n catalogue; the
  settings surface is being reorganized from raw config files into usable pages.

See [ZETA-FORK.md](./ZETA-FORK.md) for provenance and the detailed change log,
and [ZETA-MODIFICATIONS.md](./ZETA-MODIFICATIONS.md) for the broad modification
areas and the one-line per-file notice policy.
Product status is canonical in
[`rep-docs/product.md`](../rep-docs/product.md#product-status); Work Studio and
the Electron desktop are **RETIRED**
([ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)),
not alternative Terminal shells.

## Build

```sh
# Linux / Windows, from this directory
go build ./cmd/wsh
task build
```

Build prerequisites and packaging details are in [BUILD.md](./BUILD.md). Zeta
Terminal is not a member of the root Zeta workspace and does not participate in
the root release or npm publish flows.

### MyGo host (1.5.25 default)

Since 1.5.25 the product host is the [MyGo host](mygo-trial/README.md): one Go
binary that talks to `wavesrv` through a private loopback bridge. Since
ADR-0160 its default UI is the native Go/MyGo shell; the React renderer remains
for the legacy `-legacy-webview` path and web content only. It carries no
Chromium. Electron remains in the tree as the rollback reference and is not
packaged.

Release payloads are built by `scripts/package-terminal-mygo.ts`. Windows and
Linux default to a **full** family bundle containing the MyGo host, the
matching `zetacode` CLI and the matching `zetaide` binary beside the host
(Windows zip + NSIS; Linux zip + tar.zst), with `dist/bin` filtered to the
target platform only (no cross-platform `wavesrv`/`wsh` and no Electron-only
`dist/main`/`dist/preload`). Linux also ships a **pure** Terminal-only package
(`linxira-zeta-terminal-linux-x64-<version>-pure.zip` and `.tar.zst`) without
`zetacode`/`zetaide`; Windows pure builds are zip-only. Full archives keep the
`linxira-zeta-terminal-<platform>-<version>` names and pure adds `-pure`.
Arch/system-package consumers can choose the full duplicate-carry bundle or
the pure archive paired with system `zetacode`/`zetaide` packages. Web blocks
open managed Terminal windows. File previews hand text and Markdown to
`zetaide`; PDF, Office files and images open in the system browser. There is no
in-app Chromium and no in-app Office viewer. MyGo remains beta software, and
the updater stays disabled (`ZETA_UPDATER_DISABLED`) as in the Electron line.

## Shell support

| Platform | Recommended | Also supported | Not supported |
|---|---|---|---|
| Linux | Nushell | Bash, Zsh, Fish | — |
| Windows | Nushell | PowerShell 7+ (`pwsh.exe`), WSL, Git Bash | Windows PowerShell 5.1, `cmd.exe` |

PowerShell 7 is detected as `pwsh.exe` and must report major version 7 or newer.
If it is missing, Zeta Terminal prompts for Nushell instead of falling back to
the legacy Windows shell.

## Links

- Zeta website — https://linxira-os.github.io/zh/
- Brand assets — https://linxira-os.github.io/zh/docs/brand-assets/
- Zeta repository — https://github.com/Linxira-OS/linxira-zeta
- This fork — https://github.com/Linxira-OS/linxira-zeta/tree/main/terminal

## License and attribution

Zeta Terminal is licensed under Apache-2.0. The original Wave Terminal copyright,
license, and NOTICE are preserved in [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
Third-party acknowledgements remain in [ACKNOWLEDGEMENTS.md](./ACKNOWLEDGEMENTS.md).

Wave Terminal is Copyright Command Line Inc. Zeta-specific changes are Copyright
Linxira OS contributors.
