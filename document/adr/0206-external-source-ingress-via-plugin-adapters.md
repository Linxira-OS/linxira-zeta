# 0206. External source ingress via plugin adapters

- **Status:** Proposed
- **Date:** 2026-12-26
- **Deciders:** Zeta owner (requested the design; acceptance pending)
- **Links:** [0112](0112-team-plan-confirmation.md), [0128](0128-team-projects-modules-and-role-catalog.md), [0139](0139-standalone-first-serve-optional.md), [0147](0147-agent-presets-and-groups.md), [0094](0094-team-persona-plugin-packs.md), [0178](0178-session-scoped-plugins-and-managed-plugin-page.md), [0030](0030-im-secret-storage.md), [0063](0063-message-source-and-active-team-projections.md), [0158](0158-builtin-example-plugin-and-self-evolution.md), [0199](0199-bot-team-integration.md), [Plugin system](../plugin-system.md), [Vibe and Team mode](../../docs/vibe-mode.md), [Plugins](../../docs/plugins.md), [Pending investigation](../pending-investigations.md)

## Context

Team agents need to receive messages from systems Zeta does not own: GitHub
issues and pull requests, company ticket queues, monitoring and alert streams.
Today the only host-authored external ingress is the IM path
(`vibe/team-rooms.ts`: `postImIngress` / `appendHostEvent` with
`TeamImIngressDelivery`). A plugin that polls GitHub directly and calls
`pi.sendUserMessage` would bypass the room log, duplicate pollers in every
worker session, and become a hidden per-plugin manager.

The existing primitives already cover most of the message path:

- `rooms/db.ts` is the durable, ordered Team room log with WAL and immediate
  transactions; `rooms/delivery.ts` is delivery-only and explicitly never
  spawns a task or a scheduler.
- `postImIngress` already writes a host-authored `kind:"user"` event with
  immutable provenance and can target main, a room, or a direct first-level
  worker.
- `plugin` manifests and `ExtensionAPI` already register tools, commands,
  hooks, and backend services; `team/personas.ts` already forbids persona
  packs from opening network calls or declaring credentials.
- `external-liaison` already exists as a read-only, listen-only preset with
  `requires-host-grants: external.listen, external.send`.

What is missing is a source adapter contract, an owner-authored binding, a
transactional dedupe+append, role/scope-aware target resolution, and a
credential broker. This ADR defines that one host-owned ingress path.

## Decision

1. **A plugin declares source adapters, not listeners.** A plugin manifest may
   add `zeta.sources[]` (id, label, transport, exact host allowlist, auth
   shape, credential field names, bounded options) and may call
   `pi.registerSource({ id, start, stop, onReply })` at load. Registration is
   inert: no network and no timer on load. A source id must match the
   manifest; an installed, persisted plugin is required (no session-only or
   dev/persona pack listener).
2. **The owner binds a source to one Team target.** Bindings live in the
   machine-level `~/.zeta/agent/ingress.yml` (0600, atomic write, credentials
   redacted in status). A binding selects one installed plugin source, one
   credential instance, one `teamKey`, one project/module, and exactly one
   target: `{kind:"main"}`, `{kind:"role", roleId}`, or
   `{kind:"agent", agentId}`. There is no broadcast target. The file is
   owner/UI-written; no model or plugin writes it.
3. **One host-owned ingress append.** The adapter normalizes an event and
   calls `ctx.emit(...)`; the host validates, bounds, redacts, and appends a
   host-authored `kind:"user"` event plus a `(stream_id, external_id)` dedupe
   row in **one SQLite transaction**. `emit` returns after commit; delivery is
   asynchronous and idempotent on redelivery.
4. **Existing room delivery, not a scheduler.** The room round, per-member
   cursors, `RoomDeliveryCoordinator`, and the room log remain the only
   delivery path. The adapter owns its I/O loop, reconnect/backoff, and cursor;
   the host owns admission, dedupe, and lifecycle. There is no host timer, no
   work queue, no second transcript store, and no agent turn started outside
   the existing room delivery primitive.
5. **Target resolution respects the catalog and never spawns.** A role target
   must exist in the ADR-0128 catalog, be non-retired, cover the
   project/module, and resolve to the newest live generation. An agent target
   must be a direct child and active room member. A missing role worker goes
   to owner main with `intendedRole` metadata and the existing coordination
   notice; no worker is spawned. A retired/out-of-scope role fails closed.
6. **Replies are explicit and owner-confirmed.** External events carry
   `metadata.source="external"` and no mentions. A room reply may be bridged
   only when the binding says `reply:"draft"` or `post"`; `post` requires an
   owner confirmation in the owner session/pages, a separate write credential,
   and host-enforced host allowlisting. `off` is the default. Final assistant
   text is never auto-posted.
7. **Persona/dev packs cannot own ingress.** `sources` is added to the
   forbidden manifest keys and `registerSource`/network patterns to the
   forbidden pack source patterns. Workers cannot call ingress write ops;
   binding writes are local-user/UI only. A source adapter cannot choose its
   target, grant itself sends, read raw credentials, or write `ingress.yml`.
8. **No `serve` requirement.** The supervisor starts on Team entry in the
   owner session and stops on Team exit/shutdown, consistent with ADR-0139.
   Webhook endpoints, if added later, are a separate serve-only transport with
   their own ADR.

## Contracts (candidate surface)

- Manifest `zeta.sources[]`: `id`, `label`, `transport` (`poll`|`stream`|
  `mcp`), exact `hosts` (no wildcard/localhost by default), `auth`
  (`header`/`basic` shape), `credentialFields` (names only), bounded
  `options`, `minIntervalMs >= 5000`, `maxPageSize <= 100`.
- `ExtensionAPI.registerSource(definition)`; `definition` carries only
  `id`, `start(ctx)`, `stop()`, `onReply()`. Registration is stored on the
  extension; the supervisor refuses an undeclared id.
- `SourceContext`: `bindingId`, `instanceId`, `signal`, bounded `options`,
  `http.read`/`http.write` (host injects auth; exact-host HTTPS; no cross-host
  redirects), `state` (32 KiB per binding), `emit`, `close`, `status`, `log`,
  `now`.
- `SourceEventInput`: immutable `externalId`, `kind`
  (`issue`|`pull_request`|`ticket`|`alert`|`comment`|`system`), bounded
  `title`/`body`, `url` (https), bounded `actor`, `occurredAt`, bounded
  metadata. No `raw` payload.
- `rooms.db` migration 3: `room_ingress(stream_id, external_id, state,
  event_id, room_id, seq, received_at, closed_at, payload_hash)` and
  `room_ingress_cursor(stream_id, cursor_json, updated_at)`. The append path
  checks dedupe, appends the event, records the ingress row, creates the
  round, and commits atomically.
- Target `{main|role|agent}`; no broadcast. Role resolution uses the ADR-0128
  catalog and the live Vibe registry; missing worker goes to owner main.
- Pages/TUI: read-only `team.ingress.list`/`instances`/`status`; owner
  `bind`/`unbind`/`enable`/`disable`/`approveReply`/`reload`; no credential
  values in any status payload.

## Security boundary

- Credentials stay in `~/.zeta/agent/ingress.yml`; the adapter sees only
  brokered `http.read`/`http.write`. Logs/status/room metadata carry a
  configured flag and non-reversible fingerprint, never the value. Body/title
  are scrubbed against known credential values before append.
- External content is untrusted text: bounded, control characters stripped,
  URL validated, `mentions: []`, source-tagged in room context, no
  attachments/HTML execution/auto link fetch. It cannot grant tools, change
  modes, spawn workers, or forward automatically.
- Runner lease: one adapter per binding across processes, reusing the
  channel account-lease pattern (stale-pid reclaim, hard refusal for a live
  holder). Two different bindings on one credential may coexist.
- Backpressure: per-binding max in-flight (8), hourly cap (500), per-target
  open-round cap (50); exceeding returns `backpressure` before append.
- Tombstones: `ctx.close(externalId)` marks the row closed; later emits
  return `closed` and never re-append. Closed rows prune after 180 days; open
  rows are retained. No background timer.

## Verification (security/isolation tests)

T1 atomic dedupe across restart; T2 target authority and no spawn; T3
admission/disabled binding and main-only visibility; T4 runner lease; T5
injection/mentions/no authority; T6 credential/egress redaction and host
allowlist; T7 persona/dev/session pack isolation; T8 backpressure and rate
limits; T9 reply/off/draft/post policy and owner confirmation; T10
stop/restart and late-emit rejection. Each is a focused Zeta test with a mock
source; no real token in CI.

## Implementation slices

S1 durable ingress table + transactional append/dedupe/close; S2 target
resolution + room delivery + source tag; S3 manifest `zeta.sources` +
`registerSource` + pack rejection; S4 `ingress.yml` + binding validation +
owner pages ops; S5 supervisor + lease + Team lifecycle hooks; S6 reply bridge
+ brokered HTTP + secret redaction; S7 Team Hub/TUI/pages status +
`docs/plugins.md`/`docs/vibe-mode.md`; S8 a user/example GitHub poll adapter
and a separate serve-only webhook ADR.

## Alternatives

- Each plugin sends directly (`pi.sendUserMessage`): no durable attribution,
  no dedupe, duplicate pollers, bypasses room/role scope.
- A second ingress daemon/service: second deployment, credential path,
  scheduler; contradicts ADR-0139.
- A host polling timer: makes the host a scheduler and duplicates protocol
  retry knowledge.
- Auto-spawn a worker for an unassigned role: violates ADR-0128 and ADR-0112.
- Broadcast to all room members: noise, leakage, implicit fan-out.
- Put bindings in `team.json` v3: mixes machine credentials/runtime state
  with the declarative role catalog; forces a catalog migration.
- Run listeners in worker sessions: duplicate pollers, parked workers,
  persona packs are forbidden from network code.
- MCP-only or webhook-in-core: MCP lacks durable dedupe/routing; webhook needs
  serve, public exposure, HMAC/replay auth, and its own ADR.

## Open owner decisions

1. Machine-level `ingress.yml` vs a non-secret team-local binding file
   (recommend machine-level for P1; credentials never in the repo).
2. Reply confirmation surface for serve/RPC (recommend TUI/HTML only in P1;
   refuse headless posting).
3. Serve/bot host policy (recommend local interactive default; explicit
   opt-in for serve/bot).
4. Reference adapter placement: example/test fixture first (ADR-0158; no
   official plugin program).
5. Webhook transport and retention (closed rows 180 days, open retained) as a
   separate ADR/slice.

## Consequences

- One durable, auditable ingress path instead of per-plugin hidden loops.
- Credentials and external sends stay owner-controlled; workers receive
  bounded, provenance-tagged messages.
- The room log grows with external events; caps and tombstones bound it.
- Adapters are trusted installed code and can leak what they receive; the
  brokered HTTP, least-privilege tokens, and installed-only rule reduce but do
  not sandbox this, and it must be documented.

## Links

- [ADR-0112](0112-team-plan-confirmation.md), [ADR-0128](0128-team-projects-modules-and-role-catalog.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0147](0147-agent-presets-and-groups.md), [ADR-0094](0094-team-persona-plugin-packs.md), [ADR-0178](0178-session-scoped-plugins-and-managed-plugin-page.md), [ADR-0030](0030-im-secret-storage.md), [ADR-0063](0063-message-source-and-active-team-projections.md), [ADR-0158](0158-builtin-example-plugin-and-self-evolution.md), [ADR-0199](0199-bot-team-integration.md)
- [Plugin system](../plugin-system.md), [Vibe and Team mode](../../docs/vibe-mode.md), [Plugins](../../docs/plugins.md), [Pending investigation](../pending-investigations.md)

## References

- `vibe/team-rooms.ts` (`postImIngress`, `appendHostEvent`,
  `requireIngressAgent`), `rooms/db.ts`, `rooms/delivery.ts`,
  `rooms/transport.ts`, `rooms/context.ts`
- `extensibility/plugins/types.ts`, `extensibility/plugins/parser.ts`,
  `extensibility/extensions/types.ts`, `extensions/loader.ts`
- `team/catalog.ts`, `team/config-ops.ts`, `team/role-presets.ts`,
  `team/personas.ts`
- `host-grants.ts`, `tools/channel-send.ts`, `channels/seen-store.ts`,
  `channels/account-lease.ts`
- `prompts/agents/external-liaison.md`
