## [Unreleased]

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [19.3.0] - 2026-11-28

### Breaking Changes

- Removed unused public exports from `@oh-my-pi/pi-mnemopi/config`.

### Fixed

- Fixed repeated timeouts when rebuilding local embeddings for large memory backlogs ([#18559](https://github.com/can1357/oh-my-pi/issues/18559)).
- Fixed an issue where some recovered memory databases could exceed the configured working memory limit and retain expired memories ([#20808](https://github.com/can1357/oh-my-pi/pull/20808) by [@sjawhar](https://github.com/sjawhar)).

## [19.1.0] - 2026-11-21

### Fixed

- Improved diagnostics when a configured embedding provider fails, making provider errors visible in logs while preserving the existing fallback behavior.

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [1.5.42] - 2026-12-26

- No user-visible changes.

## [1.5.41] - 2026-12-25

- No user-visible changes in this release.

## [1.5.40] - 2026-12-24

- No user-visible changes in this release.

## [1.5.39] - 2026-12-24

- No user-visible changes in this release.

## [1.5.38] - 2026-12-23

- Repository metadata now names the canonical `Linxira/linxira-zeta` GitHub repository so npm trusted publishing and provenance checks match GitHub Actions.

## [1.5.37] - 2026-12-22

- Version follows the Zeta 1.5.37 release; no package-specific user-facing change.

## [1.5.36] - 2026-12-22

- Version follows the Zeta 1.5.36 release; no package-specific user-facing change.

## [1.5.35] - 2026-12-20

- Version follows the Zeta 1.5.35 release; no package-specific user-facing change.

## [1.5.34] - 2026-12-20

### Fixed

- Page-size detection spawns `getconf` hidden on Windows so database startup never flashes a console window.

## [1.5.33] - 2026-12-17

- Version follows the Zeta 1.5.33 release; no package-specific user-facing change.

## [1.5.32] - 2026-12-17

- Version follows the Zeta 1.5.32 release; no package-specific user-facing change.

## [1.5.31] - 2026-12-15

- Version follows the Zeta 1.5.31 release; no package-specific user-facing change.

## [1.5.30] - 2026-12-14

- Version follows the Zeta 1.5.30 release; no package-specific user-facing change.

## [1.5.29] - 2026-12-14

### Fixed

- Released with Zeta 1.5.29; no package-specific API change.

## [1.5.28] - 2026-12-13

### Fixed

- Released with Zeta 1.5.28; no package-specific API change.

## [1.5.27] - 2026-12-12

### Changed

- Released with Zeta 1.5.27; no package-specific API change.

## [1.5.26] - 2026-12-11

### Changed

- Released with Zeta 1.5.26; no package-specific API change.

## [1.5.25] - 2026-12-10

### Changed

- Released with the 1.5.25 line; no user-visible change in this package.

## [1.5.24] - 2026-12-09

### Changed

- Released with the 1.5.24 line; no user-visible change in this package.

## [1.5.23] - 2026-12-06

### Changed

- Kept memory runtime contracts aligned with the Zetacode 1.5.23 release.

## [1.5.22] - 2026-12-05

### Changed

- Kept package metadata and runtime contracts aligned with the Zetacode 1.5.22 release.

## [1.5.21] - 2026-12-03

### Changed

- Maintained memory lifecycle compatibility for the 1.5.21 runtime.

## [1.5.20] - 2026-12-01

### Fixed

- Restored cwd-move memory lifecycle, warnings, and extraction projections.

## [1.5.19] - 2026-11-30

### Changed

- Version 1.5.17 lockstep release; no package-specific source change.

## [1.5.19] - 2026-11-30

### Changed

- Kept local memory indexing on the Zeta session and agent-directory contracts.

## [1.5.16] - 2026-11-28

### Changed

- Version 1.5.16 lockstep release; no package-specific source change.

## [1.5.15] - 2026-11-27

### Changed

- Aligned with the OMP 19.2 runtime merge and the Zeta 1.5.15 version line.

### Fixed

- Fixed `MNEMOPI_<LABEL>_WEIGHT` and `MNEMOPI_TIER<N>_WEIGHT` having no effect on recall ranking ([#13824](https://github.com/Linxira-OS/linxira-zeta/pull/13824) by [@sjawhar](https://github.com/sjawhar))

## [1.5.15] - 2026-11-27

### Fixed

- Fixed polyphonic recall ranking unrelated memories above relevant ones when the query shared only a common word such as "that" with an extracted fact subject ([#15512](https://github.com/Linxira-OS/linxira-zeta/issues/15512)).

## [1.5.13] - 2026-11-21

### Changed

- Included in Zeta 1.5.13; no package-specific user-visible changes.

## [1.5.12] - 2026-11-20

### Changed

- Included in Zeta 1.5.12; no package-specific user-visible changes.

## [1.5.11] - 2026-11-20

### Changed

- Released as part of Zeta 1.5.11; no package-specific user-visible changes.

## [1.5.10] - 2026-11-19

### Added

- Added configurable embedding query prefixes and input types for instruction-tuned and asymmetric embedding models, including Qwen3-Embedding, E5, and NVIDIA NIM.
- Added the `embeddings.onRequestFailed` callback, allowing hosts to handle and surface failed embedding API requests.

### Changed

- Improved file memory bank performance by reducing unnecessary disk synchronization during checkpointing, lowering per-turn I/O overhead for banks shared across multiple processes.

## [1.5.2] - 2026-11-13

### Fixed

- Fixed fact extraction storing decimals, prices, and IP-address fragments as `version` facts and leaving symbols such as `→` in `metric` fact keys ([#18886](https://github.com/Linxira-OS/linxira-zeta/issues/18886))

## [1.5.1] - 2026-11-10

- Released as part of Zeta 1.5.2 asset review; no package-specific user-visible changes.

## [1.5.0] - 2026-11-09

- Released as part of Zeta 1.5.0; no package-specific user-visible changes.

## [1.4.13] - 2026-11-08

- Released as part of Zeta 1.4.13.

## [1.4.12] - 2026-11-08

- Synced with upstream OMP v18.18.0.
- Released as part of Zeta 1.4.12; no package-specific user-visible changes.

## [1.4.11] - 2026-11-06

- Released as part of Zeta 1.4.11; no package-specific user-visible changes.

## [1.4.10] - 2026-11-05

- Released as part of Zeta 1.4.10; no package-specific user-visible changes.

## [1.4.9] - 2026-11-03

- Synced with upstream OMP v18.18.0.

## [1.4.7] - 2026-10-30

- Synced with upstream OMP v18.18.0.

## [1.4.5] - 2026-10-28

- Synced with upstream OMP v18.18.0.

## [1.4.4] - 2026-10-26

- Released as part of Zeta 1.4.4; no package-specific user-visible changes.

## [1.4.3] - 2026-10-25

- Released as part of Zeta 1.4.3; no package-specific user-visible changes.

## [1.4.2] - 2026-10-24

- Version alignment with the 1.4.2 release line (no behavioral changes).

## [1.4.1] - 2026-10-23

- Version alignment with the 1.4.1 release line (no behavioral changes).

## [1.4.0] - 2026-10-21

- Version line moves to 1.4.0 with the rest of the suite; no user-visible change in this package.

## [1.3.2] - 2026-10-19

- Version line moves to 1.3.2 with the rest of the suite; no user-visible change in this package.

## [1.3.1] - 2026-10-19

- 版本线推进至 1.3.1；本版无独立用户可见变化。

## [1.3.0] - 2026-10-18

### Fixed

- Fixed a failing `mnemopi` CLI command or MCP memory call dropping the embeddings of memories it had just stored ([#15804](https://github.com/Linxira-OS/linxira-zeta/pull/15804) by [@yuzu-octopus](https://github.com/yuzu-octopus))

## [1.2.0] - 2026-10-12

- Fixed proactive linking freezing the host for seconds per stored memory on large banks; a memory's graph links are now written in one commit instead of one per link ([#14998](https://github.com/Linxira-OS/linxira-zeta/issues/14998)).
- Fixed long retained transcripts exhausting local memory extraction models by limiting each extraction input to 8192 characters while keeping the opening context and newest turns ([#14956](https://github.com/Linxira-OS/linxira-zeta/issues/14956)).

### Fixed

- Fixed new memories gaining graph links (`related_to`, `references`, `ctx`) to memories that were already invalidated, superseded, or expired; proactive linking and consolidation now link only to memories recall can still return, so the graph stops growing toward retired memories ([#14427](https://github.com/Linxira-OS/linxira-zeta/pull/14427) by [@tickernelz](https://github.com/tickernelz)).

## [1.1.27] - 2026-10-07

- 版本线推进至 1.1.27；本版无独立用户可见变化。

## [1.1.26] - 2026-10-03

- 版本线推进至 1.1.26；本版无独立用户可见变化。

## [1.1.25] - 2026-10-03

- 版本线推进至 1.1.25；本版无独立用户可见变化。

## [1.1.24] - 2026-10-03

- 上游 v18.4.11 集成；本轮无用户可见变更。

## [1.1.22] - 2026-09-30

- 随 1.1.22 版本线发布;无面向用户的行为变化。

## [1.1.19] - 2026-09-22

- 版本线推进;本版无独立用户可见变化。

## [1.1.18] - 2026-09-22

- 包元数据:author/maintainer 更新为 Linxira-OS,LICENSE 追加 Linxira-OS 版权行(发行面变更)。

## [1.1.16] - 2026-09-19

- 上游 v18.2.5 维护同步。

## [1.1.13] - 2026-09-10

- 上游 v18.1.16 同步,内部修复。

## [1.1.12] - 2026-09-10

- 品牌与合并工具链维护版本;无本包用户可见变更。

## [1.1.11] - 2026-09-08

- OMP v18.1.13 + v18.1.14 dual-tag sync baseline; no package-specific user-visible changes.

## [1.1.10] - 2026-09-07

- OMP v18.1.11 sync baseline (`e3106be68f`); no package-specific user-visible changes.

## [1.1.9] - 2026-09-05

- v18.1.10 sync baseline; embeddings requests send the zeta User-Agent again.

## [1.1.8] - 2026-09-04

- OMP sync v18.1.2–v18.1.5: memory-backend plumbing aligned with the upstream mnemopi updates.

## [1.1.7] - 2026-09-01

- 同步上游 OMP v18.0.11（`b8ce33a58911c26bed1d84f0db9a5e2e727c49a2`）。

## [1.1.6] - 2026-08-30

- 同步上游 OMP v18.0.9（`cc14e04f075d`）。

## [1.1.5] - 2026-08-26

- 随 1.1.5 版本线对齐发布：OMP v18.0.6 同步未触及本包，无独立功能变更。

## [1.1.4] - 2026-08-26

### Changed

- 同步 1.1.4 发布线（与 1.1.3 无功能差异）。

## [1.1.3] - 2026-08-25

### Fixed

- Republished as 1.1.3 to reset the latest tag after the broken 1.1.2 (no functional change over 1.1.1).

## [1.1.2] - 2026-08-25

### Fixed

- Republished as 1.1.2 to reset the `latest` tag after the broken 1.1.0 (no functional change over 1.1.1).

## [1.1.1] - 2026-08-25

### Fixed

- Published tarballs now carry real dependency versions instead of Bun's `catalog:` protocol (1.1.0 installs failed with "Unsupported URL Type catalog:").

## [1.1.0] - 2026-08-25

### Changed

- 同步上游 OMP v18.0.3 / v18.0.4（内部运行时与构建改进，无独立用户可见变更）。

## [1.0.0] - 2026-08-13

### Changed

- Reset the version to 1.0.0 and republished under the `@linxiraos/*` scope, breaking from the `@linxiraos` version lineage.
