## [Unreleased]

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [19.3.0] - 2026-11-28

### Breaking Changes

- Removed the `getToolsDir()` export. Custom tool discovery is unchanged.
- `@oh-my-pi/pi-utils/chalk` now detects color support on first use rather than at import time. Replace `supportsColor` and `supportsColorStderr` with `detectColorLevel(process.env, Boolean(stream.isTTY))`, using the corresponding output stream.

### Added

- Added `getBunStubDir()` to locate the cache directory for the `bun` executable stub used by compiled applications.

### Fixed

- Startup diagnostics now report elapsed wall time, distinguish overlapping and unfinished phases, and separate optional module read and evaluation times without counting loader gaps. `PI_TIMING=full` includes sub-millisecond phases and reports custom tool preparation, import, and factory times by file.
- HTTP 429 retry guidance now honors the quota reset timestamp in `rests until <ISO-8601>` responses.
- Fixed `parseImageMetadata` not reporting dimensions for lossless WebP images with short VP8L headers.
- `NODE_EXTRA_CA_CERTS` now extends the runtime’s default trust store without dropping system certificates enabled by `NODE_USE_SYSTEM_CA=1`, including for remote MCP requests over HTTP or SSE ([#18556](https://github.com/can1357/oh-my-pi/issues/18556)).

## [19.2.1] - 2026-11-25

### Added

- Added path utilities for checking whether a path exists and whether it is lexically contained within another path without resolving symlinks.
- Added `errorMessage()` to `@oh-my-pi/pi-utils/type-guards` for retrieving message text from thrown values.
- Added `Laps` for timing the phases of a multi-step async path as one log record.

### Fixed

- Fixed path containment checks for files and directories whose names begin with `..`.

## [19.2.0] - 2026-11-25

### Fixed

- Fatal interactive errors now display a concise cause and the path to the full log after terminal cleanup, while piped stderr continues to include the stack trace.
- Fixed HTML parsing so <textarea> and <title> content is treated as text, preserving literal angle-bracket content while still decoding entities.
- Child processes created by ptree without an explicit environment now inherit the current Bun environment, including values loaded from .env files after startup, on all platforms.

### Removed

- Removed the public getProviderInFlightRoot() API; provider in-flight limits no longer rely on a lease directory.

## [19.1.0] - 2026-11-21

### Added

- Added `LinearRegExp` (`@oh-my-pi/pi-utils/regex`), a JavaScript-compatible regular expression engine that avoids catastrophic backtracking, with support for scoped modifiers, Unicode modes and properties, Unicode set operations, large repetitions and literal dictionaries, fixed-width block counts, and additional character classes.
- Added `RegexStream` for detecting regular-expression matches in text received incrementally in chunks.
- Added `getCodexClientVersionPath()` to locate the Codex client version cache record under the initialized `$XDG_CACHE_HOME/omp` directory.

### Changed

- Version 1.5.18 lockstep release; no package-specific source change.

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

### Added

- `runHiddenCommand` and hidden-spawn helpers run console child processes without opening Windows console windows.

### Fixed

- Runtime installation and helper probes use `windowsHide` on Windows so console-less hosts do not flash a console window.

## [1.5.33] - 2026-12-17

- Version follows the Zeta 1.5.33 release; no package-specific user-facing change.

## [1.5.32] - 2026-12-17

### Added

- Added `clearWhichCache()` so command resolution can re-read `PATH` after LSP reload or toolchain changes.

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

- Kept package metadata and runtime contracts aligned with the Zetacode 1.5.23 release.

## [1.5.22] - 2026-12-05

### Changed

- Kept package metadata and runtime contracts aligned with the Zetacode 1.5.22 release.

## [1.5.21] - 2026-12-03

### Changed

- Kept release tooling and runtime utilities aligned with the 1.5.21 TSP release line.

## [1.5.20] - 2026-12-01

### Fixed

- Restored deterministic log retention, cache-path env isolation, and opener/path helpers for the 1.5.20 runtime.

## [1.5.19] - 2026-11-30

### Changed

- Included in Zeta 1.5.12; no package-specific user-visible changes.

## [1.5.19] - 2026-11-30

### Fixed

- Fixed `parseHTML` treating `<link>` in RSS/Atom documents as an HTML void element, which dropped the URL text of RSS `<link>…</link>` ([#15954](https://github.com/Linxira-OS/linxira-zeta/issues/15954))
- Fixed an unhandled rejection when a subprocess is spawned with an already-aborted signal ([#15750](https://github.com/Linxira-OS/linxira-zeta/pull/15750) by [@harshaygadekar](https://github.com/harshaygadekar))

## [1.5.19] - 2026-11-30

### Changed

- Released as part of Zeta 1.5.11; no package-specific user-visible changes.

## [1.5.19] - 2026-11-30

### Added

- Exported `sqliteFileIdentity()`, so a caller holding a long-lived SQLite connection can tell when its path now names a different file (e.g. after a corrupt store was quarantined and replaced) ([#14361](https://github.com/Linxira-OS/linxira-zeta/pull/14361) by [@F0Rextasy](https://github.com/F0Rextasy))
- Added `slugify()`, the shared lowercase ASCII kebab-case helper with an optional `maxLength` ([#14283](https://github.com/Linxira-OS/linxira-zeta/pull/14283) by [@jaredlyon](https://github.com/jaredlyon))

### Changed

- Aligned profile, agent-directory, and user-agent identity with Zeta configuration.

### Fixed

- Fixed Markdown fence info-string parsing to keep backtick-containing backtick openers as paragraph text while accepting backticks in tilde info strings and Unicode line separators in either fence's info string ([#15928](https://github.com/Linxira-OS/linxira-zeta/pull/15928) by [@jchanghong023](https://github.com/jchanghong023)).

## [1.5.17] - 2026-11-28

### Changed

- Version 1.5.17 lockstep release; no package-specific source change.

## [1.5.16] - 2026-11-28

### Changed

- Version 1.5.16 lockstep release; no package-specific source change.

## [1.5.15] - 2026-11-27

### Changed

- Included in Zeta 1.5.13; no package-specific user-visible changes.

### Fixed

- Fixed Windows archive extraction overwriting existing files or following existing symlinks when copying a symlink entry without symlink privileges ([#15931](https://github.com/Linxira-OS/linxira-zeta/pull/15931) by [@jchanghong023](https://github.com/jchanghong023)).

## [1.5.15] - 2026-11-27

### Added

- Added `sanitizeTextDeep()`, which applies `sanitizeText()` to every string in a JSON-shaped value without mutating it ([#15963](https://github.com/Linxira-OS/linxira-zeta/issues/15963))

### Changed

- Aligned with the OMP 19.2 runtime merge and the Zeta 1.5.15 version line.

## [1.5.10] - 2026-11-19

### Added

- Added a profile-aware data directory for managed Antigravity CLI installations and isolated account state.
- Added `mixHex` for blending two hexadecimal colors.

### Fixed

- Fixed bare URLs swallowing the following word when Korean, Japanese, or Chinese text follows a parenthesized URL without a space.
- Fixed HTML-to-Markdown conversion for fetched and pasted HTML to preserve whitespace in inline elements, maintain code indentation in preformatted blocks, and avoid inserting stray blank lines between block elements.
- Improved extraction of Cloud Code Assist quota reset information, including compound durations and reset timestamps, to provide more accurate retry guidance.

## [1.5.2] - 2026-11-13

### Changed

- Released as part of Zeta 1.5.2 asset review; no package-specific user-visible changes.

## [1.5.0] - 2026-11-09

- Released as part of Zeta 1.5.0; no package-specific user-visible changes.

## [1.4.13] - 2026-11-08

- Released as part of Zeta 1.4.13.

## [1.4.12] - 2026-11-08

- Synced with upstream OMP v18.18.0.
- Released as part of Zeta 1.4.12; no package-specific user-visible changes.

## [1.4.11] - 2026-11-06

- `applyLegacyOmpEnv()` lets a host apply the read-only legacy OMP dotenv files after its settings layer resolves the compatibility switch; the eager `ZETA_OMP_COMPAT` pass is unchanged.

## [1.4.10] - 2026-11-05

- Legacy OMP dotenv files are no longer loaded by default; set `ZETA_OMP_COMPAT=1` to opt into the read-only fallback. Zeta `.zeta` dotenv files keep precedence.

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

- Added `ZETA_WEB_PORT` (43141), `ZETA_GATEWAY_PORT` (43143) and `ZETA_STATS_PORT` (43147) as the single source for Zeta's local service defaults

## [1.4.1] - 2026-10-23

- Version alignment with the 1.4.1 release line (no behavioral changes).

## [1.4.0] - 2026-10-21

- Version line moves to 1.4.0 with the rest of the suite; no user-visible change in this package.

## [1.3.2] - 2026-10-19

- Version line moves to 1.3.2 with the rest of the suite; no user-visible change in this package.

## [1.3.1] - 2026-10-19

### Added

- Added `readSalvageableRows()` to read the rows of a damaged SQLite table that are still readable, skipping only the damaged pages ([#15751](https://github.com/Linxira-OS/linxira-zeta/pull/15751) by [@Shadorain](https://github.com/Shadorain))

## [1.3.0] - 2026-10-18

### Added

- Added `getMnemopiEmbedRuntimeDir()` for the shared mnemopi embedding server endpoints and logs.

### Fixed

- Fixed `ChildProcess.kill()` silently leaving the child running when the native process handle could not be resolved or used; it now signals the child directly and escalates to SIGKILL after the grace period.

## [1.2.0] - 2026-10-12

- Added `getNativeGrammarsDir()`, where the native addon loads downloaded tree-sitter grammars from (`~/.zeta/natives/grammars`).

## [1.1.27] - 2026-10-07

- 版本线推进至 1.1.27；本版无独立用户可见变化。

## [1.1.25] - 2026-10-03

- 版本线推进至 1.1.25；本版无独立用户可见变化。

## [1.1.24] - 2026-10-03

- v18.4.11 集成：dirs.ts XDG 解析增量（skill-descriptions/predict/global daemon）+ 插件存储契约（`pi.storage` 三目录、`adoptLegacyFileOnce` 公共化）；插件锁文件名保持上游兼容。

## [1.1.18] - 2026-09-22

- 包元数据:author/maintainer 更新为 Linxira-OS,LICENSE 追加 Linxira-OS 版权行(发行面变更)。

## [1.1.16] - 2026-09-19

- 上游 v18.2.5 同步:JSON 与缓存逻辑流线化重构、which 缓存改字符串键重写。
- Optimized model configuration command execution by deduplicating requests and adding failure backoff
- Prevented unnecessary credential command execution when runtime API keys are configured
- Retained `readLines()` results no longer change when later chunks reuse the internal buffer.
- Long sleeps honor elapsed time and re-arm after premature timer wakes without overflowing native timer delays.
