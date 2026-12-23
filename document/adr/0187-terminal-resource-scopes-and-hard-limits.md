# 0187. Terminal resource scopes: honest per-terminal hard limits where the OS supports them

- **Status:** Accepted
- **Date:** 2026-12-22
- **Deciders:** Zeta owner (Terminal resource-panel and hard-limit request, 2026-12-22); technical contract recorded by the implementation owner
- **Links:** [ADR-0160](0160-terminal-native-go-ui.md), [Terminal native shell](0185-terminal-native-shell-chrome-windows-tray-settings-performance.md), [Terminal shell IA](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [Terminal guide](../../terminal/mygo-trial/guide/user-guide.md)

## Context

The native Terminal host already samples the whole machine through
`native/sysmon` and renders a Resource Manager block, but a tab only knows its
blocks. It has no live terminal process identity, so it cannot attribute CPU
or memory to a tab, and it cannot cap a terminal process tree.

The owner wants, from a big tab or a pane tab, a hover panel showing the
terminal process tree's CPU and memory, plus a way to cap that terminal to a
number of CPUs and a fixed amount of memory. **2026-12-23 update:** the hover
panel uses an opaque theme overlay surface while MyGo translucency is disabled. "Physical" caps must not be
presented where the OS has no hard-cap mechanism.

## Decision

1. **One resource scope per local terminal block.** A scope is created from the
   shell process and owns the shell's descendants. The tab hover panel
   aggregates every terminal scope in that tab; limits are applied to one
   terminal block, identified in the panel and persisted in that block.
2. **Limits are block metadata.** `term:cpuquota` is a non-negative number of
   CPU cores (`0` means unlimited); `term:memlimitmb` is a non-negative integer
   megabyte cap (`0` means unlimited). Both are optional. They are read at
   shell start and can be changed at runtime only where the platform permits.
3. **Linux:** use a `systemd-run --user --scope` unit for a local shell when a
   limit is set, with `CPUQuota=N00%`, `MemoryMax=<bytes>` and
   `MemorySwapMax=0`. A later change is applied with `systemctl --user
   set-property`. If user systemd is unavailable, the terminal still runs but
   the scope reports `unsupported`; limits are never silently treated as
   enforced.
4. **Windows:** use a Job Object per limited terminal, with job/process memory
   limits, hard CPU-rate control, and kill-on-job-close. A later change is
   applied to the existing job. If assignment fails, the request fails and the
   UI reports the error; it does not claim a cap.
5. **macOS and non-local connections:** hard CPU/memory caps are unsupported.
   Read-only attribution may still work. The UI must disable Apply and show
   the platform/connection reason. WSL and SSH are not local Windows/Linux
   scopes.
6. **Runtime status is the contract.** The backend exposes, through the
   existing `block.GetControllerStatus` service and `controllerstatus` events,
   the shell pid, resource mode, current caps and an error string. The native
   host uses those fields to attribute sysmon process rows and to render
   capability state. A missing/unsupported scope is explicit, not zero.
7. **No privilege escalation.** Scope creation and updates run as the current
   user. Failures are returned; no sudo/UAC prompt, no silent fallback to an
   unenforced value, and limits are not a security sandbox or a promise against
   privileged processes.
8. **Draft UI values are not limits.** Typing a number only changes the draft.
   Only Apply calls `block.SetResourceLimits`; the resulting status, not the
   draft, is authoritative. Linux changes that require a new scope return a
   restart-required result, which the UI can surface and the user can act on.
9. **Scope release.** Closing/destroying the terminal releases the job/cgroup
   handle; Windows kill-on-close prevents orphaned constrained processes.
   Limits never outlive the block silently.

## Consequences

- The hover panel can show trustworthy per-tab attribution once the controller
  status carries the shell pid; it uses the existing sysmon sampler instead of
  inventing a second stats backend.
- Linux gains hard limits only with user systemd; non-systemd Linux is
  read-only. This is an honest platform boundary, not a silent best effort.
- Windows gets live hard caps and live updates. macOS gets read-only attribution
  and no Apply.
- Existing terminals without limits keep their current launch path.
- The new RPC/data fields are additive and optional. Existing block metadata
  and snapshots remain readable; a missing limit means unlimited.
- Testing must cover unsupported platforms, invalid limits, assignment
  failure, scope release, dynamic update, and stale pid rejection.

## Alternatives

- **Treat `ulimit`/`nice` as a hard cap** — rejected: they do not cap CPU
  percentage or aggregate memory across descendants.
- **Always wrap every Linux shell in systemd** — rejected: it adds a hard
  dependency to terminals that never requested limits and changes shell
  startup behavior.
- **Pretend macOS has cgroups** — rejected: the UI would promise enforcement
  the OS cannot provide.
- **Limit only the shell process** — rejected: children would escape the cap
  and the panel would misreport the tab.

## Links

- [ADR-0160](0160-terminal-native-go-ui.md), [ADR-0185](0185-terminal-native-shell-chrome-windows-tray-settings-performance.md), [ADR-0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md)
- [Native sysmon sampler](../../terminal/mygo-trial/native/sysmon)
- [Terminal shell controller](../../terminal/pkg/blockcontroller/shellcontroller.go)
- [Terminal native host](../../terminal/mygo-trial)
