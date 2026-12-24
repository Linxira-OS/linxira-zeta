# 0128. Team projects, modules, and a durable role catalog

- **Status:** Accepted
- **Date:** 2026-12-10
- **Deciders:** Zeta owner
- **Links:** [Team runtime](0037-team-runtime-governance.md), [Team worker tree (0038, superseded in part by 0112)](0038-two-lane-agent-hierarchy.md), [durable roles](0127-vibe-roles-are-durable.md), [Team layout](../../packages/coding-agent/src/team/paths.ts)

## Context

Team mode currently assumes one filesystem shape: `<team>/repos/<repo>` plus
`<team>/worktrees/<repo>/<worker>/<home|task>`. That covers a Git repository,
but it does not model the four shapes we actually need:

- one team owns several repositories;
- one team owns exactly one repository;
- one very large repository is split into modules with separate owners;
- a project is not code at all (documents, assets, research notes).

`vibe_spawn` now enforces one worker per durable role (ADR-0127), but a role is
still a free-form string. A caller can declare `registry-fix` for one task and
`registry-audit` for the next, so the role space still fragments. The runtime
also has no project or module identity, no path-scoped write lease, and no
non-Git workspace adapter.

The schema authority today is `.zeta/team.json`
(`TEAM_SCHEMA_VERSION = 1`), which stores only `teamId` and `name`. The
repository/worktree layout is discovered from directories, not declared.

## Decision

### 1. Team schema v2: projects, modules, roles, policy

`.zeta/team.json` gains a v2 schema. The marker remains the single source of
truth; no second database.

```json
{
  "schemaVersion": 2,
  "kind": "team",
  "teamId": "…",
  "name": "linxira",
  "projects": [
    {
      "id": "zeta",
      "name": "zeta",
      "kind": "git",
      "root": "repos/zeta",
      "modules": [
        { "id": "cli", "paths": ["packages/coding-agent/**"] },
        { "id": "terminal", "paths": ["terminal/**"] }
      ]
    },
    {
      "id": "handbook",
      "name": "handbook",
      "kind": "docs",
      "root": "docs/handbook",
      "modules": [{ "id": "adr", "paths": ["adr/**"] }]
    }
  ],
  "roles": [
    {
      "id": "registry",
      "purpose": "repository registry and governance metadata",
      "lifecycle": "resident",
      "scopes": [{ "projectId": "zeta", "modules": ["cli"] }],
      "write": true
    },
    {
      "id": "integrator",
      "purpose": "cross-project integration and release staging",
      "lifecycle": "resident",
      "scopes": [
        { "projectId": "zeta", "modules": ["cli", "terminal"] },
        { "projectId": "handbook", "modules": ["adr"] }
      ],
      "write": true
    }
  ],
  "policy": {
    "defaultLifecycle": "ephemeral",
    "maxResidents": 8,
    "allowCrossProjectRead": true,
    "requireModuleScope": true
  }
}
```

Rules:

- `projects[].kind` is `"git" | "dir" | "docs"`. `git` keeps the existing
  worktree layout; `dir` and `docs` use a workspace adapter (below).
- `projects[].modules[]` are the only unit of path ownership. `paths` are
  project-relative globs; modules in one project must not overlap. A
  root-wide module (`**`) is allowed only for an integration role.
- `roles[]` is the catalog. Every role has a non-empty `purpose`, a
  `lifecycle`, at least one scope, and an explicit `write` flag.
- `roles[].scopes[]` is how one role spans repositories or modules. Ordinary
  roles name one project; integration roles may name several.
- `policy.defaultLifecycle` is `"ephemeral"` for new one-shot work; a resident
  role must say `"resident"` explicitly. `maxResidents` is a hard admission
  cap. `allowCrossProjectRead` defaults to `true`; writing never crosses a
  role scope.
- `role` and `project` ids are slugs (`[a-z][a-z0-9-]{0,31}`); display names
  are separate. Assignment text never becomes an id.

### 2. The catalog is the only source for spawn

`newRole` is removed from `vibe_spawn`. Spawn accepts only a role id that is
already present in the catalog; an unknown role fails with the list of
available roles. Role creation and scope changes go through the lead-only
`team_config` tool (and the equivalent `/team project` / `/team role`
commands):

```text
team_config { op: "project.put", project: { id, name, kind, root, modules } }
team_config { op: "project.list" }
team_config { op: "role.put", role: { id, purpose, lifecycle, scopes, write } }
team_config { op: "role.list" }
team_config { op: "team.upgrade" }
```

`team_config` is a write tool, available only to the Team owner. Workers
cannot call it. The catalog write is one atomic `team.json` replacement
(temp file + rename), validated before writing.

### 3. Workspace adapters

- **Git projects** keep the existing
  `<team>/worktrees/<project>/<role>/<home|task>` worktrees. A role's module
  scopes restrict which paths inside that worktree it may write.
- **dir/docs projects** do not create Git worktrees. The adapter creates a
  per-worker copy-on-write workspace under
  `<team>/worktrees/<project>/<role>/<home|task>` (or a hardlink/reflink copy
  where the OS supports it). The worker edits the copy; accepted changes are
  integrated back by the lead or an integration role. An optional
  `inPlace: true` project setting edits the root directly and relies on the
  lease/advisory guard instead of isolation.
- **Monorepo modules** use a Git worktree at repository level. File-tool
  writes are hard-denied outside the role's module paths. Shell writes cannot
  be perfectly blocked without an OS sandbox, so the runtime records the
  post-turn changed-path set; any path outside the role scope is a lease
  violation and must be reverted or explicitly approved before integration.
- **Non-code projects** are first-class: `kind: "dir" | "docs"` requires no
  Git, no build command, and no `package.json`. Acceptance is a file/artifact
  diff, not a test run. Project `checks` are optional commands.

### 4. Write leases and path scopes

The existing "one live session per worktree" lease becomes a durable
`LeaseManager` keyed by `projectId + module ids`:

- one writer per project/module pair in the same team;
- lease records persist under `<team>/.zeta/team/leases/` with owner session,
  pid, host and heartbeat; stale records are reclaimable after a timeout;
- a role may hold leases only in its declared scopes;
- read access follows `allowCrossProjectRead`; a write outside a lease fails
  the file-tool guard, and shell-detected out-of-scope paths are reported as
  violations;
- integration roles may request multiple leases, one per scope.

### 5. Migration and compatibility

- `TEAM_SCHEMA_VERSION` becomes `2`. A v1 marker remains readable.
- `team.upgrade` is idempotent: it creates a v2 marker with one `git` project
  per `<team>/repos/<repo>` (module `root`, paths `["**"]`) and seeds roles
  from live/parked worker identities. A worker whose project cannot be
  resolved gets a `legacy` role with `scopes: []`; `vibe_send` still works,
  but a new generation or spawn requires a real scope.
- A v1 team cannot spawn new workers until `team.upgrade`; this prevents the
  old free-form role path from bypassing the catalog. Existing workers keep
  running and remain addressable.
- v2 readers reject unknown fields only when they would change semantics; the
  marker is versioned, not silently coerced.

### 6. Team Hub and observability

Hub/`vibe_list` rows add `project`, `module(s)`, `lease`, `lifecycle`,
`generation`, and `last summary`. `/team status` reports unbound workers,
out-of-scope changes, stale leases, and resident-cap pressure. Role retirement
is a tombstone, not a delete: history and transcripts remain addressable.

## Consequences

- A Team can be multi-repo, single-repo, monorepo-modular, or non-code without
  a second orchestrator or a second registry.
- A task can no longer create a role; the lead must define a durable module
  role first. The "one task, one agent" failure mode is structurally
  impossible unless the lead deliberately edits the catalog.
- Git worktrees still isolate Git projects. Non-Git isolation costs a copy or
  an explicit in-place risk; the ADR chooses copy-on-write by default.
- Module-scoped write denial is exact for file tools and audited for shell.
  Full shell confinement needs an OS sandbox and is deliberately not promised.
- Existing teams need one `team.upgrade`; this is a one-time state change, not
  a file move.

## Alternatives

- **Prompt-only role discipline** — rejected: already produced task-shaped
  roles under ADR-0127.
- **Per-task ephemeral workers** — rejected: loses context and makes the
  worker population track task count.
- **Implicit reuse of a same-role worker** — rejected: a wrong module owner
  can receive an assignment silently.
- **Separate project registry database** — rejected: `team.json` stays the
  single auditable source; large runtime state belongs in leases/session
  stores, not the catalog.
- **Copy every non-Git project on every turn** — rejected for large
  document trees; per-worker copy-on-write plus an optional in-place mode is
  the bounded compromise.

## Acceptance

- Schema parse/validate/write tests for v2, plus idempotent v1→v2 upgrade.
- Spawn rejects an unknown role and a role without a scope; a duplicate role is
  refused naming the existing worker id (ADR-0127), so no second worker is
  created.
- A role can read across projects but `edit`/`write` outside its module paths
  fails; shell changes outside scope are reported after the turn.
- A `dir`/`docs` project spawns without Git and produces a workspace copy.
- A multi-project integration role can hold two module leases.
- Hub/`vibe_list` show project, module, lease and lifecycle, and a retired
  role remains addressable for history.

## Non-goals

- Organization ranks, reporting lines, or a second Team database.
- A second worker executor; the Vibe runtime remains the only one.
- Automatic merge/acceptance of out-of-scope changes.
- A network-facing project catalog service.

## Links

- [Team layout](../../packages/coding-agent/src/team/paths.ts)
- [Team entry guard](../../packages/coding-agent/src/team/entry.ts)
- [Git catalog](../../packages/coding-agent/src/team/git-catalog.ts)
- [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts)
- [Vibe control tools](../../packages/coding-agent/src/tools/vibe.ts)
