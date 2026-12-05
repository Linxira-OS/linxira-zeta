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

One IM binding points at a registered main session and chooses a room plus an
inbound recipient. Old rows without `delivery` keep their existing Main-only or
room behavior.

| Room / delivery | Inbound IM | Outbound IM |
|---|---|---|
| none (Main only) | normal user turn in the bound main session | normal assistant output |
| `team`, delivery absent / `main` | one user event in the `team` room; the main gets one coordination turn; workers get no automatic turn | mirrored main/worker room replies |
| `team`, `{ kind: "agent", agentId }` | one user event in the `team` room; that direct first-level child gets a direct turn; the main gets a system coordination event, not a turn | mirrored main/worker room replies |
| `team`, `{ kind: "room" }` | one user event in the `team` room; the main coordinates; no external member selection and no automatic worker fan-out | mirrored main/worker room replies |
| `mains` | one user event in the `mains` room; the main coordinates; workers are never members | mirrored main peer replies |

When `delivery` is present without `room`, the owner's `team` room is implied.
An old row with neither stays Main-only.

The binding stores the room and recipient, not a PM/engineer identity:

```ts
type ImBindingDelivery =
  | { kind: "main" }
  | { kind: "room" }
  | { kind: "agent"; agentId: string };

interface ImBinding {
  // existing fields
  room?: "team" | "mains"; // absent = main-only
  delivery?: ImBindingDelivery; // absent = the bound main; implies team without room
}
```

The bound `sessionId` identifies the owning main session. A first-level target
is resolved through that main: the live registry must still report `agentId` as
a direct child of the main, and the active room must still admit it. Nested
children, another main's worker, an unregistered agent, or a non-member are
explicit errors and write no event. If the main is not live, normal session
materialization runs first; the room route is valid only after Team mode is
active. If Team mode is off, the relay returns an explicit error and does not
silently fall back to a PM/legacy Team database.

### Inbound

- Every room-bound inbound flow appends exactly one `kind: "user"` Team-room
  event with immutable IM provenance: platform, instance, chat/thread, sender,
  message id, and the platform `sentAt` (the durable room log adds its own
  `sentAt`/`seq`). The actor is the host/operator, rendered as the IM user, not
  impersonated as the main agent.
- External platforms cannot address a specific worker or peer; their `@` text
  is body content only, including `@worker`, `@all`, and known member names.
  Binding the chat to a first-level child is an operator action in the TSP/Web
  binding UI, which owns the member list. The external platform never sees or
  addresses that list.
- `main`/absent delivery gives the main the coordination turn and leaves the
  event visible in the room. Workers do not get a turn merely because the
  external message entered the room.
- First-level delivery gives that direct child the direct turn; the main gets a
  system coordination notice event naming the sender and recipient. There is no
  second user event and no fan-out to other workers.
- Room delivery leaves coordination to the main. A worker fan-out requires an
  explicit room policy; none is implied by an external `@all`.
- A room-bound chat refuses routing/session bypass commands; only status,
  language, model (main-scoped) and help stay available. External platforms
  cannot use `!agent use`, `!workspace use`, or `!work workspace:` to bypass
  the binding.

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
their presets. The binding's `room` selects the room and `delivery` selects the
inbound recipient; together they are the only group-routing selectors. This
avoids encoding organization roles into the IM routing schema.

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
- IM binding `room: "team"` posts inbound into the room; the default delivery
  is the main only, and workers get no automatic turn.
- A first-level `delivery` gives the direct child the turn, writes a main
  coordination notice event, and rejects nested/foreign/unregistered workers.
- A room `delivery` keeps the main as coordinator and never fans out to every
  worker from external `@all`.
- IM binding without `room` keeps main-only behavior; an old room binding
  without `delivery` keeps its previous main-target behavior.
- `mains` admits main sessions only and rejects first-level targets.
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
