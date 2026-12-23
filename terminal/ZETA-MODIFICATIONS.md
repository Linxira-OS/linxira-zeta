# Zeta Terminal modifications: overview and notice policy

This file describes **what kind of changes Zeta makes** to the Wave Terminal
snapshot. It is a human-readable overview, not a per-file changelog. The
authoritative file-by-file history remains in
[`ZETA-FORK.md`](./ZETA-FORK.md).

> This document records engineering practice, not legal advice. The Apache-2.0
> text in [`LICENSE`](./LICENSE) controls.

## Why a broad overview is not enough by itself

Apache License 2.0, section 4(b), says a redistributor must cause **any modified
files** to carry prominent notices stating that the files were changed. A
single project-level changelog describes the change but does not literally put
a notice in each modified source file.

The practical compromise is:

1. **One broad description** — this file and `ZETA-FORK.md` explain the change
   areas without writing an essay per file.
2. **One-line per-file marker** — every modified upstream source/configuration
   file carries a short marker near its existing copyright/SPDX header, for
   example:
   - Go/C/TypeScript: `// Zeta modification: 2026-12-22; see terminal/ZETA-MODIFICATIONS.md.`
   - Markdown/HTML: `<!-- Zeta modification: ... -->`
   - Shell/YAML: `# Zeta modification: ...`
   The marker does not need to repeat the detailed description.
3. **License/NOTICE preservation** — `LICENSE` and the upstream `NOTICE` stay
   verbatim and are included in source and packaged distributions.
4. **Zeta-only files** — files that do not derive from Wave use
   `SPDX-License-Identifier: Apache-2.0` and Zeta copyright/attribution; they do
   not need a Wave modification notice.
5. **Generated/binary assets** — generated assets are regenerated from their
   source; binary images/fonts/archives do not carry comments. Their generating
   files and the overview carry the change record.

## Change areas

The fork keeps Wave's Go runtime substantially in place, while replacing its
product shell and adapting the runtime for Zeta.

### Product identity and packaging

- Zeta Terminal name, logo, icons, About/Help links, package identifiers,
  desktop entry, installer metadata, artifact names and the independent
  `zeta-terminal-v*` release line.
- Local data/config/cache paths use `zeta-terminal` rather than Wave names.
- Electron remains in tree only as a rollback reference; the packaged host is
  the MyGo native host. Full family builds bundle matching `zetacode`/`zetaide`;
  pure builds do not.

### Host and architecture

- Native Go/MyGo shell in `mygo-trial/native`: workspaces, tabs, panes, terminal
  blocks, TSP surfaces, settings, previews, browser surfaces and native windows.
- The existing Wave-derived `wavesrv`/`wsh`, block controller, PTY, file store,
  workspace store and RPC backend remain the container/runtime layer.
- Private loopback bridge, single-instance profile ownership, multi-window
  backend bindings and tear-out behavior are Zeta-owned.

### Terminal and PTY behavior

- Nushell recommended; Bash/Zsh/Fish supported on Linux; PowerShell 7+ and
  Git Bash on Windows; Windows PowerShell 5.1 and `cmd.exe` rejected.
- Shell/CWD tracking (OSC 7), shell integrations, TSP handshake and ConPTY
  framing, terminal keybindings, copy-on-select, scrollback/theme settings and
  durable-session control.
- Pane ownership moved to Pane blocks with sub-block tabs; layout migration,
  splits, tab tear-out and focus semantics are Zeta changes.

### Agent and TSP surface

- Wave cloud AI, provider backends and the Wave AI panel are removed; the agent
  surface is Zeta Code over ACP and TSP.
- Zeta owns the open TSP host/renderer contract and its native renderer. TSP
  wire additions are published through the Zeta SDK fork and `packages/wire`.
- ACP panel lifecycle, agent settings, shell integration and TSP input/focus
  behavior are adapted for Zeta.

### Native shell UI

- Zeta window chrome, right widget rail, workspace menus, tabs and pane tabs,
  split controls, command palette, terminal search, notifications, settings and
  help/about.
- Native System Info / Resource Manager, sysinfo samplers, browser surfaces,
  preview handoff and performance views. The resource-scope panel and hard
  CPU/memory limits follow ADR-0187.
- Built-in Notes, Notebook, Kanban, Canvas and read-only Database document views
  follow ADR-0188. Their documents are block-local and bounded.

### Backend settings, RPC and security boundaries

- Zeta-specific settings keys, shell policy, telemetry disabled at the package
  boundary, data paths, ACP/agent service behavior, resource-scope status and
  controller RPCs.
- Existing WSH/RPC, auth-key and loopback boundaries remain; Zeta additions do
  not add a remote admin surface or privilege escalation.

### Branding, localization and docs

- Zeta branding and links; typed EN/zh-CN i18n catalogues (frontend and native
  shell).
- `docs/` runtime pages and the bilingual Terminal user guide are Zeta content;
  the upstream `NOTICE` and third-party acknowledgements stay intact.

### CI, tests and release

- Zeta Terminal CI, MyGo pin preflight, packaging validation and host tests.
- The Terminal release line remains dormant under ADR-0163; Zetacode releases
  do not publish Terminal assets.

## Audit status (2026-12-22)

Against the imported Wave snapshot commit
`9f1c9670d407be3b93cf090319a63ef30bf54d0e`:

- upstream tree: 1,332 files;
- locally unchanged: 793;
- locally changed: 206;
- absent locally: 86 (removed or not imported).

On 2026-12-22 the one-line marker was added mechanically to 192 changed
text/source/configuration files. The remaining changed entries are binary
assets (which carry no comments), JSON manifests (which cannot carry comments),
or files whose change is described here and in `ZETA-FORK.md`. Adding markers
is a mechanical compliance pass, not a request to write 206 explanations. The
detailed history stays in `ZETA-FORK.md`; this file stays broad.

## Related

- [Wave fork provenance and modification log](./ZETA-FORK.md)
- [Apache-2.0 license](./LICENSE)
- [Upstream NOTICE](./NOTICE)
- [Third-party acknowledgements](./ACKNOWLEDGEMENTS.md)
- [Terminal README](./README.md)
