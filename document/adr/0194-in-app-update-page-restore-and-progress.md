# 0194. In-app update page owns install progress and restore in TUI and TSP

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Zeta owner (explicit direction: next version should let the start-screen version/arrow perform an in-app update, show download/install progress, and expose restore inside Zeta for both TUI and TSP)
- **Links:** [ADR-0177](0177-opencode-start-screen-resume-metrics-and-session-tabs.md), [ADR-0193](0193-npm-scope-migration-to-linxira-at-2-0.md), [start screen](../../packages/coding-agent/src/ui/start-screen/start-screen.tsx), [welcome update state](../../packages/coding-agent/src/ui/welcome/welcome.tsx), [auto-update worker](../../packages/coding-agent/src/cli/auto-update.ts), [update CLI](../../packages/coding-agent/src/cli/update-cli.ts), [TSP host](../../terminal/frontend/app/view/term/tsp/)

## Context

Zeta already has the core self-update machinery:

- `zetacode update` checks the configured channel and installs through the
  binary build service, bun, npm, Homebrew, mise, or Nix.
- `runAutoUpdate` starts a detached worker and follows one JSON status file
  under `~/.zeta/update/`.
- The start screen's version line is clickable, can start an install, and
  `VersionUpdate` already exposes `available`, `updating` with a fraction,
  `ready`, and `failed`.
- TSP renders the same TUI start screen and forwards its click actions.

What is missing is the product surface. The current progress is a percentage
on one line; there are no byte counts, speed, explicit download/verify/install
stages, logs, or a user-facing restore. A binary update creates a temporary
backup and deletes it after success; a package-manager update records no
previous version at all. The CLI can appear stuck at `Updating via npm...`
because package-manager work has no byte progress to report.

The owner wants the version line and its white arrow to open an update page
inside Zeta, with the update running in-app, a real progress bar, and a restore
action. The same experience must work in plain TUI and when the TUI is hosted
through TSP. This is the next visible product batch, before the Go 2.0 reset.

## Decision

1. **One canonical update page in the TUI tree.** Build a full-screen
   `zeta.update` page/overlay with states for checking, available, downloading,
   verifying, installing, ready, failed, current, and restoring. TSP renders
   the same TUI page through its existing surface/action path. The first slice
   does not add a second HTML-only update implementation or a parallel native
   TSP page.
2. **Start screen is an entry point, not a progress line only.** Clicking the
   version line or arrow opens the page. When an update is already offered, the
   page opens on its install confirmation/primary action; an explicit second
   activation starts it. When no update is offered, the page checks the
   configured channel. The existing automatic startup check still feeds the
   page state.
3. **One update coordinator.** Extend the existing detached worker and status
   file rather than creating a second installer. The page subscribes to the
   same update state; repeated clicks and a CLI update in another terminal
   share the install lock and never start two installers.
4. **Progress is honest and phase-aware.** The status model carries:
   - phase: `checking`, `available`, `downloading`, `verifying`, `installing`,
     `ready`, `failed`, `current`, `restoring`;
   - version, received bytes, total bytes, transfer speed, elapsed/ETA when
     known;
   - install method and a human-readable step detail;
   - previous version and restore-point availability;
   - error text and a log path.
   Download phases show bytes and a determinate bar. Binary verification and
   package-manager installs show a stepwise/indeterminate bar when the manager
   cannot report bytes; never invent a percentage. A failed or unsupported
   manager reports the exact command or recovery hint.
5. **Restore keeps one verified previous install.** After a successful update,
   retain one restore point:
   - binary installs keep the verified previous launcher/binary in a bounded
     `~/.zeta/update/restore/` location instead of deleting the only backup;
   - bun/npm installs record the previous package spec and manager and restore
     by installing that exact pinned version through the same manager;
   - Homebrew/mise/Nix show their own restore command or an explicit
     unsupported state; they are never faked.
   Restore is an explicit confirmed action, verified by reporting the version
   on PATH, and requires a restart/relaunch. No arbitrary version or URL is
   accepted from the UI.
6. **Integrity and safety stay in the existing update layer.** Current channel
   and release selection, size/SHA-256 checks, binary signature/verification,
   install lock, and unsupported-install detection remain authoritative. The
   page only requests check/install/restore; it does not download or execute
   arbitrary URLs. Status/log files use the existing update-state directory and
   permissions and contain no credentials.
7. **No silent restart.** Installing an update or restoring a previous version
   shows “ready — restart to apply” and an explicit restart/relaunch action
   where the host supports it. The current process never kills an active
   session silently. A user can continue working and apply it next launch.
8. **TSP parity uses existing actions.** The start-screen `START_VERSION_ACTION`
   and update page controls flow through the existing TUI action routing that
   TSP already hosts. If a TSP host cannot render a new state, it falls back to
   the textual status line rather than showing a dead control.
9. **CLI remains the fallback.** `zetacode update`, `--check`, channel
   selection, print mode, ACP, and headless runs keep their existing behavior.
   The in-app page is additive; it does not introduce a second update protocol.
10. **Coverage and documentation are part of the batch.** Add tests for status
    schema/backward compatibility, progress mapping, duplicate-install
    suppression, restore planning for binary and package-manager installs,
    rollback, TUI state/actions, and TSP action/render parity. Update the CLI
    reference and a user-facing update page in `docs/`.

## Consequences

- The existing detached worker and `VersionUpdate` model are extended, not
  replaced. The first implementation can reuse `auto-update.json`, but the
  schema grows and needs a versioned migration (old readers must ignore unknown
  fields; new readers tolerate old missing fields).
- A binary restore point costs one bounded copy of the previous launcher. The
  2.0 Go line may have a different updater and must not inherit this storage
  contract blindly.
- Package-manager restores are best-effort and constrained by the manager. The
  UI must distinguish “cannot self-restore” from “restore failed”.
- The update page is unavailable in headless modes; CLI output remains the
  fallback and is never silently replaced.
- TSP gets the same page through the TUI surface. A native TSP-only design is
  deferred; it would need separate wire/renderer work and is not required for
  the first acceptance.
- The page must not block the session while downloading. Install/verify work
  stays in the worker; the UI is a subscriber. Restart remains explicit.

## Alternatives

- **Keep the one-line percentage and CLI only:** rejected by the owner; it does
  not show download size, install stages, logs, or restore.
- **Implement a separate TSP HTML update page:** rejected for this batch; it
  doubles the state/control implementation and bypasses the existing TUI action
  surface. Revisit only if native TSP requires it.
- **Keep the binary backup deletion after success:** rejected; there is then no
  restore point.
- **Restore by downloading an arbitrary previous URL:** rejected; integrity,
  provenance, and the release channel must remain authoritative.
- **Auto-restart after install:** rejected; it can kill a live session and
  makes failures unrecoverable. Show ready/restart explicitly.
- **Implement this inside the Go 2.0 reset instead:** rejected by the owner;
  the current TUI/TSP product needs it next version, and the Go line may use a
  different updater.

## Open points

- Exact semver/vehicle for the first batch is chosen by the owner; this ADR
  targets the next visible 1.x update batch, not 2.0.
- Whether the update page is a full-screen page or a large centered overlay is
  a presentation choice; both must preserve the existing composer/session.
- Exact retention count beyond one previous version, and cleanup age for
  restore points, are implementation details bounded by disk and release
  safety.
- Native package-manager output varies; the page must show phases and logs
  rather than promise byte-level progress where the manager cannot provide it.

## Links

- [Start screen](../../packages/coding-agent/src/ui/start-screen/start-screen.tsx)
- [Welcome update state](../../packages/coding-agent/src/ui/welcome/welcome.tsx)
- [Auto-update worker](../../packages/coding-agent/src/cli/auto-update.ts)
- [Update CLI and progress](../../packages/coding-agent/src/cli/update-cli.ts)
- [TSP host](../../terminal/frontend/app/view/term/tsp/)
- [ADR-0193](0193-npm-scope-migration-to-linxira-at-2-0.md)
- [CLI reference](../../docs/cli-reference.md)
