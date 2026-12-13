# 0134. `zeta` is the standalone bin; `zetacode` is the attach-mode TUI

- **Status:** Accepted
- **Date:** 2026-12-12
- **Deciders:** Zeta owner
- **Links:** [0125](0125-zetacode-host-owns-sessions.md), [0131](0131-owned-backend-and-version-handoff.md), [cli.ts](../../packages/coding-agent/src/cli.ts), [cli-standalone.ts](../../packages/coding-agent/src/cli-standalone.ts), [cli-zeta-bin.test.ts](../../packages/coding-agent/test/cli-zeta-bin.test.ts)

## Context

The published `@linxiraos/zeta` manifest maps both `zeta` and `zetacode` to
`src/cli.ts`, and `runCli` decides whether the launch is standalone from
`process.argv[1]`. On Windows the npm shim runs `dist/cli.js`, so that basename
is never `zeta`. The older guard only injected `--standalone` for a bare
`zeta`; `zeta "prompt"` and `zeta -p ...` therefore discovered and attached to
a machine host, contrary to the product split (`zeta` = one process, `zetacode`
= attach to the shared host).

## Decision

1. `zeta` has its own entry, `src/cli-standalone.ts`, which marks the process
   entry and calls `runCli(..., "zeta")`; the published bin points at
   `dist/cli-standalone.js`. `zetacode` keeps `src/cli.ts` / `dist/cli.js`.
2. `resolveInvokedArgv` makes every launch shape of `zeta` standalone by
   prefixing `--standalone`, including prompts, launch flags and `-p`. It does
   not touch `--help`, `--version`, `--license`, `--smoke-test`, shell/worker
   selectors, or an explicit `--standalone`/`--local`.
3. Subcommands keep their meaning: `resolveCliArgv` hoists a subcommand and
   strips the launch-global `--standalone` before its parser sees it, so
   `zeta serve`, `zeta backend`, `zeta stats` and `zeta update` are unchanged.
4. `@linxiraos/main` and its `zetawork`/bare-`zeta` bins are retired; they are
   not reinstated as aliases.

## Consequences

- The Windows npm shim can no longer lose the standalone decision.
- Users get one stable command per mode; `zeta` never opens a hidden host or
  listens on the gateway ports.
- Release artifacts still use `zeta-cli-*`; only the npm `bin` map changes.
- A compiled binary named `zeta` still resolves by basename; a binary named
  otherwise uses `zetacode` semantics.

## Alternatives

- **Keep guessing `process.argv[1]`:** rejected; the npm shim makes it
  unreliable, and a prompt-shaped launch was the reported failure.
- **Add `--standalone` only for empty argv:** rejected; it leaves `zeta
  "prompt"` attaching.
- **A wrapper that spawns `zetacode --standalone`:** rejected; it adds a
  second process and loses the single-process parent/PTY relationship.

## Links

- [ADR-0125](0125-zetacode-host-owns-sessions.md)
- [ADR-0131](0131-owned-backend-and-version-handoff.md)
- [CLI entry](../../packages/coding-agent/src/cli.ts)
- [Standalone entry](../../packages/coding-agent/src/cli-standalone.ts)
- [Argument test](../../packages/coding-agent/test/cli-zeta-bin.test.ts)
