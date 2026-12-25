<!-- 本文由 AGENTS.md 规整拆分而来（2026-09），随 merge-playbook/release 流程维护。 -->

# Release & Upstream References

CI/发布机制参考：唯一 workflow、trigger discipline、CI watching discipline、release tag 与 update log、版本线工具，以及上游引用卫生（远端/tag/分支保留策略）。硬性合并规则与品牌注册表见根 `AGENTS.md`；合并操作手册见 `document/merge-playbook.md`；日常编码约定见 `document/dev-conventions.md`。

## Strict pre-release checklist

A green build is not a release review. Every item below is a blocking gate and
must name evidence (commit, run, file, or asset), not a promise.

| Gate | Required evidence |
| --- | --- |
| Source identity | The source SHA is the intended `main` tip; its push run is fully green (not cancelled/skipped); the tag is created only after that run. |
| Upstream baseline | README, `NOTICE`, `THIRD-PARTY-NOTICES.txt`, package metadata, and `document/upstream-sync.md` name the **integrated** OMP/Studio tags. A target tag is labelled target, never current. |
| Conflict surface | An open sync PR is not a baseline. Record its conflict files and owner decisions; do not merge or retag during a release. |
| Scope | `bun scripts/release-scope.ts check --version <version>` passes; every shipped REQ has evidence; deferrals have an owner and re-entry condition. |
| Contracts | Every changed public API/wire/CLI/data/security/release contract has an Accepted ADR (or an explicit owner waiver). ADR `Deciders` names the actual decider. |
| Changelogs | Every affected package `[Unreleased]` has user-visible entries; `UPDATE-LOG.md` has the release entry and baseline sync; no upstream OMP version section remains. |
| Release text | The GitHub release draft has a summary first, then user-visible changes grouped by product surface, then compatibility/known limits, then traceability. No "TBD", "pending", "coming soon", or unsupported claims. |
| Docs sync | README badge and upstream table, `docs/` runtime pages, `docs/zeta-features.md` index, `NOTICE`, third-party notices, and branch registry match the tree. |
| Artifacts | Asset names and counts are checked against `scripts/check-release-asset-names.ts`; npm dist-tags resolve to this version; the desktop/IDE/native assets are the ones actually built from this SHA. |
| Cross-client | TUI, Web pages, and Terminal/TSP share one Host and one session id; send/stop/interrupt is exercised across at least two clients. |
| Post-release | Tag ancestry is proven; GitHub Release and npm are verified; README and `document/upstream-sync.md` are updated in the release commit or an immediate docs commit. |

### Post-tag documentation sync

The tag does not update prose by itself. `scripts/release-v2.ts` currently
updates the README version badge. A release is complete only after the release
commit (or an immediate metadata commit) also updates:

- the README upstream rows for the integrated OMP/Studio tags, without claiming
  an unmerged branch;
- `document/upstream-sync.md` with source tag/SHA, Zeta start, conflict decisions,
  gates, and final merge commit;
- `document/agents/workflow/branch-registry.md` with released branch SHAs;
- the release notes/traceability mapping (ADR → PR → tests → assets);
- any public text that still says “pending”, “next”, or an older integrated tag.

Do not hand-edit a released tag. If the tree and prose disagree, publish a new
patch or a docs-only follow-up; never rewrite history to make the claim true.

## Version line format

Zeta rides **one semver line** across every published surface (14 packages,
catalog keys, Cargo workspace, natives build-version stamp, desktop, README badge,
`crates/*/BUILD.bazel`, and the vendored npm distributions — launcher package,
platform leaves, and the launcher's exact `optionalDependencies` pins).
The format conventions below are enforced by
`scripts/set-version.ts` and verified by `scripts/check-version-consistency.ts`.

| Segment  | Meaning                                                           | Example                         |
| -------- | ----------------------------------------------------------------- | ------------------------------- |
| `x.y`    | Product line. A bump in `y` is a release the update log documents | `1.1`                           |
| `z`      | Patch level on the line                                           | `1.1.19`                        |
| `-<ids>` | **Prerelease** — internal and RC lines only                       | `1.1.20-alpha.1`, `1.1.20-rc.2` |

**Prerelease rules** (semver §9, enforced by the validator):

- Dot-separated identifiers, each a non-empty run of `[0-9A-Za-z-]`;
  a numeric identifier must not carry leading zeros (`rc.01` is rejected).
- No build metadata (`+…`): it does not participate in precedence, so it
  cannot order a release line and is rejected outright.
- Comparison is semver precedence: `1.1.20-alpha.1 < 1.1.20-rc.1 < 1.1.20`.

**Timestamp z (e.g. `1.1.202609231831`) is explicitly not adopted.** It is
valid semver and the tooling accepts it, but it conflates two different axes —
release ordering and build time — so a hotfix that ships after a scheduled
build has no honest number left, and the sentinel/badge strings grow noise.
Build time belongs in the changelog and the git tag, not the version.

**Publishing consequences**:

- The stable line (`npm publish` default dist-tag `latest`) is **numeric
  only**. `zeta update` and `npm i -g @linxiraos/zeta` must never resolve to
  an alpha/rc build.
- A prerelease publish must pass `--tag next` (or `alpha`/`rc`) so it cannot
  win the `latest` tag, and it does not produce GitHub Release assets or the
  desktop installer set — those are stable-line only.
- `cargo`/`Cargo.toml` and the natives line ride the same version string; the
  natives addon carries the stable mechanism symbols
  (`pi_natives_build_version()` + `__piNativesBuildVersion`) with its version
  written as a build-time value stamp (`scripts/stamp-native-version.ts`).
  The per-release `__piNativesVX_Y_Z` sentinel name — and the derivation rule
  that mapped every non-alphanumeric character to `_` (`1.1.20-rc.2` →
  `__piNativesV1_1_20_rc_2`) — was removed upstream in v18.3.3, so there is no
  derived name for the checker and the setter to disagree on.

### Stable release policy (ADR 0072)

Stable releases starting at `1.5.10` follow the normal public workflow without a freeze override. `scripts/release-policy.ts` also preserves the previous treatment of historical versions.

| Version | Tag | npm publish | GitHub Release assets / installers / binaries |
| --- | --- | --- | --- |
| `1.5.1` | no (already public) | no | no |
| `1.5.2` | only with exact owner-review override; default annotated code-only | no | only with the same exact `1.5.2` owner-review override (GitHub stable assets; npm remains 1.5.1) |
| `1.5.3`–`1.5.9` | **yes, annotated and code-only** | no | no |
| `1.5.10` and later stable versions | yes, after the standard gates | yes | yes |

- **One 1.5.2 owner-review asset exception (ADR 0033).** The owner may upload
  GitHub Release assets for exactly `1.5.2` only with matching
  `ZETA_RELEASE_OVERRIDE_VERSION=1.5.2` and a non-empty audit reason. The same
  override keeps `publishAllowed=false`; npm stays on 1.5.1. Without the
  override, 1.5.2 remains code-only. This exception does not alter other versions.
- **1.5.2 asset tag form.** The exact 1.5.2 asset-review release uses the same
  lightweight `v1.5.2` tag form as the published `v1.5.0` / `v1.5.1` tags.
  `release-v2.ts` selects that form from `channel=public`; the annotated tag
  remains mandatory for code-only internal-build tags. The asset tag is never
  rewritten or moved. Legacy `web-ui` archive/migration status is tracked in
  [`legacy-webui-migration.md`](./legacy-webui-migration.md); that is a pointer,
  not a 1.5.2 readiness claim (release readiness stays with the release worker).

- Historical `1.5.2`–`1.5.9` code-only tags remain annotated. ADR-0033 preserves the exact `1.5.2` assets-only review.
- **Default is fail-closed.** `release_metadata` evaluates the policy for the
  tag at HEAD and exposes `publish-allowed` / `assets-allowed` outputs. Every
  publish job (`release_npm`, `release_native_leaves`, editor/ide/main/
  plugin legs) requires `publish-allowed == 'true'`; `release_github` requires
  `assets-allowed == 'true'`. Code-only tags run the build/package chain and skip publishing.
- **Standalone republish workflows** (`main-publish.yml`, `ide-publish.yml`,
  `editor-publish.yml`) validate the manifest version before publishing.
  `scripts/ci-release-publish.ts` enforces the same policy for every invocation.
- The historical `1.5.2` assets-only review still uses the exact version and audit reason. No override is required for normal stable releases.
- **Guard tests.** `scripts/release-freeze.test.ts` covers the historical tag
  cases and the normal stable release path. GitHub CI and the Gitea mirror run it.

### 1.5.10 public-release readiness

[ADR-0071](adr/0071-zeta-1-5-10-public-release.md) selects `1.5.10` for the
next full public release. Run the standard pre-tag gates and publish the
supported GitHub assets and npm packages. Verify the upgrade from npm `1.5.1`.

1. The release source contains the verified official OMP `v18.22.0` merge. Release notes describe the verified support level for `gpt-6.2-astra` and `gpt-6.2-sol`. Evaluate GPT‑6.2 and `v18.22.2` after publishing before deciding whether to integrate that tag.
2. Every requirement in the approved release scope has source and behavior evidence. Each deferral records its approval and re-entry condition.
3. The owner has exercised the features in scope and confirmed their stability. Verify pairing and 2FA on supported clients. Keep the `board` and `calendar` tools. Dedicated pages, page editing, Outlook imports, Android delivery and mobile physical-device acceptance are out of scope.
4. SSH works against a real target across the features in scope.
5. Resolve known bugs affecting the release scope.

Publication requires the verified source CI run and the standard scope and artifact gates. ADR-0072 restores the regular release workflow; ADR-0071 records this version's feature exclusions.

## CI and Release

- GitHub CI is tiered: PR and non-main dispatch runs take the fast path (no
  Rust/cross/native compilation; native addons from main's cache or npm), main
  pushes run the full gate, and release runs skip the test fan-out. See
  [`ci-tiers.md`](./ci-tiers.md).
- **Three release lines (2026-12-02)**: `zetacode` keeps `vX.Y.Z` and the
  runtime npm lockstep group; `zetaide` ships `@linxiraos/ide*` and
  `@linxiraos/editor*` plus the bare `zeta-ide-*` binaries on
  `zetaide-vX.Y.Z`; `Zeta Terminal` ships its Linux/Windows zips on
  `zeta-terminal-vX.Y.Z`. Each component line has its own scope, payload gate
  and GitHub Release. `desktop/` stays frozen and off every line. `1.6.0` is
  reserved for explicit manual owner confirmation, and no component script may
  select it automatically. The migration matrix is
  [historical cutover record](./release-lines.md).
  **Terminal release hold (ADR-0163, 2026-12-18):** the
  `zeta-terminal-vX.Y.Z` line stays prepared but dormant until the Zeta Code
  2.0 release decision. Do not create Terminal release tags, dispatch
  `terminal-release.yml` to publish, attach Terminal assets to a Zetacode
  release, or invoke the Terminal `notify-packages` handoff before then;
  non-publishing P2–P6 validation may continue. Existing published Terminal
  releases remain immutable.
  **Clean-branch pre-1.6.0 gate (ADR-0161/ADR-0162):** before tagging 1.6.0,
  rebuild `main` as owner-only release history, archive the predecessor history
  on `archive/upstream-pre-2.0`, keep old tags/releases immutable, and land
  root `BRANCHES.md`. 1.6.0 ships from the rebuilt `main`; 2.0 Team/TSP work
  starts only after 1.6.0 acceptance and further Zeta-feature hardening.
  For 1.6.0, record Linux and Windows results from the current packaged Zeta
  Terminal host matrix and the separate open SDK/wire check in
  [TSP acceptance](./tsp-acceptance.md).
  A Terminal payload carries the matching `zetacode` in `resources/` (and a
  standalone CLI folder beside the app); the app prefers it over PATH, so no
  npm install or `ZETACODE_PATH` is needed. `agent:renderer` selects TSP or the
  plain TUI for new panes. `terminal-release.yml` builds that CLI for each
  matrix platform before electron-builder packages the zip.
  **Terminal upstream refresh (2026-12-17):** before tagging
  `zeta-terminal-vX.Y.Z`, check the pinned upstream used by the Terminal host
  (currently MyGo in `terminal/mygo-trial/go.mod`) for a newer compatible
  release; if one exists, bump the pin and `go.sum`, update the current-pin
  records, and pass Terminal CI plus host smoke tests before tagging. Record
  an incompatible newer upstream as a deliberate hold with its reason.
- `retired/zetawork/`, `desktop/`, `retired/web-app/` and `retired/web-ui/` are
  outside all active build and publish paths. `zetacode serve` hosts scoped
  fallback pages from `terminal/frontend/zeta-pages/`. See [product surfaces](./agents/surface/surfaces.md).
- `.github/workflows/ci.yml` owns the Zetacode line. The component lines have
  their own root workflows, `.github/workflows/zetaide-release.yml` and
  `.github/workflows/terminal-release.yml`.
- Coding-agent `prepack` rebuilds the bundle, then `check:bundle` executes the
  resulting `dist/cli.js --smoke-test` and compares its embedded source commit
  with `ZETA_EXPECTED_COMMIT`, `GITHUB_SHA`, or the checkout's HEAD. A missing,
  unknown, or stale marker fails packing when a commit is known (REQ-036).
  `--allow-unknown` keeps git-less source packs usable; it cannot override a
  release's expected commit. Operators can run `bun run check:bundle` from
  `packages/coding-agent` to check an existing local dist without rebuilding it.
  The same `prepack` run gates the split bundle before promotion
  (`scripts/check-dist-chunks.ts`, called by `bundle-dist.ts`): every
  `./<name>-<hash>.js` referenced by `dist/cli.js` or `dist/cli-standalone.js`
  must exist under `dist/chunks`. A missing chunk fails packing with the
  referencing entry and expected path instead of publishing a tarball whose
  launcher would die with `Cannot find module './<name>-<hash>.js'`. Run
  `bun scripts/check-dist-chunks.ts [dist]` from `packages/coding-agent` to
  check an existing dist without rebuilding it.
- The root `check` job, **Lint & type check**, runs static guards on ordinary
  and release runs, plus `bun run ci:check:full` on ordinary runs. The Terminal
  frontend and SDK contract have a separate `.github/workflows/terminal-ci.yml`.
- **npm publishing uses trusted publishing (OIDC)**: `permissions: id-token: write`
  in the workflow, cloud-hosted runners, **npm CLI ≥ 11.5.1** (the hard floor for
  `npm publish` OIDC + provenance — an older CLI cannot authenticate through the
  id-token, and the publish silently falls back to a token), Node ≥ 22.14
  (runners already force Node 24). Local dev npm should be at or above the same
  floor (current: 12.2.0). On npmjs.com, bind each package to the repository
  `Linxira-OS/linxira-zeta` and the workflow that executes `npm publish`.
  Workspace packages and native leaves use `ci.yml`.
  The zetaide release workflow dispatches `editor-publish.yml` and
  `ide-publish.yml` for their npm groups. Run
  `bun scripts/setup-npm-trust.ts --dry-run` for the package-to-workflow mapping.
- **No npm tokens, ever (2026-10-19 裁定).** `NPM_TOKEN`/`NODE_AUTH_TOKEN` are
  not used anywhere in this repository: npm is retiring token publishes
  (2FA-bypass tokens lose direct publish in January 2027, account changes from
  August 2026) and a long-lived token in CI is a credential nobody can rotate
  safely. Every publish goes through trusted publishing (GitHub OIDC,
  `id-token: write`).
- **Trusted publishing is a two-step handshake, per package.** Adding the entry
  in the npm UI leaves it `Pending validation` with a deadline; the entry must be
  exercised by one successful publish inside that window or it flips to
  `Expired` — and an expired entry is what a failing publish looks like
  (`404 Not Found - PUT ...`). A brand-new package is bootstrapped **by hand**
  (`npm publish` from a maintainer with 2FA), then the repository + workflow
  file is configured in the npm UI, and only then does CI publish it. Every published package uses the `@linxiraos/*` name —
  no `@linxiraos/*` or legacy names, and no `.zeta` compatibility packages.
- **The `@linxiraos` publish chain is live** (v1.0.9 published 2026-08-19 via
  trusted publishing).
- **Trusted-publisher 配置是逐包的**（v1.1.9 教训：`@linxiraos/pi-natives-win32-arm64`
  首发时 npm 侧无匹配 trusted publisher，OIDC 静默回退到 `NODE_AUTH_TOKEN`，而该
  token 无新包首发权限 → `PUT 404`）。新包第一次发布前，在 npmjs.com 上为该包
  （或账号级默认）配置 Publishing access：Repository `Linxira-OS/linxira-zeta`、
  Workflow filename 按包对应上文的发布 workflow，Environment 留空。工作区发布清单 =
  `workspaces.catalog` 的 `@linxiraos/*` 13 个键 + 2 个已发布 `pi-natives-<tag>`
  leaf（`linux-x64` / `win32-x64`，见 `SHIPPED_LEAF_TAGS`）。
  新 leaf 包出现时同步补 npm 配置。
  `@linxiraos/pi-channels` 随发布线（`release-v2.ts` / `set-version.ts`），
  **必须**把 trusted publisher 绑到 `.github/workflows/ci.yml`，由 `release_npm`
  （workspace `packages` 表，`ci-release-publish.ts`）发布。插件不进入独立 npm
  发布腿：内置 `example-panel` 随 `@linxiraos/zeta` npm 包与 Terminal 二进制分发。
  editor 三包 `@linxiraos/editor` / `@linxiraos/editor-windows-x64` /
  `@linxiraos/editor-linux-x64` 与 ide 三包 `@linxiraos/ide*`
  同属 **zetaide 独立线**（`zetaide-vX.Y.Z`），由
  `.github/workflows/zetaide-release.yml` 触发并 dispatch
  `editor-publish.yml` / `ide-publish.yml`（`ci-release-publish.ts --editor` /
  `--ide`）。载荷是 zetawork 内置编辑器的**编辑器专用入口**
  `termide-editor` 与工作台 `termide`（vendored termide；TTT／Go 载荷
  2026-10-16 退场、包名与链路 2026-10-17 由它接手）。叶包内嵌二进制是入库产物：
  tag 前必须 `cargo build --release --locked -p termide --bin termide-editor`
  （Windows 侧 `--target x86_64-pc-windows-gnu`）并提交进叶包 `bin/`；
  `bun scripts/check-component-versions.ts --line zetaide` 会核对 manifest、
  精确 pin 与二进制内嵌版本，落后即拒绝发布。
  `scripts/set-version.ts --line zetaide` 与
  `scripts/npm-distributions.ts` 注册表（`line: "zetaide"`）负责该线的 bump，
  Zetacode 的 `v*` 发布不再 bump 或上传这些包。

   同一决定落在 CI：`desktop_mac` / `release_binary_hosted` /
   `release_github_verify` / `release_brew` 四个 job 删除，darwin/ARM 矩阵
   leg 与 leaf tag 全部移除。`desktop_linux` / `desktop_windows` 也已删除：
   桌面产物的唯一打包点是 Zeta-only 的 `release_desktop_archives`
   （Windows NSIS 安装器 + GUI-only zip、Linux AppImage + Arch 包）。自
   2026-11-05 zetawork 暂停起，该 job 只保留手动 `build_desktop_archives`。
   Work Studio / Electron 桌面已退役（ADR-0100），不再产生发布资产；`serve`
   只为 CLI、Terminal 与兜底 pages 提供 headless 后端。
   派发路径，普通 release 不再运行它，`release_github` 也不再依赖它的产物
   （见下方损伤类别 5）。

   **方向注记（未实施）**：CLI 与桌面将来可能拆分版本线独立发布——桌面追稳定
   （低频、大版本），CLI 高频快跑。届时 tag/repo 级拆分（如 `cli-vX.Y.Z` 与
   `desktop-vX.Y.Z` 分列 release）需重新推导损伤类别 5 的 needs 链与 preflight
   期待，不要沿用本文件的单 release 假设。

- The `check` job also runs the brand-residue guard
  (`bun scripts/brand/brand-check.ts`, see `document/merge-playbook.md`).
- **Gitea never runs this workflow.** A separate, Linux-only mirror of the
  verification jobs lives in `.gitea/workflows/local-ci.yml` for pre-release
  verification on our own hardware; it contains no release/publish job and
  cannot be triggered by a tag ref. Job map, suites, the drift guard
  (`scripts/check-local-ci-parity.ts`) and the one-time Gitea-side setting are
  documented in `document/local-ci.md`. Release tags are pushed to `origin`
  (GitHub) only — never to the `gitea` remote.

### Release source commits (2026-11-04 ruling)

The release source commit is the commit `release-v2.ts` cuts from; the tagged
release run skips the test fan-out, so the source commit's ordinary push run is
the test evidence.

A follow-up commit that changes **only documentation/metadata** may reuse the
last green runtime commit and skip the duplicate full run:

- Allowed paths: `document/**`, `docs/**`, `README*.md`, `CONTRIBUTING.md`,
  `CHANGELOG.md`, `BRANCHES.md`, `LICENSE`, `NOTICE`, and `.github/MAINTAINERS.md`.
- The last commit that touched runtime code, tests, workflows, configuration,
  lockfiles, generated artifacts, or dependencies MUST have a green `push` run
  on `main`. Record its SHA and run id in `document/upstream-sync.md` or the
  release record.
- Run `bun scripts/release-v2.ts <version> --no-ci-wait`, and state in the
  release record that the diff since the green SHA is docs/metadata only.
- Any file outside the allowed list invalidates the shortcut: wait for the
  normal full CI. A cancelled or skipped run is **not** green, and this
  shortcut never relaxes a test, assertion, or coverage threshold.

This is the same principle as skipping tests on the version-bump commit: the
code was already proven; re-running an identical runtime suite on documentation
is waste, not extra assurance.

### Clean release history (ADR-0161, ADR-0162)

- The default branch is owner-only clean history rebuilt before 1.6.0. The
  predecessor history lives on the non-default `archive/upstream-pre-2.0`
  branch; old tags and GitHub Releases stay on their original commits and are
  never moved or recreated.
- `main` keeps its name so `scripts/release-v2.ts` and all release workflows
  continue to target it. Actions and npm trusted publishing remain bound to
  `Linxira-OS/linxira-zeta` and the same workflow filenames.
- `scripts/check-clean-release-history.ts` is the main branch guard: one root,
  owner-only author/committer identities, no external `Co-Authored-By`
  trailers, no upstream baseline ancestor, and required license/notice/branch
  files present. The clean-main CI job replaces the former upstream
  merge-lineage step; `scripts/check-merge-lineage.ts` stays for archived
  upstream reference work.
- Do not merge or cherry-pick from `archive/upstream-pre-2.0` into `main`.
- New tags (starting with 1.6.0) are created only from the rebuilt `main`;
  `1.6.0` additionally needs explicit owner confirmation. See `BRANCHES.md`.

### Trigger discipline (dual-mode CI: push validates, tagged HEAD releases)

- CI is **dual-mode**. `release_metadata` resolves one output, `is-release`,
  and every job branches on it:
   - **Ordinary mode** (push/PR whose HEAD carries no `v*` tag): the full test
     fan-out runs — `check`, `rust_validate`, `test_workspace`,
     `test_coding_agent_singleton/native/ui/runtime`, `test_ts_native`,
     `test_smoke`, `install_methods`.
   - **Release mode** (`is-release == 'true'`): the test-type jobs above
     (`rust_validate` / `test_workspace` / the `test_coding_agent_*` buckets /
     `test_ts_native` / `test_smoke`) are **skipped** via
     `needs: [release_metadata]` +
     `if: needs.release_metadata.outputs.is-release != 'true'`; the run goes
     straight to the guard job `check` (its workspace type-check step skipped) +
     `bazel_lock` + `native_addons`(+`native_addons_cross`) +
     `install_methods` → `release_gate` → build/publish. `release_gate` counts
     only `failure`/`cancelled` in `needs.*.result`, so skipped test jobs never
     block or greenwash it.
- Precise trigger discipline (push is a quality gate, never a publish path):
   - `push` to `main` runs quality checks only; it never publishes. Only a
     release run — a `v*` tag at HEAD detected by `release_metadata` — enters
     the build/publish chain.
   - Because the release run **skips the tests**, a green push run on the
     **release source commit** (the pre-bump `main` HEAD the release is cut
     from) is a hard precondition before the tag may land. `scripts/release-v2.ts`
     enforces this mechanically: it verifies that commit's push run (`gh run
watch` on the headSha+`event=push` run, poll ≥60 s, max 90 min) and aborts
     without tagging on anything but success — including when no run registers
     (never a silent pass). The bump commit only rewrites versions/CHANGELOG, so
     re-running the suite on it is pure waste; the source commit's green run
     proves the shipped code. Escape hatch: `--no-ci-wait` skips the
     source-commit check (when its greenness is already established).
   - The bump/tag phase runs **no test jobs**: the atomic push's release run has
     `is-release == 'true'`, so the test buckets are skipped — they ran once on
     the source commit. Tests are never re-run for a version bump.
   - The release run lands in the **no-cancel** `release-<sha>` concurrency group
     because its HEAD is the bump commit (`chore: bump version to …`), so a later
     main push cannot cancel it. A tag that does **not** ride a bump commit (e.g.
     a tag placed on a release-PR merge commit and pushed with main) would fall
     into the cancellable `CI-refs/heads/main` group and be cancelled — so never
     push to main while a release run is in flight, and cut releases only through
     `release-v2.ts` (or dispatch a standalone tag with `gh workflow run`).
   - `.github/**` **is** in the `on.push` / `on.pull_request` path filters, so a
     workflow/config change triggers the full run like any other change (it is
     not self-trigger-exempt). A manual `workflow_dispatch` remains the way to
     re-run, or to run with `skip_npm` — never dispatch half-done work.
   - Release runs are entered only through two channels:
      1. `bun scripts/release-v2.ts <version>` — verify the release source
         commit's push run is green → atomic branch+tag push (the branch push
         carries the tag ⇒ release mode: tests skipped, straight to build +
         publish). No separate dispatch: the atomic push **is** the release run.
      2. `gh workflow run ci.yml --ref main` with `skip_npm` — a release-mode
         dispatch that skips publishing (re-runs / 补发).
   - **A tag alone does not start the run.** `ci.yml` listens on
     `push.branches` only (no `tags:` filter); a release run exists because the
     branch push that carries the tag lands on `main` and `release_metadata`
     then sees the tag at HEAD. When the branch is *already* at that commit (a
     driver interrupted after pushing the bump, or a re-cut onto the current
     HEAD), the tag push generates no event and there is no run at all: start
     it with `gh workflow run ci.yml --ref <tag>`, which sets
     `github.ref = refs/tags/v…` and therefore `is-release=true` (1.3.2 ran as
     dispatch `39348637261` for exactly this reason).
   - **Verify npm by the exact version, not by "publish printed a plus line".**
     `npm publish` exits 0 for the big tarballs (`@linxiraos/zeta` ≈ 32 MB,
     `@linxiraos/main` with the platform leaves) several minutes before the
     registry serves them — the write goes through npm's scan queue, so
     `npm view <pkg>@<version>` and the `/-/<pkg>-<version>.tgz` URL 404 in the
     meantime while the smaller packages are already live (1.3.2: the pi-*
     line was visible immediately, `zeta`/`main` appeared ~15 min later).
     Absence right after the run is not a publish failure; re-poll before
     re-publishing, or the retry will collide with the queued write.
   - **Pushing the tag itself triggers nothing**: `on.push` lists `branches:`
     only, never `tags:`. A release run is always a _re-run of that commit's push
     run_ (or the equivalent dispatch above), which is what lets `release_metadata`
     see the tag sitting on HEAD and flip the run into release mode. Fixing a bug
     mid-release therefore means moving the tag onto the commit that carries the
     fix and re-running that commit — the "retagged" case the comments in
     `ci.yml`'s `on.push` path list exist for. Never retag onto a commit whose
     push run was not green: the release run skips the tests, so that SHA's green
     push run is the only proof they ever passed.
   - **The path filters must cover every commit a release can tag.** The source
     commit's push run is a precondition (`release-v2.ts` waits up to 90
     minutes for it), so a final commit that touches only docs, the README,
     `UPDATE-LOG.md` or the flake/nix packaging would match no filter, produce
     no run, and time the wait out with nothing to wait for. `docs/**`,
     `document/**`, `README.md`, `UPDATE-LOG.md`, `nix/**`, `flake.nix` and
     `flake.lock` are listed for exactly that reason — keep them when trimming
     the lists.
- `release_github` waits for `release_gate` and `release_binary` and requires
  `assets-allowed`. `release_native_leaves` and `release_plugin_packages`
  wait for `release_gate`. `release_npm` waits for the CLI and native leaf
  jobs. The automatic npm legs honor `publish-allowed` and `skip_npm`.
  See [stable release policy](#stable-release-policy-adr-0072).
- `check:ts` (and the rest of the local pre-commit gates) remain mandatory
  before every merge/release regardless of mode — the dual-mode skip only
  removes the _duplicated CI_ run, never the local gate. On a release run the
  `check` job still runs its guard steps; only its workspace type-check step is
  skipped (it duplicates the source commit's push run).
- Release evidence is the green push run for the release source commit, or
  the docs-only exception above. Investigate failed jobs before classifying
  them; never substitute an unrelated run.

### CI watching discipline (no polling)

A full release run takes 1.5–2.5 hours. Watching it must not cost agent time
proportional to that: **tight-loop polling is forbidden** — never loop
`gh run view` / `gh api` on a short sleep (60 s or similar) against a running
release; it burns the session on a wall-clock wait and produces no
intermediate decisions.

Allowed patterns, in order of preference:

1. **`run_watch` device (preferred).** In agent sessions with the GitHub
   tool device available, write `{"op": "run_watch", "run": "<run-id>"}` to
   `xd://github` (`{"op": "run_watch", "branch": "main"}` resolves the latest
   run on a branch). It fast-fails on the first failed job and saves full
   failed-job logs to a session artifact for immediate triage — no shell
   polling at all. Retry once on transient `HTTP 502`.
2. **Blocking watch, then detach.** Fire `gh run watch <run-id> --exit-status`
   once (optionally in a background task), stop attending, and act on its
   final output. `gh run watch` long-polls server-side and exits the moment
   the run completes — the sanctioned "stare" tool when the device is not
   available. `scripts/release-v2.ts` does not shell out to `gh run watch`:
   it polls `gh run view` with a 45 s per-call timeout and a five-failure
   ceiling so a hung watch or GitHub 502 cannot block the release forever;
   that is script-internal release work, not agent time, and the script still
   trusts only a completed `success` verdict.
3. **Deferred one-shot checks.** If a delay-based approach is used, it must be
   coarse: at most **two ~3500 s deferred tasks per run**, each waking to read
   the run state exactly once (`gh run view --json status,conclusion`) — never
   a repeating short-interval loop.
4. **Respect the tool's real cap.** If the runtime reports that long-delay or
   long-running background tasks are not permitted, chain multiple single
   delays at the maximum duration the tool actually allows (same one-read
   rule per wake), or skip watching entirely.
5. **Default: don't watch at all.** CI failure notifications arrive by email;
   the human forwards the verdict. After dispatching or pushing a release,
   report what is in flight and stop. Re-engage only on the human's report or
   the completion of a sanctioned watch.

Diagnose a finished run with `gh run view <run-id> --json jobs` (job-level
conclusions first, `--log-failed` second) — one call, not a loop.

### Push discipline on `main` (one push per round)

A push to `main` starts a full run; a second push used to cancel the first
through `ci.yml`'s concurrency group, so a round of "fix, push, fix, push"
could end with **no complete run at all** (2026-10-17: four pushes in one
round, `#1212`–`#1214` all superseded, only the tip's run finished).

Rules:

- **At most one push per landing round.** Whatever a red run surfaces is
  fixed locally first (`merge-gate --gates-only`, clippy for the touched
  crates, the failing bucket), then pushed together.
- **Never push while a run for the same branch is in flight.** Check
  `gh run list --branch <branch>` before pushing.
- **`cancelled` is not a verdict.** Only `success` counts as evidence; a
  cancelled run is reported as "no signal", never as green.
- `ci.yml` now makes **main pushes queue** (`cancel-in-progress` is false for
  `push` on `refs/heads/main`), so even a mistaken second push keeps both
  verdicts. Branch dispatches still supersede each other.

### ADR and requirements gate (pre-tag, mechanical)

The gate is enforced by `scripts/release-scope.ts`, not by hand:

```bash
bun run check:adr
bun run check:reqs
bun scripts/release-scope.ts structural          # cheap, both CI modes
bun scripts/release-scope.ts check --version X.Y.Z
bun scripts/release-scope.ts check --version X.Y.Z --notes release-notes.md
```

- `release-scope.json` declares `releases[X.Y.Z]` with `requirements`, `adrs`
  and `approvedDeferrals`. An empty/missing entry **fails closed**: no public
  version publishes without a declared scope.
- Every listed REQ must be `VERIFIED` or `RELEASED` in
  `document/requirements-ledger.md`, and its evidence must name an independent
  verification surface (`bun test`/`bun run`/a named check/CI run/workflow).
  A bare `PR #123` is a code pointer, not verification; `pending` evidence
  fails. `RELEASED` additionally needs a tag pointer.
- Every ledger row that is `DEFERRED` or `BLOCKED` but not in the scope must be
  listed in `approvedDeferrals` with `approvedBy`, `reason` and
  `reentryTrigger`.
- Every contract ADR listed for the release must be **Accepted**, present in
  `document/adr/README.md`, and cited as `ADR-NNNN` in the generated release
  notes; every scoped `REQ-NNN` must be cited too.
- `scripts/ci-release-notes.ts` prepends the traceability block and refuses to
  write notes for an unscoped public release.

Wiring (no second framework): `scripts/release-v2.ts` runs the gate before the
bump; the CI `release_gate` runs `check --version`; the `check` job runs the
structural pass in **both** modes (release runs skip `ci:check:full`, so ADR /
ledger / scope checks are separate cheap steps); `release_github` re-checks the
generated notes. `check:adr` keeps its structural schema — the full audit lives
here.

A missing ADR, an unverified REQ, or an unapproved deferral is a release blocker,
not follow-up work. The operating contract is
`document/agents/workflow/execution-contract.md`.

### Release tags require an update log

- Every Zeta release tag (`v*`) MUST update the root `UPDATE-LOG.md` in the
  same release: version, date, added/fixed/removed items, and the OMP sync
  baseline (which OMP tag the release is based on, or "not synced"). This is a
  release-blocking rule — do not tag a version without its `UPDATE-LOG.md`
  entry, mirroring the per-package `CHANGELOG.md` requirement.
- `UPDATE-LOG.md` entries are written at release time and committed with (or
  before) the version bump.

### Release-surface damage checklist (pre-tag gate)

每次 release 合并后、push tag 前逐类核对（v1.1.9 首跑即验证：每一类都曾打断发布链）。
按 v1.1.9 实际断裂点编码为机械检查，写入 AGENTS.md Post-Merge Checklist 的 release 面补充：

| #   | 损伤类别                                                                                                                                                                                                                                                                                                                                                                                                                         | 症状                                                                                                                                                                                                                                                   | 机械守卫                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Release asset 名漂移：build 脚本改名（如 `omp-browser-relay-extension.zip` → `zeta-browser-relay-extension.zip`）而 ci.yml 仍引旧名                                                                                                                                                                                                                                                                                              | `Generate checksums` 步骤 ENOENT，GH Release 不创建，下游 verify/brew/npm 全 skipped                                                                                                                                                                   | checksums 前的 `Preflight release assets` 步骤；改名任何 release asset 时全库 grep 旧名                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2   | Artifact 名漂移：upload/download 的 artifact key（`zeta-binary-*`、`native-addons-*`）两侧不一致                                                                                                                                                                                                                                                                                                                                 | download 步骤空集或 digest 错误                                                                                                                                                                                                                        | upload/download `pattern` 成对核对                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 3   | 新 leaf 包（`@linxiraos/pi-natives-<tag>`）首次发布时 npm 侧无 trusted publisher / 无权限 → `PUT 404`                                                                                                                                                                                                                                                                                                                            | `Publish native leaf packages` 失败；主包因 `optionalDependencies` 锁步被 gating 全部不发                                                                                                                                                              | 发版前 npmjs.com 逐包配置 trusted publisher；本地补发用 `scripts/publish-missing-packages.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 4   | 版本线漂移（旧病，保留）：catalog/manifest/sentinel 版本不一致                                                                                                                                                                                                                                                                                                                                                                   | `bun-install` 全 job 死 / `check-version-consistency` 报错                                                                                                                                                                                             | `bun scripts/check-version-consistency.ts` + `bun run check:ts`（AGENTS.md 门槛已覆盖）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 5   | desktop 组装竞态（v1.1.16）：`release_github` 未依赖 desktop jobs，启动时 `zeta-desktop-*` artifacts 尚未上传，下载 0 个安装包，preflight 报 `found 0`                                                                                                                                                                                                                                                                           | `Preflight release assets` 报 `Expected at least 5 zeta-desktop-*, found 0`，GH Release 不创建                                                                                                                                                         | `release_github.needs` 必须含 `desktop_linux` + `desktop_windows`；desktop jobs 改动时核对该 needs 链                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 6   | preflight 期待与矩阵脱节：裁剪/恢复平台时只改构建侧，未同步校验侧                                                                                                                                                                                                                                                                                                                                                                | 稳定报 `Expected at least N ..., found M`；或更糟——校验被删后**静默缺资产**发布                                                                                                                                                                        | 裁剪/恢复任何平台时三处同步：preflight 期待数、checksums glob、release `files:` glob；**严禁删除校验来让发布链通过**（v1.1.16 曾误删 desktop 校验，掩盖断链并漏发桌面版）                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 7   | 手动版本 bump 漏 npm 平台叶包 / 漏叶包 pin（v1.1.16 只 bump launcher；v1.2.0 的 `editor/npm/editor` launcher 升到 1.2.0 而 `optionalDependencies` 的 `@linxiraos/editor-{windows,linux}-x64` 仍钉 1.1.28，PR #119 手工修）                                                                                                                                                                                                       | `zetaide-release.yml` / `editor-publish.yml` 重发已存在版本 → npm 409，run 红；launcher 装出的却是上一版二进制（pin 落后不报错，只在用户侧炸）                                                                                                                            | 全部路径统一走 `scripts/npm-distributions.ts` 注册表：`release-v2.ts` Step 2f / `set-version.ts` Step 3b 同时改 launcher + 叶包 + pins；bump 后 `release-v2.ts` preflight 与 `bun scripts/check-version-consistency.ts` 都会校验 pins；新增发行版必须登记进注册表（未登记的 `@linxiraos/*` pin 直接判红）。**2026-10-16 追记**：`editor/npm/editor` 发行版随 TTT 载荷退场，`npm-distributions.ts` 现只剩 `main` + `termide`；本条的机制与规则不变                                                                                                                                          |
| 8   | release worktree 重解析 lockfile vs CI frozen 安装的不对称（v1.2.0）：`release-v2.ts` 会 `rm -f bun.lock && bun install` 重解析，而每个 CI job 都是 `--frozen-lockfile`，于是类型类依赖的 caret 要到发布时才被抬版本（`@types/bun` 1.4.2 → 1.4.3 放宽 `Subprocess.signalCode`）                                                                                                                                                  | Step 8 `bun run check:ts` 在发布机上首次报错——CI 从未见过该版本（不是"CI 没跑类型检查"：`check` job 一直在跑，只是跑的是旧 types）                                                                                                                     | 类型依赖写死版本：catalog 里的 `@types/*` 全部精确钉版（与已精确的 `@types/bun` 一致），升级走单独 PR，让 CI 的 frozen 安装与 `check:ts` 真正看到新版本                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 9   | 发布 run 被取消（v1.2.0 事故）：tag 落在**非 bump 提交**（如 release PR 的 merge 提交）上并随 main 推送 → concurrency 谓词认不出它是发布 run → 落进可取消的 `CI-refs/heads/main` 组，后续 main 推送把它取消，tag 留下但 GitHub Release / npm 未发                                                                                                                                                                                | 发布 run 中途变 `cancelled`；tag 在、Release 缺失或 npm 缺包                                                                                                                                                                                           | 发布一律走 `release-v2.ts`（tag 必落在 bump 提交上，`chore: bump version to …` 主题即免取消组的判据）；**发布 run 运行期间禁止向 main 推送**；单独补 tag 用 `gh workflow run ci.yml --ref main`（dispatch 在免取消组）；**不要**给 `on.push` 加 `tags: ["v*"]`（同一 SHA 会多出 tag-ref run，重复发布）                                                                                                                                                                                                                                                                                    |
| 10  | 矩阵↔`ASSETS` 脱节（v1.2.0 收尾）**——机制已退役 2026-10-14，见类别 11**：`scripts/ci-build-upload.ts` 的 `ASSETS` 表键多于 `release_binary` 真正构建的那几条腿——三条 arm64（`zeta-cli-linux-arm64`/`-linux-musl-arm64`/`-windows-arm64.exe`）有键无腿，而 arm64 目标仍在 build 脚本里（可构建、未发布）                                                                                                                          | 发布链**最后一环** `Publish to build.stencil.so` 硬失败：`error: missing release binaries: zeta-cli-linux-arm64, zeta-cli-linux-musl-arm64, zeta-cli-windows-arm64.exe`；此时 GitHub Release 与 npm 都已发出，只有 stencil 镜像缺失，run 红在 tag 之后 | ~~上传器 `ASSETS` 表与矩阵两方向硬拦~~ 随上传器一并删除；`scripts/check-release-asset-names.ts` 现只校 CLI 目标 ↔ `release_binary` 矩阵 ↔ 更新器资产名（类别 1/2 的三面）                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 11  | 发布到上游 OMP 基础设施（stencil）：发布链最后一环 `Publish to build.stencil.so` 按设计只接受 `can1357`/`stencil-hq` 的仓库，本 fork 永久无权限（v1.2.0、v1.2.1 同一环连续两次把 run 打红）                                                                                                                                                                                                                                      | `error: create build: HTTP 403 {"error":"only repositories of can1357 or stencil-hq may publish omp builds, not Linxira-OS/linxira-zeta"}`；此时 GitHub Release 与 npm 已发出，run 红在 tag 之后、流程尾部                                             | **规则：Zeta 不向上游构建服务器发布，发行资产只进自己的 GitHub Release**（更新器消费 `zeta-cli-*`）。步骤与 `scripts/ci-build-upload.ts` 已删除；`check-ci-surface.ts` 禁止 `ci-build-upload`/`build.stencil.so` 出现在 workflow（含注释），`check-shared-infra.ts` 把端点标为 `replaced`（`files: []`）——复活即红                                                                                                                                                                                                                                                                         |
| 12  | web-ui（`@linxiraos/zeta-web`）发布腿缺失（2026-10-14 修复）：包已在 npm 上（停在 1.1.5）却不在任何发布路径上——web-ui 不是根 workspace 成员、ci.yml 无对应 job、`set-version.ts` / `release-v2.ts` 也不 bump 它，于是 gateway 一路前进而 Web UI 冻结                                                                                                                                                                             | npm 上 `zeta-web` 长期落后产品线；`zeta serve` 在无 repo web-ui 时回退到 npm 安装，装出的是旧 Web UI 对上新网关（网关 API 漂移即炸）                                                                                                                   | 发布腿 = ci.yml 的 `release_web_ui_packages`（发布前自带 `npm ci` + `next build`：tarball 的 `files` 含 `.next`，裸 `npm publish` 会发出缺失/陈旧的构建）；版本随线由 `set-version.ts` / `release-v2.ts` 一起 bump（`web-ui/package.json` + 其 `package-lock.json`）；**npm 侧 trusted publisher 必须绑 `.github/workflows/ci.yml`**——npm 按"执行发布的 workflow 文件名"匹配，而 web-ui 永不自带 workflow（子目录 workflow 不会被触发），见下方逐包清单；重跑安全：publish 前 `npm view <pkg>@<ver>` 命中即跳过                                                                            |
| 13  | 发布腿缺失（第二种形态，2026-10-14 修复）：包在 Zeta 版本线（`ALL_PACKAGES`）上，却不接进任何发布腿——`@linxiraos/pi-channels` 的行被 **c9b8c2d1413（Merge tag 'v18.3.3' into dev/main）** 的冲突解决从 `ci-release-publish.ts` 的 `packages` 表里整行删掉（`0cd00b412ba` 的 merge-damage 修复没把它捞回来），`@linxiraos/pi-messenger` 则从未接过 CI 发布腿（最后一次发版是本地手工 `scripts/publish-missing-packages.ts` 补发） | 两个包在 npm 上长期落后产品线（`pi-channels` 停 1.1.20、`pi-messenger` 停 1.1.1），而仓库版本线一路 bump；用户装到的 `@linxiraos/pi-channels` / `@linxiraos/pi-messenger` 与仓库里的运行时不是同一版（网关/扩展协议漂移即炸）                          | `pi-channels` 的发布腿 = workspace `packages` 表（`release_npm` 内的 `ci-release-publish.ts`，恢复原行）；`pi-messenger` 的发布腿 = `ci.yml` 的 `release_plugin_packages`（`--plugin plugins/official/pi-messenger` 原样打包插件目录；workspace 表的 `typescript` kind 会做插件消费不了的 declaration emit，故不走该表）；两条腿都登记进 `scripts/brand/ci-surface-registry.ts` 的 `requiresAll` + `needsEdges`（删 job 即 `check-ci-surface.ts` 红）；两者都在 `check-version-consistency.ts` / `set-version.ts` / `release-v2.ts` 的 `ALL_PACKAGES` 里，所以版本线一 bump 就同时校验两包 |

### Third-party notices and upstream attribution (2026-11-16 gate)

Every release artifact MUST ship an accurate third-party declaration, and the
repository MUST name its upstreams with working links:

- Refresh the integrated baselines in `NOTICE` and `THIRD-PARTY-NOTICES.txt`
  in the same round that integrates an upstream tag. A stale baseline is a
  release blocker, not a docs nit: it misstates what the artifact contains.
- `THIRD-PARTY-NOTICES.txt` is copied into desktop archives, Linux packages and
  npm payloads (`scripts/ci-release-publish.ts`). Verify it is present in the
  built artifact, not only in the repository.
- `bun scripts/check-license-map.ts` must pass, and `scripts/release-chain.test.ts`
  must confirm the file is staged.
- `NOTICE` and `README.md` must list OMP, OMP Studio, TermIDE and the credited
  semantic-port sources (Pi, Pi Web, OMP Web) with their repository URLs; the
  Desktop About dialog repeats the same links.
- When an upstream tag is integrated but a newer tag exists, the declaration
  states what is integrated and points at `document/upstream-sync.md` for the
  tracked baseline — never claim a newer tag than the tree contains.

**stencil 上传的退役（`Publish to build.stencil.so` ↔ `scripts/ci-build-upload.ts`，2026-10-14）**：
这曾是发布链的最后一环，也是最"哑"的一环——`build.stencil.so` 是 OMP 上游的构建服务器，按设计只
接受 `can1357`/`stencil-hq` 的仓库；本 fork 提交即被拒（`HTTP 403 "only repositories of can1357 or
stencil-hq may publish omp builds"`），v1.2.0、v1.2.1 两次都在这一环把 run 打红，而 GitHub Release
与 npm 此时已发完，tag 已定、无法用修复后的代码补传（dispatch 跑的是 tag 的树）。**我们永远拿不到
授权，所以正确的处置是删除该步骤，而不是"修好它"**：上传器
（`ASSETS` 表、OIDC `id-token` 用途、`zeta-binary-*` 下载）连同只为它存在的
步骤一并删除，发行资产只进自己的 GitHub Release（更新器消费 `zeta-cli-*`）。防回归由两条机械守卫
兜住：`check-ci-surface.ts` 禁止 `ci-build-upload`/`build.stencil.so` 出现在 workflow（含注释——注释
正是下一步被复活的地方），`check-shared-infra.ts` 把端点标为 `replaced` 且 `files: []`。所以这类
违规宁可在 check job 里红（改 1 行），也不要留到发布尾部。

**版本戳核对必须用绝对路径（本机 PATH 陷阱）**：核对平台叶包/二进制版本戳时，用刚构建
产物的**绝对路径**调用（`"$PWD/packages/coding-agent/binaries/zeta-cli-linux-x64" --version`，
叶包同理）。本机 PATH 上常驻的全局 `zeta.cmd`/`zeta` 是旧版；Git Bash 里用相对/裸命令调用
会命中它而不是刚构建的产物，读出的是**旧版本号**——于是要么报出假红（"版本戳没跟上"），
要么更糟：把旧版当成新版放行。Windows 上尤其容易（`.cmd` shim 优先于同名无扩展名产物）。

**发布完成的判定纪律（v1.1.16 教训）**：同一次 push 会产生两个 workflow 的 run——
主流水线 `CI`（`.github/workflows/ci.yml`，20+ jobs）与 `Zeta Nix`
（`.github/workflows/nix.yml`，单 job，job 名 `Evaluate flake`，即 nix flake 检查）。
**判断 CI 是否通过必须打开 run 核对 workflow 名 + jobs 数**：单 job 的 `Zeta Nix`
run 不是主流水线，不是 CI 绿。v1.1.16 前夕 #30/#31/#32 的"绿"只是
`Zeta Nix`，embed 代码从未被完整验证，合并后 main 立即三 bucket 红。两个
workflow 都绿才算真绿。

**版权面（发行物随带义务）**：根 `LICENSE` 保留上游版权行（Mario Zechner /
Can Bölük / Stencil Labs）并追加 `Copyright (c) 2026 Linxira-OS (Zeta
modifications and additions)`；`desktop/electron-builder.yml` 的
`copyright:` 与其保持同一主体；npm 包的 LICENSE 由 `ci-release-publish.ts`
从根 LICENSE 注入（`legalPayloadFiles`），修改随**下个发布版本**生效——已发布
版本不可覆盖。Vendored 上游目录（termide、uutils 组件等）自己的 LICENSE
文件原样保留，禁止追加或改写；我们的追加只出现在根 LICENSE 与
THIRD-PARTY-NOTICES 汇总。（editor/TTT 同属此列，其目录与 LICENSE 已于
2026-10-16 随 vendored 载荷退场。）

**发布中断后的补发路径**：CI 发布链任何 job 失败后，未发布的包用
`bun scripts/publish-missing-packages.ts`（交互式，EOTP 时浏览器授权）在本地补发核心包；
新 leaf 包在 npmjs.com → package settings → Publishing access 配好 trusted publisher 后，
用 `gh workflow run ci.yml --ref main`（不打新 tag，HEAD 已带 tag 时视为 release）重跑，
已发版本会被 preflight 跳过。npm 源若为镜像，先切官方源再发布、发布后切回
（`npm config set registry https://registry.npmjs.org/` / 回 `https://registry.npmmirror.com/`）。

### Version line tooling (lockstep bump)

Zeta rides **one** version line across every published surface. Never hand-edit
a version: the number lives in more than a dozen places, and any drift is a
release-blocking bug — `zeta update` pins every package to the release version,
so a straggler fails with `ETARGET` (the 1.0.6/1.0.7 era shipped
`natives@1.0.2/1.0.4` while `zeta` rode 1.0.6/1.0.7 and broke the updater).

Always move the version with a script:

| Script                                             | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bun scripts/set-version.ts <version> [--dry-run]` | Move the whole version line. Touches the 15 published `@linxiraos/*` packages, the root `workspaces.catalog` keys, the Cargo workspace version, `desktop/package.json` + its lockfile, and the vendored npm distributions (editor / main / termide: launcher, platform leaves, **and** the launcher's exact `optionalDependencies` pins — a stale pin silently installs the previous release's binary). `release-v2.ts` bumps the same set (`VERSION_ONLY_PACKAGES`). **Does not** touch changelogs, commit, tag or push. |
| `bun scripts/sync-versions.ts`                     | Re-sync every `@linxiraos/*` dependency range to the current package versions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `bun scripts/check-version-consistency.ts`         | Verify the line is consistent (packages, catalog, Rust workspace, natives stamp, desktop app, vendored npm distribution leaf pins, README badge). Run before tagging.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `bun scripts/release-v2.ts <version>`              | The real release: preflight, bump, changelog, consistency check, fixed-subject commit, verify the release source commit's push run is green, atomic branch+tag push (`--no-ci-wait` skips the source-commit check).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Rules:

- Use `set-version.ts` when the version line must move **without** a release
  (local test build, pre-alignment). Use `release-v2.ts` for anything that
  reaches `origin` — it is the only path that produces the
  `chore: bump version to X.Y.Z` subject that CI's release-run concurrency
  group and `selectLatestZetaTag` match on.
- `release-v2.ts` takes an **explicit** version (`1.1.6`); it runs
  `validateExplicitVersion`, so words like `patch`/`minor`/`canary` are not
  valid input there.
- After `set-version.ts`, regenerate the lockfile (`bun install`) or let
  `release-v2.ts` do it — a stale `bun.lock` is the usual npm-publish hazard.
- Running `release-v2.ts` from a **non-root worktree** needs that worktree's own
  dependencies first: `bun install --frozen-lockfile` there before the release
  (and `rm -rf node_modules` after, if the worktree is throwaway). Bun resolves
  workspace packages upward, so without a local install the type and
  consistency gates compile the new sources against the repository root's
  possibly **stale** `node_modules` — "new code + old type definitions" surfaces
  as phantom errors that have nothing to do with the release.
- `scripts/release.ts` is the legacy entry point. Its v1 release pipeline is
  retired: version/bump invocations now forward to `release-v2.ts`, and only
  `watch`/`deps` plus the shared helpers (`selectLatestZetaTag`,
  `validateExplicitVersion`, `watchCI`) remain.
- The workbench platform leaves (`main/npm/main-*`, `termide/npm/ide-*`) ship
  a **committed** binary, and their manifest version moves with the bump. After
  rebuilding a leaf binary, run `bun scripts/stamp-workbench-leaves.ts` and
  commit the stamp beside the binary: `scripts/check-workbench-bundles.ts`
  fails when the stamp is missing, names a version older than the manifest, or
  hashes different bytes — the release must never publish a binary built for
  the previous line under the new version. (A binary rebuilt *ahead* of the
  manifest is fine: that is this repo's ritual, the bump commit catches the
  manifest up.) `release-v2.ts` runs the same guard **after the bump and
  before the commit/tag**, so a stale leaf aborts the release without
  consuming a tag.
- **Suspended distributions:** `scripts/npm-distributions.ts` marks a
  distribution `paused` when its product is suspended (today: `main/`, per the
  2026-11-05 zetawork ruling). A paused launcher, its leaves and its companion
  pins keep the last published version; `release-v2.ts` / `set-version.ts` skip
  the bump, `check-version-consistency.ts` skips its line assertions, and
  `check-workbench-bundles.ts` checks it against its own frozen version instead
  of the repo line. Reviving the product means deleting the `paused` marker and
  running a full bump (this is the one place the single version line is
  deliberately broken, because nothing is published from it).

- **Rebuilding leaves on the Windows workstation:** build inside WSL, not on
  the `/mnt/c` mount. `main/` is copied to a fixed native workspace
  (`/root/zeta-build`), built there, and the binaries are copied back; the
  workspace is removed after the copy. Never point `CARGO_TARGET_DIR` at the
  repo or build a Rust tree through `/mnt/c` — the per-file stat/read cost
  dominates. Configure the WSL side once (crates.io sparse mirror + rustup
  mirror), then:
  ```sh
  # run on Windows; /mnt/c is only the source copy + binary destination
  wsl -d <distro> -- bash -lc '
    rm -rf /root/zeta-build && mkdir -p /root/zeta-build &&
    tar -C /mnt/c/Users/<user>/Documents/GITHUB/zeta \
        --exclude=main/target --exclude=main/.git -cf - main |
      tar -C /root/zeta-build -xf - &&
    cd /root/zeta-build/main &&
    export PATH=/root/.cargo/bin:$PATH &&
    cargo build --release --locked -p zeta-main &&
    cargo build --release --locked -p zeta-main \
        --target x86_64-pc-windows-gnu &&
    cp target/release/zeta /mnt/c/.../main/npm/main-linux-x64/bin/zeta-linux-x64 &&
    cp target/x86_64-pc-windows-gnu/release/zeta.exe /mnt/c/.../main/npm/main-windows-x64/bin/zeta.exe
    rm -rf /root/zeta-build
  '
  ```
  The Windows cross link needs `x86_64-w64-mingw32-gcc` reachable from WSL
  (the repo's ordinary Windows build uses MSVC and is not available on this
  host). `termide` leaves only need a fresh stamp when their binary is
  unchanged.

- `release-v2.ts` rewrites **every** member of the `main/` Cargo workspace in
  `main/Cargo.lock` (not just `zeta-main`): a straggler makes
  `cargo build --locked` in `main/` refuse to run, which takes the workbench
  build legs down with it.

The changelog-side pre-tag gate (`[Unreleased]` completeness, no upstream
version sections, `UPDATE-LOG.md` entry) lives in
`document/dev-conventions.md` § Changelog.

### Workbench bundle layout (zetawork + zetacode + zetaide)

Installing `zetawork` installs the whole suite. `@linxiraos/main` pins
`@linxiraos/zeta` (bin `zetacode`) and `@linxiraos/ide` (bin `zetaide`) as
**companions** in the same `optionalDependencies` block that pins its platform
leaves — same exact version, same optional form (a companion unavailable for
the host must not fail the workbench install; each product's binary stays
inside its own `os`/`cpu`-gated leaf, so a Linux install never drags a Windows
payload). No binary is duplicated between packages.

Where each command lives per install shape (`<root>` = the npm prefix's
`node_modules/@linxiraos`):

| Shape                             | Windows x64                                                                                                                      | Linux x64                                                                                                                                |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| npm install                       | `<root>/main-windows-x64/bin/zeta.exe`<br>`<root>/ide-windows-x64/bin/termide.exe`<br>`<root>/zeta/dist/cli.js` (bin `zetacode`)<br>`<root>/zeta/dist/cli-standalone.js` (bin `zeta`) | `<root>/main-linux-x64/bin/zeta-linux-x64`<br>`<root>/ide-linux-x64/bin/termide-linux-x64`<br>`<root>/zeta/dist/cli.js` (bin `zetacode`)<br>`<root>/zeta/dist/cli-standalone.js` (bin `zeta`) |
| Staged runtime / release archives | `zeta-ide-win-x64.exe`, `zeta-cli-windows-x64.exe`                                                                               | `zeta-ide-linux-x64`, `zeta-cli-linux-x64`                                                                                               |

The staged-runtime row is `packages/coding-agent/binaries/` — the one directory
`scripts/ci-release-build-binaries.ts` stages every product into and
`release_github` uploads from.

**Release surface (zetawork paused 2026-11-05; user ruling 2026-10-18 for
everything else).** Zetacode, zetaide and the packaging-time artifacts ship;
zetawork's TUI and the desktop product do not:

| Product          | Release assets                                                                                                                   | npm                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| zetacode         | `zeta-cli-{linux-x64,linux-musl-x64,windows-x64.exe}`                                                                            | `@linxiraos/zeta`                             |
| zetawork TUI     | — **paused** (2026-11-05): `zeta-work-*` left the build matrix and every release surface                                          | `@linxiraos/main` + the two leaves, only via the manual `publish_zetawork` gate |
| Linxira Zeta desktop (the complete product) | — **paused** (2026-11-05): the installer/AppImage/Arch packaging job is dispatch-only (`build_desktop_archives`)                   | **none** — the GUI never enters the npm chain. Component binaries keep their own `zeta-cli-*` / `zeta-ide-*` names |
| zetaide          | `zeta-ide-{linux-x64,win-x64.exe}`                                                                                               | `@linxiraos/ide`                              |
| editor           | — (cloud component)                                                                                                              | `@linxiraos/editor`                           |
| built-in example plugin | `zeta-plugin-example-<ver>.zip`（自进化示例环境：`scripts/build-example-plugin-zip.ts`，解压即含 `git` 历史） | 内置于 `@linxiraos/zeta` 的 `dist/builtin-plugins/` 与 Terminal 携带的 `zetacode` 二进制；无独立 npm 包 |

The Electron desktop (`zeta-desktop-*`) is gone for good. The zetawork GUI
mode and its installer set are paused with the workbench (2026-11-05): the
formats below describe the packing code that is kept dispatchable, not assets
a release publishes. Windows packaging produces an NSIS per-user installer
(`$LOCALAPPDATA\Programs\zetawork`) that installs the GUI, both companions and
the TUI beside each other, plus the legacy GUI-only zip (exe +
`WebView2Loader.dll`). Linux packaging produces the **Arch package**
(`.pkg.tar.zst`, `pacman -U`) and the AppImage; both install the GUI and the two
companions off PATH (`/usr/lib/zetawork/`, launched by the desktop entry), so
the product keeps exactly three commands: `zetawork`, `zetacode`, `zetaide`.

`release_desktop_archives` (Zeta-only job) assembles those archives from the
CLI and product legs. It is **dispatch-only** since 2026-11-05: a release never
runs it, `release_github` no longer waits on it, and the build matrix no longer
stages the zetawork legs it consumes, so a manual revival must stage
`zetawork-gui-*` / `zeta-work-*` itself. The Zetacode release surfaces hold
only the shipped families (`zeta-cli-*` plus the relay, example-plugin and root
texts); `zeta-ide-*` and `linxira-zeta-terminal-*` belong to their component
releases, and `zetawork` / `zetawork-desktop` are named unshipped so a staged
leg for one fails.
Every asset name carries the numeric version (`v` stripped).

**Windows icon surface** — all shipped `.exe` files (GUI, TUI, `zetacode`,
`zetaide`, `termide-editor`) embed the same committed logo from
`main/crates/zetawork-gui/assets/icon.ico`; the NSIS installer installs that
`.ico` and pins the Start Menu, desktop and Add/Remove icons to it rather than
relying on an Explorer fallback. `bun scripts/check-windows-icons.ts` runs in
the `check` job and, with `--binaries <exe…>`, in every Windows release leg;
it fails on a PE without `RT_ICON`/`RT_GROUP_ICON` or whose icon payload differs from the canonical `.ico`. `windres` resolution is
prefixed-tool aware (`x86_64-w64-mingw32-windres`) because the Ubuntu runner
does not provide a bare `windres`, and release builds panic instead of warning
when the resource cannot be compiled. TermIDE's build script materializes its
committed `.rc` template with an absolute icon path: older `windres` resolves
`ICON` paths against the CWD, while newer ones use the `.rc` directory. Bun's
cross-compiled Windows runtime may also carry its own icon group; the guard
checks the lowest-id group (the one Explorer selects) against the canonical
`.ico`. The NSIS script probes `${SOURCE_DIR}` once and picks the host
separator (`/` on the Linux runner, `\` on Windows) because makensis rejects a
foreign separator in `File` paths. The `win32-x64` zetacode leg runs on
`windows-2022` because Bun applies `windows.icon` only when compiling on
Windows; Linux cross-builds retain Bun's own icon group and no app icon.

### Linux downstream packaging contract (Linxira OS `[linxira]` repo)

From **1.1.19** Zeta ships as a system package in the Linxira OS mainline
(`document/roadmap.md` § P1). **Scope: the `zeta-desktop` shell (with its
bundled `zeta` CLI) only** — the vendored editor npm distribution
(`@linxiraos/editor*`) stays npm-only and never becomes a system package
(it has since retired outright: TTT payload removed 2026-10-16, package name
reserved).
The downstream driver is
`Linxira/packages` → `packages/zetabin` — a **release-asset PKGBUILD**
(`source=` points at the GitHub release asset, no `_commit` pin), wired into
their daily `sync-upstream.py` scanner via an `asset` track mode. Every
official release therefore auto-propagates to `[linxira]`/linxira-update
**only while this contract holds**; breaking any clause silently stalls the
system-package lane (the scanner skips, it does not error).

Frozen clauses — changing any of them requires coordinating with the
Linxira packages maintainers first:

1. **Asset name**: `zeta-desktop-<version>-linux-x64.tar.gz`, produced by
   `desktop/electron-builder.yml` (`artifactName: zeta-desktop-${version}-${os}-${arch}.${ext}`)
   and uploaded by the `release_github` job. The name template is load-bearing
   downstream; do not reformat it.
2. **Byte stability**: release assets are never re-uploaded or overwritten
   after publishing. Downstream reads the GitHub API asset `digest`
   (sha256) and pins it into the PKGBUILD — a re-upload under the same tag
   invalidates the pinned checksum. "Fix a bad asset" means cutting a new
   version, never replacing in place.
3. **Release shape**: stable releases must be non-draft, non-prerelease
   (`release_github` already sets `prerelease:` only for the canary channel —
   keep it that way); the scanner reads `releases/latest` only.
4. **Version identity**: the tag (`vX.Y.Z`), `desktop/package.json`
   (hence `${version}` in every asset name), and the shell's embedded
   version must agree — `check-version-consistency.ts` covers the desktop
   manifest; run it before tagging (release-v2 does).
5. `SHA256SUMS.txt` ships beside the assets (already generated and uploaded
   by `release_github`) as the human-audit copy; the machine source of truth
   is the per-asset API digest.

Post-release self-check (per cut):

- [ ] `gh release view vX.Y.Z` — non-draft, non-prerelease
- [ ] asset `zeta-desktop-X.Y.Z-linux-x64.tar.gz` present, plausible size
- [ ] tag / asset name / embedded desktop version all read `X.Y.Z`

## Upstream Reference Hygiene

Zeta keeps upstream references minimal so the repository stays lean:

- Each upstream remote tracks only its `main` branch
  (`git remote set-branches <remote> main`): no upstream feature, farm, or CI
  snapshot branches are fetched or kept.
- Fetching never auto-follows tags (`remote.<name>.tagOpt = --no-tags` on all
  upstream remotes). Verify integration tags with `git ls-remote` per the
  sync policy, and fetch a specific tag explicitly only when a release sync
  needs it: `git fetch omp-upstream tag v17.2.12`.
- Local tags are curated: OMP tags only for the two most recent versions
  (currently `v18.0.11`, `v18.1.10`), plus `baseline/*` markers and Zeta
  product release tags. All other upstream history is preserved through the
  SHAs recorded in `document/upstream-sync.md`, not through tag refs.
- `origin` (the GitHub remote) is the product truth: the Zeta `main` branch,
  the `sync/omp` mirror, and short-lived `sync/omp-release/<release>` or
  `port/<scope>` integration branches. `temp/` reference clones and local
  scratch branches never reach `origin`.
- Zeta product versions are Zeta-semver, decoupled from OMP version numbers.
  OMP tags are integration baselines recorded in `document/upstream-sync.md`;
  `bun scripts/release-v2.ts <version>` bumps Zeta package versions, not
  OMP-derived ones. See **Version line tooling** above.
- **Cloud backup of upstream refs.** `origin` keeps a `backup/` namespace so a
  corrupted local clone can be rebuilt without re-fetching upstream history:
  `backup/<remote>/main` mirrors each upstream `main`, and
  `backup/omp-tag/<tag>` holds the peeled commit of each OMP release tag.
  Refresh these after every sync (`git push origin
refs/remotes/<remote>/main:refs/heads/backup/<remote>/main` and the peeled
  tag SHAs). `backup/*` never feeds product work; it exists only for
  disaster recovery.
- **Branch/tag hygiene (local and remote).** Keep the branch and tag surface
  minimal — the same rule applies to local refs and `origin`:
   - Local branches are limited to `main`, the `sync/omp` mirror (fast-forward
     to `omp-upstream/main` only), and long-lived product/version branches
     (e.g. `zeta/v1.1.10-17.3.8`). Nothing else is kept locally.
   - Short-lived integration branches (`sync/omp-release/<release>`,
     `port/<scope>`, `port/pi-web/<scope>`, `feat/<scope>`) are deleted —
     local and remote — as soon as they are merged into `main`. Do not leave
     merged branches around "just in case"; their commits are already on
     `main`.
   - Outdated OMP version tags (`v17.x`, older) are deleted locally and never
     pushed to `origin`; `origin` carries only Zeta product release tags
     (`v1.x.x`) plus the `backup/*` namespace.

### Branch naming & retention

Every ref has a fixed shape and a fixed lifetime. The same rules apply to
local refs and `origin`.

**Long-lived (kept indefinitely):**

| Ref                   | Shape                                             | Notes                                                  |
| --------------------- | ------------------------------------------------- | ------------------------------------------------------ |
| Product trunk         | `main`                                            | sole integration target                                |
| Upstream mirror       | `sync/omp`                                        | fast-forward to `omp-upstream/main` only, never edited |
| Stable/version branch | `zeta/v<zeta>-<omp>` (e.g. `zeta/v1.1.10-17.3.8`) | one per shipped Zeta version; kept forever             |
| Backup namespace      | `backup/<remote>/main`, `backup/omp-tag/<tag>`    | disaster recovery; see below                           |

**Short-lived (delete on merge, local + remote):**

| Ref              | Shape                                  | Notes                               |
| ---------------- | -------------------------------------- | ----------------------------------- |
| OMP release sync | `sync/omp-release/<release>`           | deleted as soon as merged to `main` |
| Pi semantic port | `port/<scope>` / `port/pi-web/<scope>` | deleted as soon as merged           |
| Feature branch   | `feat/<scope>`                         | deleted as soon as merged           |

**Development branches (time-stamped, 3-month retention):**

A real development branch that cannot land quickly is named
`dev/<scope>/<YYYY-MM>` — the third field is the creation period, used to
decide when the branch is stale:

- Example: `dev/web-ui/2026-05`, `dev/gateway/2026-08`.
- Default retention is **3 months** from the creation period. A branch older
  than 3 months that is not merged and not actively worked is deleted
  (local + remote). When a dev branch is abandoned mid-flight, delete it
  rather than leaving it to rot.
- The exception is `dev/longtime/<scope>` — explicitly agreed long-lived
  development work that survives past 3 months. Keep it only when its
  retention was consciously decided; do not use `dev/longtime/` as a default.

**Backup retention:**

`backup/omp-tag/<tag>` keeps only the **recent stable OMP release baselines**
(the same two most recent tags that exist locally, currently `v18.1.13` and
`v18.1.14`). Older `backup/omp-tag/` entries are removed once the release
is superseded; full history stays reachable through `backup/omp/main`, which
mirrors `omp-upstream/main`.

- **macOS exit from the release surface (2026-10-01).** macOS is dropped from
  the release surface as of 2026-10-01; the darwin signing/notarization chain
  (`release_binary_hosted` darwin legs, `release_github_verify` codesign,
  `release_brew`) has been removed — restoring it requires rebuilding the
  entire chain. `scripts/ci-macos-sign.sh`,
  `scripts/ci-macos-upload-secrets.sh`, and `macos-entitlements.plist` no
  longer have any workflow references; keep-or-delete awaits an explicit
  decision.
