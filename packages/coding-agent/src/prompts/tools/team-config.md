Manage the Team catalog in `.zeta/team.json` (schema v2). Lead-only; workers cannot call it.

Operations:
- `project.put { project }`: create/update a project `{ id, name, kind: "git" | "dir" | "docs", root, modules: [{ id, paths: [globs] }], inPlace?, checks? }`. Module paths are project-relative globs and must not overlap. `git` projects use worktrees; `dir`/`docs` use a copy-on-write workspace (or `inPlace: true`).
- `project.list`: show projects and modules.
- `role.put { role }`: create/update a catalog role `{ id, purpose, lifecycle: "resident" | "ephemeral", scopes: [{ projectId, modules }], write }`. Role ids are slugs (`[a-z][a-z0-9-]{0,31}`); every role needs a non-empty purpose and at least one scope. A root-wide (`**`) module is allowed only for an integration role spanning multiple projects. To retire a role, pass `{ id, retired: true, reason? }` (or the full role with `retired: true`): retirement is a tombstone, never a delete; history and transcripts stay addressable.
- `role.list`: show roles (including retired tombstones). A role id that matches a bundled preset slug (for example `release-manager`, `external-liaison`, `engineer`) is shown with `preset=<slug>` and its declared `grants=…`; that preset's task contract, tools, spawns and TODO ownership then apply to its workers. The catalog still owns `write` and scope — a preset never widens them — and declared grants still require the host to grant the capability.
- `team.upgrade`: idempotently migrate a v1 marker to v2 (one `git` project per `repos/<repo>`, roles seeded from live/parked workers; unresolvable workers become the `legacy` role with no scope). A v1 Team cannot spawn new workers until upgraded.

Writes validate the whole catalog and replace `team.json` atomically. `vibe_spawn` accepts only catalog role ids; unknown/retired roles fail with the available role list.
