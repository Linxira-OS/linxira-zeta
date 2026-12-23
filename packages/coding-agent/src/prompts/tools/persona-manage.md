# persona_manage

Create, edit, enable/disable, and delete first-level Team personas and their versioned identity packs on the user's behalf. The Team main represents the user; workers and nested sessions never receive or may call this tool.

Personas live as versioned data under `<teamRoot>/.zeta/personas/<id>.json`, not as anonymous prompt text. Every change appends a durable audit record (persona id, revision, identity hash, actor, timestamp) under `<teamRoot>/.zeta/personas/audit.jsonl`.

- `list` — every Team persona with role, enabled state, revision, identity hash, and active pack hash/revision.
- `get` — one persona by `id`.
- `create` — requires a slug `id` and non-empty `instructions` (the initial identity pack). Optional `role` (defaults to `id`; validated lowercase role-catalog slug), `name`, `description`, `skills`, `model`, `thinking`, `memoryScope` (`team` default or `global-taste`), `workingFolder` (Team-relative, no `..` or absolute path), and `responsibility`. The role is registered in the Team catalog as an ephemeral, read-only role so `vibe_spawn`/`/team spawn` can address it; a role the catalog already defines keeps its own lifecycle, write scope and scopes.
- `update` — change any of `role`, `name`, `description`, `instructions`, `skills`, `model`, `thinking`, `memoryScope`, `workingFolder`, or `responsibility`. Pass `null` to clear optional fields. The persona and identity pack revisions increment.
- `enable` / `disable` — toggle whether the persona and its pack are loaded by new sessions. Disabled personas stay readable in the journal/history; their pack is not loaded for new sessions.
- `delete` — remove the persona record and its persona data directory, and retire (tombstone) the write-less ephemeral role it registered. Existing transcripts and the audit journal stay readable; new sessions do not load the deleted persona pack; a Team-defined role is not revoked.
- `audit` — recent audit records (`limit`, default 50).

A Team main may also use `plugin_manager` inside a first-level persona session to scaffold, validate, load, reload, and discard that persona's scoped plugin pack. Promotion/export remains a user CLI action. Nested workers cannot manage personas or packs.
