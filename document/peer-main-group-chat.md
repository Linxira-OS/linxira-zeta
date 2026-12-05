# Peer main group chat and IM binding

> **Status:** Design target. PM/Leader/Secretary are removed; this is the
> replacement collaboration model. No PM, no permanent coordinator rank.

## 1. Room model

The active Team room is a **group chat between one main session and its
first-level subagents**:

```text
team_<teamKey>
├── main session (owner)
├── direct subagent A
├── direct subagent B
└── direct subagent C
```

- Membership is reconciled from the Vibe owner scope and direct children only.
- A first-level subagent may itself spawn nested subagents; **nested agents never
  join the parent's `team` room automatically**.
- Nested agents stay private to their parent. If they need a room, the parent
  may explicitly create a separate room later; the top-level room must not
  become a recursive org chart.
- `mains_<teamKey>` is a separate peers room for registered main sessions only;
  no worker is ever admitted.
- A room is a log and delivery surface, not an executor. Task fan-out remains
  `task`/`workpool`.
- Room messages carry no authority: no tool/mode/spawn/kill permission; each
  agent's home repository and instructions stay authoritative.
- Room events never enter session JSONL; the room log is the source of truth.

## 2. IM binding

One IM binding points at the main session and chooses one of two routing modes:

| Binding mode | Inbound IM | Outbound IM |
|---|---|---|
| `main` (default) | normal user turn in the main session | normal assistant output |
| `team` | user event in the `team` room | mirrored main/worker room replies |
| `mains` (optional) | user event in the `mains` room | mirrored main peer replies |

The binding stores the room mode, not a PM/engineer identity:

```ts
interface ImBinding {
  // existing fields
  room?: "team" | "mains"; // absent = main-only
}
```

The bound `sessionId` identifies the main session. If it is not live, normal
session materialization runs first; the room route is valid only after Team
mode is active. If Team mode is off, the relay returns an explicit error and
does not silently fall back to a PM/legacy Team database.

### Inbound

- `team`/`mains`: append one host-authored room event with IM provenance
  (platform, instance, chat, message, sender), then deliver it to the main by
  default. An explicit `@worker`/peer mention routes only to that direct member;
  `@all` (or the room's own name) notifies every eligible member.
  default. External platforms cannot address a specific worker or peer; their
  `@` text is body content and only the bound main receives the event. Specific
  member selection belongs to the TSP/Web room UI, which owns the member list;
  external platforms never see or address that list.
- The event is authored by the host/operator, not impersonated as the main
  agent. Existing `postForwardedIm` may carry provenance, but the actor must be
  rendered as the IM user.
- Nested agents are never recipients of the parent's group event, and a mention
  that names one falls back to the main rather than fanning out.
- A room-bound chat refuses routing/session bypass commands; only status,
  language, model (main-scoped) and help stay available.

### Outbound

- Every visible room event authored by the main or a first-level worker is
  mirrored to the bound IM chat with a stable sender label (main / worker role).
- Do not mirror internal ambient notices, delivery failures, or nested-agent
  messages into the top-level IM chat.
- A worker reply already delivered to the room is not separately sent as a
  session assistant turn; this avoids duplicate messages.
- If the binding is `main` mode, only the main session's own output is sent.
- If the IM chat is also bound to a worktree/engineer session, the group binding
  is explicit and mutually exclusive with the old PM/engineer targets.

### IM profile location

`ImTarget` keeps `workspace` only. Remove `team-pm` and `engineer` targets and
their presets. The binding's `room` field is the only group selector. This avoids
encoding organization roles into the IM routing schema.

## 3. Membership boundaries

`syncMembers(owner, workers)` must:

- accept only direct children of the owner;
- reject a worker already admitted to another Team source scope;
- retire members that are no longer direct children;
- never recurse into a worker's children;
- keep `mains` restricted to registered root agents.

## 4. Delivery

- Durable room log assigns `seq` and `sentAt`.
- Live delivery uses `IrcBus`/mesh; offline recipients use mailbox + wake.
- `direct` may queue/wake; `ambient` is injected at the next safe tool-call
  boundary; no message interrupts an in-flight tool call.
- The sender never chooses internal state of the receiver.
- Duplicate delivery is idempotent by room/seq.
- Room replies use `replyTo`; a reply is a new event, not a direct task.

## 5. Tests

- main + two direct workers: both join the group; nested child of worker does
  not.
- a second worker's child cannot be admitted to the parent room.
- IM binding `room: "team"` posts inbound into the room and delivers to main +
  direct workers, not nested agents.
- IM binding without `room` keeps main-only behavior.
- `mains` admits main sessions only.
- outbound mirror labels the main and worker, does not duplicate worker session
  output.
- Team mode off with a room binding fails explicitly; no local legacy DB read.
- PM/Leader/Secretary commands and targets are absent from the command registry
  and IM schema.

## 6. Non-goals

- No recursive organizational tree.
- No PM/Leader/Secretary aliases.
- No second scheduler.
- No automatic forwarding between rooms.
- No authority transfer through chat.
