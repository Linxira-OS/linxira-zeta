# 0178. Session-scoped plugin activation and the hosted plugin management page

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** Zeta owner (requirements confirmed interactively 2026-12-20; implementation choices delegated to the agent)
- **Links:** [ADR-0094](0094-team-persona-plugin-packs.md), [ADR-0101](0101-scoped-external-pages-fallback.md), [ADR-0158](0158-builtin-example-plugin-and-self-evolution.md), [plugins docs](../../docs/plugins.md), [plugin_manager tool](../../docs/tools/plugin-manager.md), [PluginSessionScope](../../packages/coding-agent/src/extensibility/plugins/session-scope.ts), [plugin_manager tool source](../../packages/coding-agent/src/tools/plugin-manager.ts), [zeta-pages plugins](../../terminal/frontend/zeta-pages/PluginsPage.tsx)

## Context

Plugin enablement and installation were persisted only at user/project scope.
The owner asked for a current-session scope that is independent from all
sessions, agent-callable plugin management defaulting to the current session,
a TSP plugin detail page with separate all-sessions/this-session controls, and
a complete browser management page opened from the terminal plugin page.
Existing plugin state is stored in the runtime lockfile and marketplace
installed registries, and plugin loading happens through discovery caches and
the extension loader.

## Decision

1. **Live session scope.** Each top-level `AgentSession` owns a
   `SessionPluginScope` keyed by an opaque live session id. Discovery and
   loading (`getEnabledPlugins`, plugin manager/marketplace reads, marketplace
   root enumeration) apply active-scope enable/disable overrides by plugin
   package/registry key and hide entries owned by another live session. Cache
   keys include scope id and revision so scopes never leak.
2. **Session-owned installs.** `plugin_manager` mutations accept optional
   `scope: "session" | "all"` and default to `"session"`. Session install/link
   and marketplace installs record the owning session id; other live sessions
   do not load/list them. Session `set_enabled` writes an in-memory override
   without changing persisted state; session uninstall removes session-owned
   installs and only disables a globally owned plugin for this session. Global
   scope preserves existing persisted behavior. Team persona restrictions from
   ADR-0094 remain enforced.
3. **Terminal plugin settings.** The plugin detail page exposes independent
   **All sessions** and **This session** switches (plus reset-to-default when an
   override exists), reflects effective session state in lists, and offers an
   action to open the full browser manager. Labels are localized in English and
   Chinese.
4. **Hosted management page.** `zetacode serve` serves `/pages/plugins/`
   (short alias `/plugins`), reachable through `/pages plugins` and advertised
   by serve identity. It lists installed npm/git/link/marketplace plugins by
   user/project scope, toggles persisted enablement, and installs, updates, and
   uninstalls through validated manager paths; session-only toggles remain in
   the terminal settings page. Plugin text is rendered as text only.

## Consequences

- Plugin loading, listing, and the settings overlay must agree on effective
  session state; session overrides reset when the live session ends, while
  session-owned installs remain marked in shared registries for reconnection.
- The runtime lockfile has one runtime-state slot per package name; concurrent
  session-only installs of the same package in different sessions remain
  last-writer-wins for that shared slot.
- Gateway `/api/plugins` and pages-host skills operations gain install/update/
  uninstall actions while preserving the legacy extension-package actions.
- Documentation and localized strings must cover the new scope and page route.

## Alternatives

- **Make session scope global mutable state.** Rejected: concurrent sessions in
  `zetacode serve` would leak enablement between each other.
- **Copy all plugin installs into per-session roots.** Rejected for this pass:
  package caches/manager validation are shared and existing registries already
  support ownership metadata; session ownership plus active-scope filtering
  avoids duplicating install trees.
- **Only expose global plugin toggles in the TUI.** Rejected: the owner wants
  current-session and all-sessions choices to be independent.

## Links

- [ADR-0094](0094-team-persona-plugin-packs.md)
- [ADR-0101](0101-scoped-external-pages-fallback.md)
- [Plugins docs](../../docs/plugins.md)
- [plugin_manager docs](../../docs/tools/plugin-manager.md)
- [PluginSessionScope](../../packages/coding-agent/src/extensibility/plugins/session-scope.ts)
- [Hosted Plugins page](../../terminal/frontend/zeta-pages/PluginsPage.tsx)
