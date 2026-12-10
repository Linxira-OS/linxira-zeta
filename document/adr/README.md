# Architecture Decision Records

`document/adr/` is Zeta's durable decision record and the long-term tracking
surface for contract-level choices. An ADR explains **why** a choice was made
and what it costs. It is not a changelog, a plan, or a design doc: code, schemas,
and the linked docs remain the source of truth for current behavior.

## Statuses

| Status         | Meaning                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| **Proposed**   | Under discussion and not decided. The ADR must say what evidence or decision would settle it.               |
| **Accepted**   | Committed. The decision is binding until a later ADR supersedes it.                                          |
| **Superseded** | Replaced by a later ADR. The old body stays intact; its status and links point at the replacement.           |
| **Deprecated** | No longer followed, but not replaced by a single decision (for example the whole surface was retired).       |

An **Accepted ADR is immutable**. Do not rewrite its context or decision to match
a newer choice. Change the decision by writing a new ADR that supersedes it, then
update only the old ADR's status and links.

## Decision ownership

`Deciders` records who actually decided. The owner decides product, contract,
security, release and owner-visible behavior; an agent may investigate and draft
but must not mark those decisions Accepted without an explicit owner decision.
An agent may record an implementation decision it was delegated, naming itself
as decider. A conflict is resolved by the owner's later instruction: write a new
ADR that supersedes the old one, and never rewrite an Accepted body to imply the
owner always agreed. If the old record contains a false attribution, supersede
it with a correction ADR and keep the historical body intact.

## When an ADR is required

Write one when a decision changes:

- architecture layering or process/runtime boundaries;
- a public API, tool schema, CLI, or wire/HTTP contract;
- a data model, persistence format, or cross-system data ownership;
- a security or authorization boundary (trust levels, credentials, admin scope);
- a dependency, license, or attribution obligation that becomes a product commitment;
- an irreversible or hard-to-reverse migration;
- release scope: what ships, what is deferred, or what becomes a compatibility promise.

Do not write one for bug fixes, renames, formatting/style changes, or behavior-preserving
refactors. A refactor needs an ADR only when it changes one of the contracts above.

## Index

| ID   | Title | Status | Date | Supersedes / superseded by | Links |
| --- | --- | --- | --- | --- | --- |
| [0001](0001-runtime-layering.md) | Split the desktop runtime into an Electron shell, a Bun backend, and a Chromium renderer | Accepted | 2026-11-11 | — | [desktop editions](../../docs/desktop-app.md), [code locations](../agents/surface/code-locations.md) |
| [0002](0002-four-data-store-boundaries.md) | Four data-store boundaries: Zeta state and three external stores | Proposed | 2026-11-11 | — | [local Team DB](../../docs/team.md) |
| [0003](0003-team-core-vs-pi-messenger.md) | Team core owns Team mode; `pi-messenger` owns only Crew and Mesh | Accepted | 2026-11-11 | — | [Team foundation](../../docs/team.md), [pi-messenger](../../docs/plugins/pi-messenger.md) |
| [0004](0004-desktop-shell-electron-tauri.md) | Ship the Electron desktop shell; defer Tauri without rejecting it | Accepted | 2026-11-11 | — | [desktop editions](../../docs/desktop-app.md), [desktop README](../../desktop/README.md) |
| [0005](0005-adr-and-release-traceability.md) | Record contract decisions as ADRs and trace them through release | Accepted | 2026-11-11 | — | [release process](../release.md), [index guard](../../scripts/check-adr-index.ts) |
| [0007](0007-agent-profile-runtime.md) | Agent profile as the per-runtime tool/memory admission boundary | Accepted | 2026-11-11 | — | [agent-profile contract](../../packages/coding-agent/src/agent-profile) |
| [0008](0008-native-only-foreign-sources.md) | Native-only foreign project sources and tool exposure tiers | Accepted | 2026-11-11 | — | [external sources](../../document/external-sources-and-tool-exposure.md) |
| [0006](0006-release-freeze-internal-line.md) | Freeze publishing on the 1.5 internal build line; 1.6.0 is the next public release | Superseded | 2026-11-11 | [0033](0033-1-5-2-owner-asset-review.md) | [release process](../release.md), [policy](../../scripts/release-policy.ts), [guard test](../../scripts/release-freeze.test.ts) |
| [0009](0009-team-bootstrap-live-delivery.md) | Team bootstrap journal, live room delivery, and task workers | Proposed | 2026-11-11 | — | [Team foundation](../../docs/team.md), [task queue](../team-task-queue.md) |
| [0011](0011-studio-workspace-selection.md) | Studio workspace identity and selection | Accepted | 2026-11-11 | — | [Studio surfaces](../../docs/studio-surfaces.md) |
| [0015](0015-local-super-repo-main-rooms.md) | Local Super/Repo/Main rooms are a durable log independent of Team DB rooms | Proposed | 2026-11-12 | — | [design](../super-agent-rooms.md), [runtime docs](../../docs/rooms.md) |
| [0020](0020-memory-pressure-shed-and-retention-bounds.md) | Memory pressure sheds derived render caches only; retention is bounded by measured consumer bytes | Proposed | 2026-11-11 | — | [roadmap](../roadmap.md) |
| [0025](0025-analysis-mcp-precedence.md) | Analysis MCP is recognized, never auto-installed; one capability mounts | Proposed | 2026-11-11 | — | [external sources §8](../external-sources-and-tool-exposure.md#8-mcp-与内置重复), [MCP config](../../docs/mcp-config.md), [MCP runtime](../../docs/mcp-runtime-lifecycle.md) |
| [0026](0026-agent-authored-plugins.md) | Session-scoped agent-authored plugins and a versioned page host | Proposed | 2026-11-12 | — | [design](../agent-authored-plugins.md), [plugins docs](../../docs/plugins.md) |
| [0027](0027-dictation-audio-bridge.md) | Host-owned draft dictation over a desktop-only ordered audio bridge | Proposed | 2026-11-12 | — | [REQ-075](../requirements-ledger.md), [Studio surfaces](../../docs/studio-surfaces.md), [desktop](../../docs/desktop-app.md) |
| [0028](0028-release-preconditions.md) | Release preconditions are mechanical: scope, evidence, ADRs, and CI verdict | Proposed | 2026-11-11 | — | [release process](../release.md), [scope gate](../../scripts/release-scope.ts) |
| [0029](0029-im-switch-gateway.md) | IM switch handshake gateway wire | Accepted | 2026-11-12 | — | [Team Studio](../../docs/team-studio.md), [session router](../../packages/coding-agent/src/channels/session-router.ts), [IM gateway](../../packages/coding-agent/src/server/web-gateway/im-instances.ts) |
| [0030](0030-im-secret-storage.md) | IM credentials use the local web.yml permission boundary | Accepted | 2026-11-12 | — | [IM runtime UI](../../docs/im-runtime-ui.md), [channels docs](../../docs/channels.md) |
| [0031](0031-team-hub-headless-parity.md) | Team Hub headless/ACP/IM parity uses the existing Team read model | Accepted | 2026-11-12 | — | [Team foundation](../../docs/team.md), [team hub data](../../packages/coding-agent/src/team/hub-data.ts), [slash commands](../../packages/coding-agent/src/slash-commands/builtin-zeta.ts), [Team CLI](../../packages/coding-agent/src/cli/team-cli.ts) |
| [0032](0032-lead-headless-parity.md) | Lead mode is reachable from headless/ACP/IM slash dispatch | Accepted | 2026-11-12 | — | [Team foundation](../../docs/team.md), [mode service](../../packages/coding-agent/src/session/agent-session.ts), [slash modes](../../packages/coding-agent/src/slash-commands/builtin-modes.ts) |
| [0033](0033-1-5-2-owner-asset-review.md) | One exact 1.5.2 owner-review GitHub-assets release; npm and 1.6 stay closed | Accepted | 2026-11-12 | Supersedes [0006](0006-release-freeze-internal-line.md) for this version only | [Release policy](../../scripts/release-policy.ts), [scope gate](../../scripts/release-scope.ts), [freeze tests](../../scripts/release-freeze.test.ts), [workflow](../../.github/workflows/ci.yml) |
| [0034](0034-owner-scope-holds-2026-11-12.md) | Owner holds: Android, desktop, audio, and the multi-terminal manager are paused pending explicit re-entry | Accepted | 2026-11-12 | — | [Roadmap](../roadmap.md), [requirements ledger](../requirements-ledger.md), [Studio surfaces](../../docs/studio-surfaces.md), [Android Tier 1](../../docs/android-tier1.md), [ADR 0033](0033-1-5-2-owner-asset-review.md) |
| [0035](0035-pause-qq-wecom-channels.md) | Pause QQ and WeCom channel work; retain OneBot source without a support commitment | Accepted | 2026-11-12 | — | [channels](../../docs/channels.md), [GUI IM channels](../../docs/gui-im-channels.md), [roadmap](../roadmap.md), [requirements ledger](../requirements-ledger.md), [ADR 0034](0034-owner-scope-holds-2026-11-12.md) |
| [0036](0036-upstream-interface-alignment.md) | Align to upstream interfaces before extending; never blanket-allowlist Zeta losses | Accepted | 2026-11-12 | — | [merge damage classes](../agents/merge/damage-classes.md), [maintenance protocol](../maintenance-ownership.md), [upstream sync](../upstream-sync.md) |
| [0037](0037-team-runtime-governance.md) | `/team` reuses Vibe workers with project governance; legacy PM/Lead is hidden as Super Team | Accepted | 2026-11-14 | — | [Team mode](../../packages/coding-agent/src/session/agent-session.ts), [Vibe](../../packages/coding-agent/src/vibe/runtime.ts), [tracking](../../packages/coding-agent/src/tools/tracking.ts) |
| [0038](0038-two-lane-agent-hierarchy.md) | Reuse the Vibe worker tree for governed Team mode; hide the legacy Super Team surface | Accepted | 2026-11-14 | — | [Vibe](../../packages/coding-agent/src/vibe/runtime.ts), [local protocol](../../packages/coding-agent/src/internal-urls/local-protocol.ts), [Team docs](../../docs/team.md) |
| [0039](0039-background-work-source-binding.md) | Background work survives /resume by staying bound to its source transcript | Accepted | 2026-11-14 | — | [Vibe mode](../../docs/vibe-mode.md), [AgentSession switch](../../packages/coding-agent/src/session/agent-session.ts), [async delivery](../../packages/coding-agent/src/async/job-manager.ts), [tests](../../packages/coding-agent/test/agent-session-async-delivery.test.ts) |
| [0043](0043-studio-conversation-contexts.md) | Studio Conversation Contexts | Proposed | 2026-11-14 | — | [browser transport](../../web-app/src/vendor/transport-web/src/browser-client.ts), [Studio host](../../packages/coding-agent/src/server/studio-host/server.ts) |
| [0044](0044-studio-tag-sync-automation.md) | Studio tag sync automation | Proposed | 2026-11-14 | — | [Studio sync](../../scripts/studio-sync.ts), [gate profiles](../../scripts/studio-gate.ts) |
| [0045](0045-studio-command-terminal-workspace.md) | Studio command terminals retain their workspace | Proposed | 2026-11-15 | — | [terminal gateway](../../packages/coding-agent/src/server/web-gateway/terminal.ts), [REQ-099](../requirements-ledger.md) |
| [0046](0046-studio-workspace-file-resources.md) | Studio workspace file resources use the existing Host authority | Proposed | 2026-11-15 | — | [files family](../../packages/coding-agent/src/server/studio-host/ops/files.ts), [REQ-099](../requirements-ledger.md) |
| [0047](0047-studio-runtime-private-resources.md) | Studio runtime resources retain Zeta serve ownership | Proposed | 2026-11-15 | — | [serve registry](../../packages/coding-agent/src/server/serve-registry.ts), [REQ-099](../requirements-ledger.md) |
| [0048](0048-studio-memory-private-credentials.md) | Desktop memory credentials supplement the existing Zeta runtime authority | Proposed | 2026-11-15 | — | [Host](../../packages/coding-agent/src/server/studio-host/server.ts), [REQ-099](../requirements-ledger.md) |
| [0049](0049-studio-native-evaluations.md) | Studio evaluations execute through the existing native session | Proposed | 2026-11-15 | — | [evaluation operations](../../packages/coding-agent/src/server/studio-host/ops/evaluations.ts), [REQ-099](../requirements-ledger.md) |
| [0050](0050-studio-time-travel.md) | Time Travel snapshots belong to the native Host and session tree | Proposed | 2026-11-15 | — | [native session](../../packages/coding-agent/src/session/agent-session.ts), [REQ-099](../requirements-ledger.md) |
| [0051](0051-studio-project-services.md) | Studio services use the existing workspace broker and exact launch instances | Proposed | 2026-11-15 | — | [broker](../../packages/coding-agent/src/launch/broker.ts), [REQ-099](../requirements-ledger.md) |
| [0052](0052-studio-input-validation-authority.md) | Studio validates operations at the existing Zeta Host boundary | Proposed | 2026-11-16 | — | [Host registry](../../packages/coding-agent/src/server/studio-host/registry.ts), [REQ-099](../requirements-ledger.md) |
| [0053](0053-studio-private-prediction.md) | Studio prediction reuses native engines through view-owned private channels | Proposed | 2026-11-16 | — | [native prediction](../../packages/coding-agent/src/predict/client.ts), [REQ-099](../requirements-ledger.md) |
| [0054](0054-desktop-webmcp-feature-switch.md) | Desktop enables Chromium WebMCP for typed page tools | Proposed | 2026-11-16 | — | [headless launcher](../../packages/coding-agent/src/tools/browser/launch.ts), [REQ-099](../requirements-ledger.md) |
| [0055](0055-studio-session-compaction.md) | Conversation compaction and queued maintenance use native session ownership | Proposed | 2026-11-16 | — | [native session](../../packages/coding-agent/src/session/agent-session.ts), [REQ-099](../requirements-ledger.md) |
| [0056](0056-studio-session-media-artifacts.md) | Studio image and video jobs publish into native session artifacts | Proposed | 2026-11-16 | — | [session artifacts](../../packages/coding-agent/src/server/web-gateway/artifacts.ts), [REQ-099](../requirements-ledger.md) |
| [0057](0057-studio-native-worktree-lifetime.md) | Studio session worktrees retain native ownership through turns and shutdown | Proposed | 2026-11-16 | — | [native boundary](../../packages/coding-agent/src/server/studio-host/services/time-travel-boundary.ts), [REQ-099](../requirements-ledger.md) |
| [0058](0058-studio-ida-worker-reviews.md) | Studio IDA reviews fence the existing native worker identity and version | Proposed | 2026-11-16 | — | [native worker](../../packages/coding-agent/src/ida/worker.py), [REQ-099](../requirements-ledger.md) |
| [0059](0059-vendored-sheetjs-tarball.md) | Studio pins the authoritative SheetJS tarball as a local dependency | Proposed | 2026-11-16 | — | [renderer dependency](../../web-app/package.json), [REQ-099](../requirements-ledger.md) |
| [0060](0060-two-factor-failure-and-grant-lifetime.md) | Two-factor storage failures deny remote writes and factor changes revoke grants | Accepted | 2026-11-16 | — | [TOTP authority](../../packages/coding-agent/src/server/auth/two-factor-auth.ts), [REQ-102](../requirements-ledger.md) |
| [0061](0061-explicit-shared-im-conversation.md) | Multiple IM entrances may explicitly share one Agent conversation | Accepted | 2026-11-16 | — | [IM router](../../packages/coding-agent/src/channels/session-router.ts), [REQ-110](../requirements-ledger.md) |
| [0062](0062-generated-name-language.md) | Automatically generated names follow the selected language without translating identity | Proposed | 2026-11-16 | — | [title generator](../../packages/coding-agent/src/utils/title-generator.ts), [REQ-111](../requirements-ledger.md) |
| [0063](0063-message-source-and-active-team-projections.md) | Preserve message-level ingress attribution and project active Team facts | Accepted | 2026-11-14 | — | [Team surfaces](../../docs/team-studio.md), [message projection](../../packages/coding-agent/src/server/studio-host/conversation-projector.ts), [REQ-100](../requirements-ledger.md) |
| [0064](0064-robomp-read-only-running-verification.md) | Robomp running verification reports only the behavior it exercises | Proposed | 2026-11-14 | — | [robomp workflow](../agents/workflow/robomp.md), [operator reference](../../python/robomp/README.md), [REQ-060](../requirements-ledger.md) |
| [0065](0065-feishu-bounded-inbound-resources.md) | Feishu inbound image and file resources use the shared bounded inbox | Proposed | 2026-11-14 | — | [Channels reference](../../packages/channels/README.md), [ADR 0030](0030-im-secret-storage.md), [REQ-040](../requirements-ledger.md) |
| [0066](0066-model-visibility-fallback-slots.md) | Model visibility and fixed three-level fallback slots | Proposed | 2026-11-11 | — | [PR #321](https://github.com/Linxira-OS/linxira-zeta/pull/321), [REQ-028/029/076](../requirements-ledger.md) |
| [0067](0067-tui-runtime-settings.md) | TUI runtime settings reuse the existing serve authority | Accepted | 2026-11-17 | — | [IM runtime](../../docs/im-runtime-ui.md), [REQ-124](../requirements-ledger.md) |
| [0068](0068-omp-18-22-runtime-alignment.md) | Align Zeta consumers to the OMP 18.22 runtime contracts | Accepted | 2026-11-17 | — | [REQ-125](../requirements-ledger.md), [ADR 0036](0036-upstream-interface-alignment.md), [sync ledger](../upstream-sync.md) |
| [0069](0069-zeta-1-6-0-release-scope.md) | Zeta 1.6.0 targets OMP v18.22.2 and keeps Android on hold | Superseded | 2026-11-18 | Superseded by [0070](0070-zeta-1-6-0-stable-upstream-baseline.md) | [Release readiness](../release.md#160-public-release-readiness), [REQ-136](../requirements-ledger.md) |
| [0070](0070-zeta-1-6-0-stable-upstream-baseline.md) | Release Zeta 1.6.0 from OMP v18.22.0 | Superseded | 2026-11-18 | Supersedes [0069](0069-zeta-1-6-0-release-scope.md); superseded by [0071](0071-zeta-1-5-10-public-release.md) | [REQ-136](../requirements-ledger.md) |
| [0071](0071-zeta-1-5-10-public-release.md) | Publish Zeta 1.5.10 from OMP v18.22.0 | Superseded | 2026-11-18 | Superseded by [0072](0072-restore-normal-public-releases.md) | [REQ-141](../requirements-ledger.md) |
| [0072](0072-restore-normal-public-releases.md) | Restore normal public releases | Accepted | 2026-11-18 | Supersedes the ongoing freeze in [0006](0006-release-freeze-internal-line.md) and override in [0071](0071-zeta-1-5-10-public-release.md) | [Release readiness](../release.md#1510-public-release-readiness), [REQ-142](../requirements-ledger.md) |
| [0080](0080-repository-path-governance.md) | Repository layout: Rust Pi core, retired Zetawork and frozen web-ui | Accepted | 2026-11-20 | Owner path-governance decision | [Product surfaces](../agents/surface/surfaces.md), [Release policy](../release.md) |
| [0081](0081-dual-rust-pi-upstreams.md) | Aggregate two Rust Pi reference upstreams; do not fork either one | Proposed | 2026-11-21 | — | [bigfish1913/pi-rust](https://github.com/bigfish1913/pi-rust), [yannelli/pi-rust](https://github.com/yannelli/pi-rust), [ADR-0080](0080-repository-path-governance.md) |
| [0082](0082-vibe-team-configuration-scopes.md) | Vibe and Team decisions are session-scoped; model configuration is global or project | Proposed | 2026-11-21 | — | [Vibe mode](../../docs/vibe-mode.md), [Team mode](../../docs/team.md), [ADR-0038](0038-two-lane-agent-hierarchy.md) |
| [0083](0083-studio-version-pin-compatibility.md) | Studio v0.2.4 compatibility is a Zeta Host adapter, not an OMP downgrade | Accepted | 2026-11-21 | — | [Studio compatibility](../agents/surface/surfaces.md), [BTW runtime](../../packages/coding-agent/src/server/studio-host/services/main-btw-runtime.ts) |
| [0084](0084-backend-mode-default-on.md) | Backend mode is on by default; clients attach when a backend is reachable | Superseded | 2026-11-21 | Superseded by [0087](0087-tui-ensures-machine-host.md) | [daemon](../../docs/daemon.md), [GUI settings](../../docs/gui-settings.md) |
| [0085](0085-btw-steering-text-injection.md) | BTW can inject an arbitrary Studio prompt into the main session | Accepted | 2026-11-21 | — | [BTW panel](../../web-app/src/studio/btw/BtwPanel.tsx) |
| [0086](0086-plan-entry-user-intent.md) | Plan entry should follow model-confirmed user intent; keep the Ask gate for 1.5.13 | Proposed | 2026-11-22 | — | [mode tool](../../packages/coding-agent/src/tools/mode.ts) |
| [0087](0087-tui-ensures-machine-host.md) | TUI ensures the machine Host and shares it with every client | Accepted | 2026-11-22 | Supersedes [0084](0084-backend-mode-default-on.md) | [daemon](../../docs/daemon.md), [ensure-host](../../packages/coding-agent/src/backend/ensure-host.ts), [resume tree](../../packages/tui/src/overlays/resume-tree.ts) |
| [0088](0088-one-host-many-clients.md) | One machine Host serves every Zeta client and one session identity | Accepted | 2026-11-22 | — | [ensure-host](../../packages/coding-agent/src/backend/ensure-host.ts), [desktop](../../desktop/src/main.ts), [Work Studio](../../web-app/src/studio/App.tsx) |
| [0089](0089-omp-v19-baseline-hold.md) | OMP v19 is the target baseline; the conflicting sync is not merged | Accepted | 2026-11-22 | — | [conflict audit](../agents/merge/v19.0.0-conflict-audit.md), [PR #325](https://github.com/Linxira-OS/linxira-zeta/pull/325) |
| [0090](0090-line-provenance-and-agent-trailers.md) | Line provenance comes from git; agent commits carry an explicit trailer | Proposed | 2026-11-22 | — | [TermIDE blame](../../termide/crates/git/src/blame.rs), [ADR skill](../../skills/official/adr/SKILL.md) |
| [0091](0091-team-agent-roles-and-coordinator.md) | Team mode should use named roles and a confirming coordinator | Accepted | 2026-11-22 | Clarified by [0112](0112-peer-main-sessions-no-pm-leader.md): functional coordinator, not PM/Leader | [PiBot](https://github.com/w01fb0ss/PiBot), [Vibe/Team](../../docs/vibe-mode.md), [ADR-0038](0038-two-lane-agent-hierarchy.md) |
| [0092](0092-team-identity-layers.md) | Team identity is composed from explicit scoped layers | Accepted | 2026-11-22 | — | [Team design](../team-agent-mode-design.md), [ADR-0091](0091-team-agent-roles-and-coordinator.md) |
| [0093](0093-team-message-delivery.md) | Team messages distinguish direct turns from ambient context | Accepted | 2026-11-22 | — | [chat routing](../../packages/coding-agent/src/team/chat-routing.ts), [tests](../../packages/coding-agent/test/team/chat-routing.test.ts) |
| [0094](0094-team-persona-plugin-packs.md) | Team personas may carry scoped plugin packs and new first-level roles | Accepted | 2026-11-22 | — | [Team design](../team-agent-mode-design.md), [ADR-0026](0026-agent-authored-plugins.md), [plugin system](../plugin-system.md) |
| [0095](0095-compaction-session-segments.md) | Segment the transcript after a committed compaction | Accepted | 2026-11-23 | — | [Agent modes](../../docs/agent-modes.md), [Compaction service](../../docs/compaction-service.md) |
| [0096](0096-work-studio-terminal-scope.md) | Work Studio keeps its terminal tabs; no in-house multi-terminal manager | Accepted | 2026-11-23 | Supersedes the terminal-manager hold in [0034](0034-owner-scope-holds-2026-11-12.md) | [ADR-0045](0045-studio-command-terminal-workspace.md), [terminal](../../web-app/src/studio/TerminalPane.tsx) |
| [0097](0097-wave-terminal-fork.md) | Wave Terminal is an Apache-2.0 Zeta fork, isolated from the current release chain | Superseded | 2026-11-23 | Extends [0096](0096-work-studio-terminal-scope.md) to a standalone terminal | [fork policy](../../terminal/ZETA-FORK.md), [REQ-149](../requirements-ledger.md) |
| [0098](0098-component-release-trains.md) | Component release trains use independent tags and a pinned suite | Proposed | 2026-11-24 | Complements [0072](0072-restore-normal-public-releases.md); terminal train follows [0097](0097-wave-terminal-fork.md) | [Release policy](../release.md), [REQ-150](../requirements-ledger.md) |
| [0099](0099-web-app-freeze-and-team-page-extraction.md) | Freeze web-app and move Team pages onto a zeta-owned page surface | Superseded | 2026-11-24 | — | [requirements](../requirements-ledger.md) REQ-151 |
| [0100](0100-terminal-product-line-work-studio-retirement.md) | Zeta Terminal is the next product line; retire Work Studio from release | Accepted | 2026-11-26 | Supersedes [0097](0097-wave-terminal-fork.md); retires Work Studio release scope of [0099](0099-web-app-freeze-and-team-page-extraction.md) | [Terminal](../../terminal/README.md), [surfaces](../agents/surface/surfaces.md) |
| [0101](0101-scoped-external-pages-fallback.md) | Keep scoped external HTML pages as a high-interaction fallback | Accepted | 2026-11-26 | Extends [0100](0100-terminal-product-line-work-studio-retirement.md) | [Team/Rooms/IM pages](../agents/surface/surfaces.md), [REQ-151](../requirements-ledger.md) |
| [0102](0102-layered-model-control-provider-fallback.md) | Layered model control starts with provider/fallback policy | Accepted | 2026-11-26 | Complements [0100](0100-terminal-product-line-work-studio-retirement.md)/[0101](0101-scoped-external-pages-fallback.md) | [Model control](../agents/surface/pages.md), [REQ-152](../requirements-ledger.md) |
| [0103](0103-freeze-19-2-and-fork-presentation.md) | Freeze on the upstream 19.2 line and fork the presentation layer | Superseded | 2026-11-28 | Supersedes the full-sync rule for the 19.2 baseline; baseline superseded by [0108](0108-omp-19-3-product-fork.md) | [Manual implementation ledger](../upstream-manual-implementations.md), [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts) |
| [0104](0104-upstream-matrix.md) | Upstream matrix: OMP frozen at 19.2, OMP Studio frozen, TermIDE on its own tags | Superseded | 2026-11-28 | [0105](0105-tsp-open-implementation.md) supersedes its OMP Studio row; extends [0103](0103-freeze-19-2-and-fork-presentation.md) | [README](../../README.md), [ownership](../../rep-docs/ownership.md) |
| [0105](0105-tsp-open-implementation.md) | TSP is Zeta Terminal's open implementation; OMP Studio is not an upstream | Accepted | 2026-11-28 | Supersedes the OMP Studio row of [0104](0104-upstream-matrix.md); builds on [0100](0100-terminal-product-line-work-studio-retirement.md)/[0103](0103-freeze-19-2-and-fork-presentation.md) | [Wave fork](../../terminal/ZETA-FORK.md), [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts) |
| [0106](0106-omp-19-3-final-merge.md) | Merge OMP 19.3 as the final whole-tree sync | Accepted | 2026-11-29 | Supersedes the no-whole-tree-sync reading of [0103](0103-freeze-19-2-and-fork-presentation.md) for this one release | [Manual implementation ledger](../upstream-manual-implementations.md), [v19.3.0](https://github.com/can1357/oh-my-pi/releases/tag/v19.3.0) |
| [0107](0107-terminal-release-and-embedded-browser.md) | Ship Terminal with Zeta releases and default the agent browser to it | Accepted | 2026-11-30 | Establishes the embedded Chromium default and release asset leg | [Terminal fork notes](../../terminal/ZETA-FORK.md), [release workflow](../../.github/workflows/terminal-release.yml) |
| [0108](0108-omp-19-3-product-fork.md) | Fork the product line at OMP v19.3.0 | Accepted | 2026-12-01 | Extends [0106](0106-omp-19-3-final-merge.md); supersedes whole-tree sync | [README](../../README.md), [manual implementation ledger](../upstream-manual-implementations.md) |
| [0109](0109-tsp-editor-sdk-boundary.md) | Read the TSP contract from the SDK; keep and publish our own SDK fork | Accepted | 2026-12-02 | Extends [0105](0105-tsp-open-implementation.md); records the SDK fork and contract-source decision; supersedes the 2026-12-01 draft | [Tern SDK](https://github.com/stencil-hq/tern-sdk), [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts) |
| [0110](0110-tsp-surface-input.md) | Address Zeta Terminal input to the TSP surface | Accepted | 2026-12-02 | Extends [0109](0109-tsp-editor-sdk-boundary.md) | [Terminal UI](../../docs/tui.md), [TSP wire](../../packages/wire/src/tsp.ts) |
| [0111](0111-tsp-surface-presentation.md) | Keep TSP page, transcript and theme ownership explicit | Accepted | 2026-12-03 | Extends [0109](0109-tsp-editor-sdk-boundary.md) and [0110](0110-tsp-surface-input.md) |
| [0112](0112-peer-main-sessions-no-pm-leader.md) | Team collaboration is peer main-session messaging, not PM/Leader hierarchy | Accepted | 2026-12-04 | Clarifies [0091](0091-team-agent-roles-and-coordinator.md); supersedes PM/Leader/Secretary retention clauses of [0038](0038-two-lane-agent-hierarchy.md) | [Rooms](../super-agent-rooms.md), [Mesh](../../packages/coding-agent/src/mesh/), [Peer group chat](../peer-main-group-chat.md) |
| [0113](0113-im-instance-agent-entrance.md) | One channel instance belongs to one agent; chats are discovered entrances | Accepted | 2026-12-05 | Extends [0061](0061-explicit-shared-im-conversation.md); establishes the Feishu/Discord reference adapter contract | [Channels](../../docs/channels.md), [IM config](../../packages/coding-agent/src/channels/im-config.ts), [Feishu adapter](../../packages/channels/src/feishu.ts), [Discord adapter](../../packages/channels/src/discord.ts) |
| [0114](0114-persona-memory-scopes.md) | Persona and conversation memory scopes for IM agents | Proposed | 2026-12-05 | Depends on [0113](0113-im-instance-agent-entrance.md); extends [0061](0061-explicit-shared-im-conversation.md) | [Memory](../../docs/memory.md), [scope resolver](../../packages/coding-agent/src/agent-profile/scopes.ts), [profile resolver](../../packages/coding-agent/src/agent-profile/resolve.ts), [IM transcript metadata](../../packages/coding-agent/src/session/session-im.ts) |
| [0115](0115-upstream-reference-manual-implementation.md) | Upstream is a read-only reference; Zeta implements behavior manually | Accepted | 2026-12-07 | Replaces the “PR-level backport” intake wording of [0103](0103-freeze-19-2-and-fork-presentation.md), [0104](0104-upstream-matrix.md), [0106](0106-omp-19-3-final-merge.md) and [0108](0108-omp-19-3-product-fork.md); preserves the historical v19.3.0 merge | [Manual implementation ledger](../upstream-manual-implementations.md), [AGENTS.md §6](../../AGENTS.md) |
| [0116](0116-tsp-zeta-host-not-tern-parity.md) | TSP targets Zeta Terminal, not upstream Tern host parity | Accepted | 2026-12-07 | Supersedes the Tern Gate B of the TSP acceptance; keeps [0105](0105-tsp-open-implementation.md), [0109](0109-tsp-editor-sdk-boundary.md) | [TSP acceptance](../tsp-acceptance.md), [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts) |
| [0117](0117-agent-and-ide-entry-points.md) | Keep Agent and IDE entry points with shared page access | Accepted | 2026-12-07 | — | [Roadmap](../roadmap.md), [REQ-194](../requirements-ledger.md) |
| [0118](0118-preserve-settings-yaml-comments.md) | Preserve hand-edited YAML when saving settings | Accepted | 2026-12-08 | — | [REQ-202](../requirements-ledger.md), [Settings](../../docs/settings.md) |
| [0119](0119-mygo-isolated-terminal-host.md) | Trial MyGo with the existing Terminal backend and renderer | Accepted | 2026-12-08 | — | [REQ-204](../requirements-ledger.md), [TSP acceptance](../tsp-acceptance.md) |
| [0120](0120-agent-foreground-ide-handoff.md) | Hand the Agent terminal to the IDE in the foreground | Proposed | 2026-12-08 | Implements the entry points in [0117](0117-agent-and-ide-entry-points.md) | [Zeta features](../../docs/zeta-features.md#ide-and-markdown-handoff), [requirements](../requirements-ledger.md) |
| [0121](0121-acp-session-agent-hub.md) | Open the Agent Hub on its owning ACP session | Proposed | 2026-12-08 | Implements the Agent Hub route in [0117](0117-agent-and-ide-entry-points.md) | [REQ-194 and REQ-195](../requirements-ledger.md) |
| [0122](0122-agent-relay-handoff-document.md) | `/relay` writes a handoff document instead of extending the session | Accepted | 2026-12-09 | Extends the handoff path in [0117](0117-agent-and-ide-entry-points.md); Team exit reuses [0119](0119-mygo-isolated-terminal-host.md) session rules | [relay command](../../packages/coding-agent/src/extensibility/custom-commands/bundled/relay/index.ts), [REQ-214](../requirements-ledger.md) |
| [0123](0123-team-identity-stable-across-sessions.md) | Team identity is stable across the lead's sessions | Accepted | 2026-12-09 | Extends the relay exit in [0122](0122-agent-relay-handoff-document.md) | [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts), [requirements](../requirements-ledger.md) |
| [0124](0124-terminal-1-5-25-mygo-host.md) | Terminal 1.5.25 ships MyGo as the host | Accepted | 2026-12-10 | Replaces the Electron default from [0119](0119-mygo-isolated-terminal-host.md) | [MyGo trial](../../terminal/mygo-trial), [Terminal product line](0100-terminal-product-line-work-studio-retirement.md) |
| [0125](0125-zetacode-host-owns-sessions.md) | One Zeta host owns sessions; clients attach | Accepted | 2026-12-10 | Defines the backend lifecycle behind [0122](0122-agent-relay-handoff-document.md) | [ensureHost](../../packages/coding-agent/src/backend/ensure-host.ts), [attach intent](../../packages/coding-agent/src/backend/attach-intent.ts) |
| [0128](0128-team-projects-modules-and-role-catalog.md) | Team projects, modules, and a durable role catalog | Accepted | 2026-12-10 | Extends [0127](0127-vibe-roles-are-durable.md) with project/module scopes | [Team paths](../../packages/coding-agent/src/team/paths.ts), [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts) |
| [0127](0127-vibe-roles-are-durable.md) | Vibe roles are durable; one worker owns one role | Accepted | 2026-12-10 | Enforces the module-identity rule from [0037](0037-team-runtime-governance.md) | [spawn tool](../../packages/coding-agent/src/tools/vibe.ts), [runtime](../../packages/coding-agent/src/vibe/runtime.ts) |
| [0126](0126-acp-is-a-host-client.md) | ACP is a host client, not a second agent loop | Accepted | 2026-12-10 | Implements the surface rule from [0125](0125-zetacode-host-owns-sessions.md) | [ACP agent](../../packages/coding-agent/src/modes/acp/acp-agent.ts), [gateway client](../../packages/coding-agent/src/backend/client.ts) |

## File and numbering rules

- One decision per file: `NNNN-<lowercase-kebab-slug>.md`, zero-padded to four digits.
- Numbering is a stable identifier, not a dense sequence. Choose an ID greater
  than every existing ID; gaps are allowed and MUST NOT be backfilled with a
  placeholder ADR. Never reuse, renumber, or delete an ID, including an Accepted
  one.
- Every ADR carries `Status`, `Date`, `Deciders`, and `Links` metadata, plus
  `Context`, `Decision`, `Consequences`, `Alternatives`, and `Links` sections.
- Add the index row in the same change as the ADR. The guard rejects an ADR
  without an index row, an index row without a file, duplicate IDs or filenames,
  a non-increasing or reserved ID, a malformed filename, and an empty
  placeholder. It does not require contiguous numbering: `0001, 0002, 0005`
  passes.
- Link real PRs, docs, tests, and assets. Never invent a SHA, PR number, or
  external repository detail. If a fact is unknown, say so in the ADR and keep
  the status **Proposed**.

The template is [template.md](template.md). Run `bun run check:adr` after editing.
