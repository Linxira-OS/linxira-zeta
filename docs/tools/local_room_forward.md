# local_room_forward

> Forward one existing local room event into another room with provenance.

## Source

- Entry: `packages/coding-agent/src/tools/local-rooms.ts`
- Model-facing prompt: `packages/coding-agent/src/prompts/tools/local-room-forward.md`
- Registration: `packages/coding-agent/src/tools/registry.ts` (`BUILTIN_TOOLS.local_room_forward`), `packages/coding-agent/src/tools/builtin-names.ts`

## Inputs

| Field | Type | Required | Description |
|---|---|---:|---|
| `sourceRoomId` | `string` | Yes | Room that owns the source event. |
| `sourceSeq` | `number > 0` | Yes | Event sequence to relay. |
| `roomId` | `string` | Yes | Destination room. The current agent must be a member. |
| `note` | `string` (non-empty) | No | Optional note placed before the quoted source event. |

## Outputs

- `content[0].type = "text"` — `Forwarded <sourceRoomId> #<seq> as #<newSeq> to room <roomId>.`
- `details.event` — the appended target `RoomEvent`.

## Provenance and boundaries

- The target event body contains the source room, sequence, actor and a quoted
  body. Its `metadata.forwardedFrom` records the source room id/name, optional
  repository root, event id, sequence, actor and timestamp.
- The source and destination may belong to different repository roots in the
  same local room database. The tool reads only the room log; it never reads a
  repository, session transcript or another room's tracking.
- The agent must be a member of the destination room. The source event is
  evidence, not an execution directive.
- Reserved active-Team rooms stay owner-scoped and are rejected as a forwarding
  destination; use their Team API. A Team room may be the source when its event
  is readable by the caller.
- This is an explicit one-shot relay. It does not subscribe, fan out, retry or
  create a cross-repository scheduler.
