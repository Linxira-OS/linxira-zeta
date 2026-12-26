## [Unreleased]

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [19.3.0] - 2026-11-28

### Breaking Changes

- Snapcompact now renders the entire transcript with a single installed font. If no installed font covers all characters, it returns plain text instead of an image. The `silver16-bw` shape has been renamed to `cjk16-bw`.

### Changed

- Increased row spacing in CJK frames so vision models can better distinguish adjacent lines.
- Claude Opus 5.5 and GPT-6.1 Terra now use the denser `8on16-bw` layout for English text.

## [19.1.1] - 2026-11-23

### Fixed

- Fixed snapcompact archive summaries so they accurately report the grid layout of dense middle frames.

## [19.0.1] - 2026-11-19

### Added

- `resolveShape()` uses a model's configured `snapcompactShape` in place of its model-line default; an explicit variant still wins and billing still follows the model ([#19591](https://github.com/can1357/oh-my-pi/pull/19591) by [@ryanskidmore](https://github.com/ryanskidmore))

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

### Changed

- `providerFrameBudget` caps archive frames at half the model image budget (minimum one frame and never above the default maximum), reserving room for live screenshots.

## [1.5.34] - 2026-12-20

- Version follows the Zeta 1.5.34 release; no package-specific user-facing change.

## [1.5.33] - 2026-12-17

- Version follows the Zeta 1.5.33 release; no package-specific user-facing change.

## [1.5.32] - 2026-12-17

### Changed

- `capFrameDataBytes` now accepts general input content blocks, including audio and video media.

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

### Fixed

- Snapcompact now allows `?` fallback for at most 5% of visible characters, matching OMP 19.4 semantics. Above that budget it keeps the archive as text instead of producing a low-fidelity image archive; the persisted source keeps every original character and only frame pixels receive `?`.

## [1.5.26] - 2026-12-11

### Fixed

- Uncovered glyphs print as `?` instead of aborting snapcompact; automatic compaction no longer falls back to text or handoff solely because one scalar lacks a glyph.

## [1.5.25] - 2026-12-10

### Changed

- Released with the 1.5.25 line; no user-visible change in this package.

## [1.5.24] - 2026-12-09

### Changed

- Released with the 1.5.24 line; no user-visible change in this package.

## [1.5.23] - 2026-12-06

### Changed

- Archives are re-rendered in the current reader’s frame shape; readers that take text receive the kept archive text instead of frames.

## [1.5.22] - 2026-12-05

### Changed

- Kept package metadata and runtime contracts aligned with the Zetacode 1.5.22 release.

## [1.5.21] - 2026-12-03

### Changed

- Maintained native snapshot and font fallback compatibility for 1.5.21.

## [1.5.20] - 2026-12-01

### Fixed

- Restored font-aware fallback messaging and native snapshot compatibility.

## [1.5.19] - 2026-11-30

### Changed

- `compact()` splits its synchronous work into two `compaction.snapcompact` loop phases (building the archive source, then planning the layout) with an event-loop turn between them, shortening the longest main-thread block on long histories ([#15689](https://github.com/Linxira-OS/linxira-zeta/issues/15689), [#18867](https://github.com/Linxira-OS/linxira-zeta/pull/18867) by [@wolfiesch](https://github.com/wolfiesch))
- Included in Zeta 1.5.12; no package-specific user-visible changes.
- Aligned with the OMP 19.2 runtime merge and the Zeta 1.5.15 version line.
- Included in Zeta 1.5.13; no package-specific user-visible changes.
- Version 1.5.17 lockstep release; no package-specific source change.

## [1.5.19] - 2026-11-30

### Changed

- Released as part of Zeta 1.5.2 asset review; no package-specific user-visible changes.

## [1.5.19] - 2026-11-30

### Changed

- Kept compaction layouts and font selection on the Zeta TUI contract.

## [1.5.16] - 2026-11-28

### Changed

- Version 1.5.16 lockstep release; no package-specific source change.

## [1.5.15] - 2026-11-27

### Breaking Changes

- `maxFramesForDataBudget()` now takes the frame shape instead of a byte budget, so the default 1568px shapes get 26 frames instead of 17 ([#14277](https://github.com/Linxira-OS/linxira-zeta/pull/14277) by [@will-bogusz](https://github.com/will-bogusz)).

### Changed

- Released as part of Zeta 1.5.11; no package-specific user-visible changes.

### Fixed

- Fixed re-rendering an archive without reasoning keeping every paragraph after the first of a multi-paragraph `¶think:` section ([#15436](https://github.com/Linxira-OS/linxira-zeta/pull/15436) by [@will-bogusz](https://github.com/will-bogusz))

## [1.5.15] - 2026-11-27

### Breaking Changes

- Removed `PROVIDER_IMAGE_BUDGETS` and `FRAME_DATA_BYTES_BUDGET`: image counts come from the catalog's `image-count-budget` rules, and frame byte budgets from `frameDataBytesBudget(model)` (`DEFAULT_FRAME_DATA_BYTES_BUDGET` where the host has none) ([#15434](https://github.com/Linxira-OS/linxira-zeta/pull/15434) by [@will-bogusz](https://github.com/will-bogusz))

### Fixed

- Fixed snapcompact frame token estimates following the gateway instead of the model reading the frames, which mispriced Claude behind OpenRouter or Vertex and Claude 4.6 and older ([#14286](https://github.com/Linxira-OS/linxira-zeta/pull/14286) by [@will-bogusz](https://github.com/will-bogusz)).

## [1.5.14] - 2026-11-22

### Changed

- Included in Zeta 1.5.14; no package-specific user-visible changes.

## [1.5.10] - 2026-11-19

### Changed

- Public npm consumers pick up the compaction changes previously recorded in the 1.5.2 asset-review entry, including the split planning phases for long histories. No further package-specific behavior changes.

## [1.5.1] - 2026-11-10

- Released as part of Zeta 1.5.1; no package-specific user-visible changes.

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

### Breaking Changes

- `providerImageBudget(provider)` and `providerFrameBudget(provider)` became `providerImageBudget(model)` and `providerFrameBudget(model)`, and `maxFramesForDataBudget(shape)` became `maxFramesForDataBudget(shape, budget)` with a required byte budget ([#15434](https://github.com/Linxira-OS/linxira-zeta/pull/15434) by [@will-bogusz](https://github.com/will-bogusz))

### Added

- Added `plannedFrameTokens` and `Shape.frameTokensVerified`: archive sizing charges a frame its own price when the reader's `image-tokenization` rule is `verified`, and at least `FRAME_TOKEN_ESTIMATE` otherwise ([#15442](https://github.com/Linxira-OS/linxira-zeta/pull/15442) by [@will-bogusz](https://github.com/will-bogusz))
- Added `viewWithoutThinking()`, `textWithoutThinking()`, `readerIncludesThinking()` and an optional `Archive.withoutThinking` variant, so an archive rendered with reasoning can be read by a model that must not see it; without a stored variant the view keeps only reasoning-free text and no frames ([#15436](https://github.com/Linxira-OS/linxira-zeta/pull/15436) by [@will-bogusz](https://github.com/will-bogusz))

### Fixed

- Fixed snapcompact frames for Claude and GPT on Cursor, including its `default` (Auto) route, being drawn at 1568–1932px, which Cursor shrank to 1024px before the model read them; frames now render at the host's catalog `image-max-edge` ([#15448](https://github.com/Linxira-OS/linxira-zeta/pull/15448) by [@will-bogusz](https://github.com/will-bogusz))

## [1.2.0] - 2026-10-12

- 版本线推进至 1.1.28；本版无独立用户可见变化。

## [1.1.27] - 2026-10-07

- 版本线推进至 1.1.27；本版无独立用户可见变化。

### Added

- Added `frameBilling`, `frameTokens` and `frameBillingKey`, which price a rendered frame at what the model reading it is billed ([#14291](https://github.com/Linxira-OS/linxira-zeta/pull/14291) by [@will-bogusz](https://github.com/will-bogusz))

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
