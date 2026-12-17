# 0156. Safe mode launches a core-only session with four Pi-style tools

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Zeta owner (direction recorded 2026-12-17)
- **Links:** [ADR-0008](0008-native-only-foreign-sources.md), [ADR-0129](0129-no-benchmark-driven-tool-reduction.md), [tool exposure](../external-sources-and-tool-exposure.md), [CLI reference](../../docs/cli-reference.md), [requirements ledger](../requirements-ledger.md)

## Context

Plugin and extension failures can prevent a normal launch from finding a working
session. `--no-tools` already creates a restricted session with no extension
discovery, MCP, LSP, custom tools/commands, memory, auto-learn, Auto-QA or IRC,
and exposes only the built-in tools named in `--tools` (none without it). It is
not a safe-mode preset: users must supply the tool list and separately remember
to turn off skills, rules and context files. `tools.profile` is different again:
it limits built-in tools in a normally loaded session, while extensions, MCP
servers, hooks and other startup components still load.

The owner wants an OS-style safe mode: start a minimal core session with only
four Pi-style tools (`read`, `write`, `edit`, `bash`) so feature/plugin conflicts
can be isolated. A session that has already loaded extensions cannot be made
safe by widening/narrowing the tool profile after the fact; the isolated launch
must be a startup policy.

## Decision

1. Add the `--safe-mode` boolean launch flag.
2. The default safe-mode tool surface is exactly the four core tools
   `read`, `write`, `edit`, `bash` (the existing `super-minimal` tier). An
   explicit `--tools` list may replace that default with other built-in tools;
   extension/custom/MCP tools are never admitted.
3. Safe mode uses the restricted-session path (`restrictToolNames` plus no
   ambient extension discovery), so it loads no extensions, hooks, plugins, MCP
   servers, LSP, custom tools/commands, memory backend, auto-learn, Auto-QA or
   IRC. It also skips skills, rules and context files during startup; shell and
   project configuration are not allowed to inject startup features into the
   core session.
4. `--safe-mode` rejects explicit `--extension`/`-e`, `--hook`,
   `--trusted-extension` and `--plugin-dir` flags, and cannot be combined with
   goal mode (same restriction as `--no-tools`). Goal/plan mode remain
   unavailable in the restricted session.
5. `--no-tools` keeps its existing contract (only the named built-in tools, none
   without `--tools`). Safe mode shares its hard restriction engine, adds the
   four-tool default and disables ambient skills/rules/context files.
6. Safe mode is a launch-time policy, not a live toggle. A live session whose
   plugins or MCP servers have already started cannot safely pretend to be in
   safe mode; use `/restart` only after relaunching with `--safe-mode`, or start
   the session with `--safe-mode` and optionally `--resume`.
7. The CLI help, shell completions, profile bootstrap and docs advertise
   `--safe-mode` like every other launch flag.

## Consequences

- Users can isolate plugin conflicts with one flag while still keeping a small,
  known built-in tool surface; they can narrow it further with `--tools`.
- Safe mode intentionally gives up project context files, skills, rules,
  extensions and optional subsystems. That is the point of the mode; normal
  launches are unchanged.
- The existing `--no-tools` path stays compatible and continues to serve
  structured/headless restricted sessions.
- No new tool-alteration or approval behavior is added; safe mode only selects
  the existing core built-in set and existing restricted-session loaders.

## Alternatives

- **Only document `--no-tools --tools read,write,edit,bash --no-skills --no-rules --no-context-files`**:
  possible today, but easy to get wrong and lacks a discoverable name.
- **Use `tools.profile = super-minimal` only**: limits built-in tools but still
  loads extensions, MCP, hooks, skills, rules and context files, so it does not
  isolate plugin conflicts.
- **Live safe-mode toggle**: rejected because extension factories and MCP
  connections have already run; a live teardown cannot guarantee a clean core
  session and would leave stale prompts/hooks behind.

## Links

- [CLI reference](../../docs/cli-reference.md)
- [Tool exposure and external sources](../external-sources-and-tool-exposure.md)
- [Built-in tool names](../../packages/coding-agent/src/tools/builtin-names.ts)
- [CLI argument parser](../../packages/coding-agent/src/cli/args.ts)
- [Session option builder](../../packages/coding-agent/src/main.ts)
