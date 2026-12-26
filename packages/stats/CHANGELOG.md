## [Unreleased]

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [19.3.0] - 2026-11-28

### Added

- The stats database now lets you query tool approval requests and their outcomes across sessions.
- `omp stats` now shows server-reported GitHub Copilot AI credits in the overview, model and provider views, request details, and `--summary` output. Date ranges with no reported credits show a dash instead of zero ([#20667](https://github.com/can1357/oh-my-pi/issues/20667), [#20806](https://github.com/can1357/oh-my-pi/pull/20806) by [@wapenshaw](https://github.com/wapenshaw)).

### Fixed

- Fixed live updates and synchronization in the `omp stats` dashboard when session directories are inaccessible or agents are continuously writing.
- `omp stats` now attributes copied activity and costs to the original session even when a `/tan` clone syncs first. The next sync corrects existing misattributions ([#20805](https://github.com/can1357/oh-my-pi/pull/20805) by [@wapenshaw](https://github.com/wapenshaw)).
- Usage history now skips unreadable session files instead of failing entirely, and forked requests remain in stats when their transcripts are temporarily unreadable ([#18566](https://github.com/can1357/oh-my-pi/issues/18566)).

## [19.1.1] - 2026-11-23

### Added

- Added `readDailyActivity()` for reading stored daily activity without being blocked by another process writing to the stats database; it returns `null` when no stats database exists.

### Fixed

- Fixed Spotlight baseline and adjusted-net calculations to use consistent result sets, improving headline and step-row accuracy.

## [19.0.1] - 2026-11-19

### Added

- Added 2d and 3d range presets with hourly buckets to the stats dashboard time selector ([#19766](https://github.com/can1357/oh-my-pi/issues/19766), [#19774](https://github.com/can1357/oh-my-pi/pull/19774) by [@thekitaev](https://github.com/thekitaev)).

## [19.0.0] - 2026-11-18

### Breaking Changes

- Spotlight recovery counts reads from local spill files toward recovery counts; reads from artifact references in older sessions continue to count as before.

### Added

- Expanded the Overview's Token mix to include off-transcript model calls—such as title generation, job captions, judge queries, and cache warming—with per-source request counts, token totals, and usage shares.
- Added a Decision models card to the Overview showing requests, tokens, and usage share by judgment use case for native judgment models.
- Request details for title-generation and judge calls now display the generated reply or recorded judge answers.

### Changed

- Version 1.5.18 lockstep release; no package-specific source change.

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [1.5.42] - 2026-12-26

- No user-visible changes.

## [1.5.41] - 2026-12-25

- No user-visible changes in this release.

## [1.5.40] - 2026-12-24

- Custom-provider models now show as unpriced instead of free when no rate card exists anywhere, and stats prices an id that matches a bundled upstream model (e.g. a dated variant served by a gateway) from that model's card instead of recording $0.

## [1.5.39] - 2026-12-24

- Stats sync workers now time out after ten minutes per request: a worker that fails to load or never answers is terminated and the sync reports a visible error and retries instead of holding the sync lock with `phase: syncing` forever. This restores ingestion after a silent worker failure froze the dashboard at an old day.

## [1.5.38] - 2026-12-23

- Repository metadata now names the canonical `Linxira/linxira-zeta` GitHub repository so npm trusted publishing and provenance checks match GitHub Actions.

## [1.5.37] - 2026-12-22

- Version follows the Zeta 1.5.37 release; no package-specific user-facing change.

## [1.5.36] - 2026-12-22

- Version follows the Zeta 1.5.36 release; no package-specific user-facing change.

## [1.5.35] - 2026-12-20

### Added

- `getStatsByFolderModel` aggregates token, cost and cache statistics per project folder, model and provider for project-scoped Resume usage metrics.

## [1.5.34] - 2026-12-20

### Fixed

- Stats port-conflict probing (`lsof`, `ps`, `netstat`, `tasklist`) runs through the hidden command helper and no longer flashes Windows console windows.

## [1.5.33] - 2026-12-17

### Added

- The frustration dashboard's manual judge now also scores user prompt quality (0–3), shows the five-dimension prompt-quality radar and prompt-quality column, adds an emotional-stability self-check, and explicitly covers Chinese and voice-transcribed text; slash-command and prompt-template expansions are excluded from user-message statistics.

### Fixed

- The dashboard Host allowlist reads `ZETA_STATS_ALLOWED_HOSTS`, matching the documented contract.

## [1.5.32] - 2026-12-17

- Version follows the Zeta 1.5.32 release; no package-specific user-facing change.

## [1.5.31] - 2026-12-15

- Restored tool-approval indexing and reset-fork deduplication in stats sync after the OMP 19.3 merge regression.

## [1.5.30] - 2026-12-14

- Version follows the Zeta 1.5.30 release; no package-specific user-facing change.

## [1.5.29] - 2026-12-14

### Fixed

- Released with Zeta 1.5.29; no package-specific API change.

## [1.5.28] - 2026-12-13

### Fixed

- Released with Zeta 1.5.28; no package-specific API change.

## [1.5.27] - 2026-12-12

### Fixed

- The stats server defaults to port `43147` again; OMP-era `43147`/`43148` reclaim no longer steals another product's port.

## [1.5.26] - 2026-12-11

### Changed

- Released with Zeta 1.5.26; no package-specific API change.

## [1.5.25] - 2026-12-10

### Fixed

- The stats overview follows the selected language for its labels, window controls, and empty states.

## [1.5.24] - 2026-12-09

### Changed

- Released with the 1.5.24 line; no user-visible change in this package.

## [1.5.23] - 2026-12-06

### Changed

- Kept package metadata and runtime contracts aligned with the Zetacode 1.5.23 release.

## [1.5.22] - 2026-12-05

### Changed

- Kept package metadata and runtime contracts aligned with the Zetacode 1.5.22 release.

## [1.5.21] - 2026-12-03

### Changed

- Maintained activity history and lock-safe database migration behavior for 1.5.21.

## [1.5.20] - 2026-12-01

### Fixed

- Restored activity history loading and lock-safe database migration.

## [1.5.19] - 2026-11-30

### Changed

- Kept usage aggregation and the overview copy on Zeta product identity.

## [1.5.19] - 2026-11-30

### Changed

- Version 1.5.17 lockstep release; no package-specific source change.

## [1.5.19] - 2026-11-30

### Changed

- Version 1.5.16 lockstep release; no package-specific source change.

## [1.5.15] - 2026-11-27

### Fixed

- Fixed usage stats pricing Google Antigravity and MiniMax Token Plan models at $0 when their catalog rows carry no price; they now use the catalog's pricing peer, as `xai-oauth` already did ([#16092](https://github.com/Linxira-OS/linxira-zeta/pull/16092) by [@H4vC](https://github.com/H4vC))

### Removed

- Two suites that imported symbols no longer present in the tree

## [1.5.15] - 2026-11-27

### Added

- The "emotional pressure" page: the coverage card distinguishes "judged / regex / unscored" — languages the dictionary does not cover (e.g. Japanese, Korean, Cyrillic) show as **unscored** rather than being judged calm.

### Changed

- Aligned with the OMP 19.2 runtime merge and the Zeta 1.5.15 version line.

### Fixed

- Providers → Subscription windows no longer mixes Codex 5-hour and 7-day quotas across plans: Team and weekly-only (ProLite) accounts now share the 7-day row, the 5-hour row counts only accounts that have one, and labels no longer flip with whichever account reported last ([#15664](https://github.com/Linxira-OS/linxira-zeta/issues/15664))

## [1.5.14] - 2026-11-22

### Changed

- Included in Zeta 1.5.14; no package-specific user-visible changes.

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

- Added `readDailyActivity()`, which reads the stored daily activity through its own connection that never writes, so another process holding the stats database write lock cannot fail or delay it; it returns null when no stats database exists yet ([#19896](https://github.com/Linxira-OS/linxira-zeta/pull/19896) by [@Xytronix](https://github.com/Xytronix))

### Fixed

- Fixed opening an already initialized stats database taking the write lock, and daily activity trusting a rollup built by an older version instead of reading the raw rows ([#19896](https://github.com/Linxira-OS/linxira-zeta/pull/19896) by [@Xytronix](https://github.com/Xytronix))

## [1.5.2] - 2026-11-13

### Changed

- Released as part of Zeta 1.5.2 asset review; no package-specific user-visible changes.

### Fixed

- Spotlight stats count a `;`/`,` path `read` once with all its parts, and count a later read of any of its files as a re-read or a needed line ([#18713](https://github.com/Linxira-OS/linxira-zeta/pull/18713) by [@eggpeat](https://github.com/eggpeat))

## [1.5.1] - 2026-11-10

- Released as part of Zeta 1.5.1; no package-specific user-visible changes.

## [1.5.0] - 2026-11-09

### Fixed

- Stats dashboard language switch: option lists, table headers, token-mix and agent labels built at module load no longer keep the boot language. Switching to English now leaves no Chinese labels behind.

## [1.4.13] - 2026-11-08

- Released as part of Zeta 1.4.13.

## [1.4.12] - 2026-11-08

- Synced with upstream OMP v18.18.0.
- Released as part of Zeta 1.4.12; no package-specific user-visible changes.

### Added

- `getUsageHistory(days)` and the `getModelDailyActivity` / `getModelHourlyActivity` rollup reads: per-day totals, per-day per-model totals and today's per-hour per-model totals from the existing `messages` + `message_rollup` tables, with a local-calendar cutoff derived from SQLite itself.

## [1.4.10] - 2026-11-05

- Released as part of Zeta 1.4.10; no package-specific user-visible changes.

## [1.4.9] - 2026-11-03

- Synced with upstream OMP v18.18.0.

## [1.4.7] - 2026-10-30

- Synced with upstream OMP v18.18.0.

## [1.4.6] - 2026-10-28

### Changed

- Improved `zetacode stats` session synchronization performance by approximately 2–5× on large histories. The first sync after upgrading may take up to a minute while the stats database is optimized.

## [1.4.5] - 2026-10-28

- Synced with upstream OMP v18.18.0.

## [1.4.4] - 2026-10-26

- Released as part of Zeta 1.4.4; no package-specific user-visible changes.

## [1.4.3] - 2026-10-25

- Released as part of Zeta 1.4.3; no package-specific user-visible changes.

## [1.4.2] - 2026-10-24

- The standalone stats dashboard now defaults to port `43147` from `@linxiraos/pi-utils` instead of `3847`, avoiding OMP and common developer-tool ports

## [1.4.1] - 2026-10-23

- The dashboard is fully translated (English / Simplified Chinese) with an EN ⇄ 中文 switch in the top-right corner; the choice is remembered in the browser

## [1.4.0] - 2026-10-21

### Added

- Model-side AI breakdown beside the user-frustration metrics: per-model turn and token counts are shown in the dashboard

## [1.3.2] - 2026-10-19

- Version line moves to 1.3.2 with the rest of the suite; no user-visible change in this package.

## [1.3.1] - 2026-10-19

- 版本线推进至 1.3.1；本版无独立用户可见变化。

### Added

- The dashboard renders in the host language: the CLI's language setting (or the browser preference) is injected into the page, and the sidebar, cards, table headers, legends, empty states, and date/number formats all follow it; Simplified Chinese ships first, with English as the fallback. The language is fixed at startup (no in-page switcher) because the dashboard launches together with `zetacode stats`.

### Changed

- Reworked the "emotional pressure" detection layer: added a Chinese and voice-input dictionary (no word boundaries and no punctuation reliance, since Chinese input often comes from speech transcription and profanity frequently appears as homophones), added emphasis signals (full-width exclamation runs, repeated characters, repeated words) for judging anger, and added a cross-language signal — **an entire message repeating the previous one**. It no longer relies on emoji (users barely type them; only models emit them); the English dictionary is unchanged. The judging prompt is now language-neutral and tolerates mixed Chinese/English within a single message.

## [1.3.0] - 2026-10-18

### Fixed

- Usage recorded at $0 for a model whose catalog price changes on a date (Gemini 4 Argon, Devin SWE-2) is now priced at the rate in force on the request's date, instead of staying $0 like peak/off-peak tariff usage ([#15620](https://github.com/Linxira-OS/linxira-zeta/pull/15620) by [@eggpeat](https://github.com/eggpeat))

## [1.2.0] - 2026-10-12

### Changed

- Improved dashboard responsiveness and efficiency by reducing unnecessary data refreshes and re-rendering, speeding up session synchronization, database access, package imports, and usage, model, and time-series requests, and avoiding repeated downloads of unchanged traces.
- Dashboard requests are now cancelled when no longer needed, improving responsiveness when switching sessions or closing trace views during loading.

## [1.1.25] - 2026-10-03

- 版本线推进至 1.1.25；本版无独立用户可见变化。

## [1.1.24] - 2026-10-03

- 临时目录过滤保持（测试垃圾不入库）；stats-cli 摘要测试种子适配非 temp 编码目录。

## [1.1.22] - 2026-09-30

- CLI bin 命名(zeta-c)相关提示文案对齐;`zetacode stats` 面板不受影响。

## [1.1.19] - 2026-09-22

- 版本线推进;本版无独立用户可见变化。

## [1.1.18] - 2026-09-22

- 包元数据:author/maintainer 更新为 Linxira-OS,LICENSE 追加 Linxira-OS 版权行(发行面变更)。

## [1.1.16] - 2026-09-19

- 上游 v18.2.5 同步:统计聚合遍历熔断(withStatsSyncLock 文件锁重写)。

## [1.1.13] - 2026-09-10

- 上游 v18.1.16 同步,内部修复。

## [1.1.12] - 2026-09-10

- 同步 worker 选择器与主 CLI 的 `__zeta_worker_*` 家族对齐,修复 stats 子系统无法启动的问题。

## [1.1.11] - 2026-09-08

- OMP v18.1.13 + v18.1.14 dual-tag sync baseline; no package-specific user-visible changes.

## [1.1.10] - 2026-09-07

- OMP v18.1.11 sync baseline (`e3106be68f`); no package-specific user-visible changes.

## [1.1.9] - 2026-09-05

- v18.1.10 sync baseline (stats tracking panel updates).

## [1.1.8] - 2026-09-04

- OMP sync v18.1.2–v18.1.5: `/trace` tracking panel, compaction summary persistence, and stats-sync worker alignment.

## [1.1.5] - 2026-08-26

- 随 1.1.5 版本线对齐发布：OMP v18.0.6 同步未触及本包，无独立功能变更。
