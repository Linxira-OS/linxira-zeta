# 0130. TSP transport is shell-independent; Nushell is a distro default

- **Status:** Accepted
- **Date:** 2026-12-11
- **Deciders:** Zeta owner
- **Links:** [0105](0105-tsp-open-implementation.md), [0116](0116-tsp-zeta-host-not-tern-parity.md), [TSP acceptance](../tsp-acceptance.md), [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts), [shell launch](../../terminal/pkg/shellexec/shellexec.go)

## Context

TSP travels as bytes over the guest PTY. A pane shell is a process launcher and
an interactive command environment; it is not part of the TSP wire and must not
be required to relay, buffer, transcode, or preserve guest output. A shell that
wraps a native child can still lose that child's output before it reaches
`TspHost`; the failure is then in the launch/PTY path, not in the protocol.

Two facts were conflated in the first Windows acceptance report:

- Nushell is installed on this host (`nu 0.116.1`) and is found by
  `exec.LookPath`. The acceptance harness explicitly passed a pane shell through
  `term:localshellpath`; its PowerShell 7 run was therefore an explicit-shell
  case, not evidence that Nushell was missing or that PowerShell is the default.
- With PowerShell 7 as the explicit pane shell, native child output was lost
  (`node --version` as well as the TSP guest), while Git Bash preserved it. That
  is a real shell-wrapper/PTY case, but it is not a reason to make TSP depend on
  PowerShell-specific behavior or to change the Windows default to mask it.

Nushell is the default shell for our own Linxira Linux distribution because it
gives users a richer shell-level visual and functional experience consistent
with Zeta. That is a distribution/default-UX decision, not a TSP product
dependency. Zeta Terminal may select Nushell on Windows when present, and
PowerShell 7 otherwise; neither choice defines the protocol contract.

## Decision

1. **TSP is shell-independent.** For an Agent/TSP block, the guest executable is
   launched directly under the PTY with the TSP environment and cwd; it is not
   wrapped in `<shell> -c <guest>`. The shell is not in the TSP byte path.
2. **Shells remain supported for command blocks.** Nushell, PowerShell 7, Git
   Bash, fish and zsh must not break TSP when they are the pane shell; their
   startup files must preserve the terminal environment contract.
3. **Nushell's default status is distro UX, not protocol coupling.** Losing
   Nushell must not make TSP unavailable, and having Nushell must not be used as
   evidence that other shells work.
4. **The host accepts any TSP hello.** `app` is guest metadata, not an allowlist.
   A guest that emits a valid `q:hello` is answered; a guest that never emits TSP
   (for example OMP 18.0.3) remains an ANSI guest, not a recognized TSP guest.
5. **A shell-wrapper failure is classified as a launcher/PTY bug.** Do not patch
   each shell with special cases or change the default shell to hide it.

## Consequences

- Agent blocks need a direct-spawn path that preserves PTY, environment, cwd,
  focus, resize, close and exit semantics.
- Acceptance must record a shell matrix, not a single "default shell" result:
  Nushell, PowerShell 7, Git Bash, fish/zsh, plus a generic TSP fixture.
- The Windows PowerShell 7 case remains a regression test even after the direct
  path lands.
- Upstream recognition is capability-based: OMP can be recognized only when its
  local build actually emits TSP. OMP 18.0.3 does not.
- The TSP acceptance document and release gate must carry these cases.

## Alternatives

- **Add PowerShell-specific fixes:** rejected. It leaves the same class of bug
  in every other shell wrapper and makes the protocol depend on a shell.
- **Make Nushell mandatory:** rejected. It would turn a distro default into a
  product requirement and break Windows/Git Bash users.
- **Rely on ANSI fallback:** rejected. ANSI fallback is degradation, not TSP
  acceptance.
- **Change the Windows default to Git Bash:** rejected as a workaround; it hides
  the launch-path defect and changes the supported-shell contract.

## Links

- [TSP acceptance criteria](../tsp-acceptance.md)
- [TSP targets Zeta Terminal, not upstream Tern host parity](0116-tsp-zeta-host-not-tern-parity.md)
- [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts)
- [Terminal shell launch](../../terminal/pkg/shellexec/shellexec.go)
