## [Unreleased]

- No user-visible changes.

## [1.5.43] - 2026-12-26

### Added

- A finished turn's footer now carries OMP telemetry between Copy and Fork: the end time in local `YYYY-MM-DD HH:mm:ss`, `Δ` elapsed, `↓` input, `↑` output, `💾` context, `⏱` final-request time, `⚡` final-request throughput, plus cost and steps. Retry and Rewind are visible beside Fork and run the same turn actions as the hold menu. Every field and button has its own `display.turnFooter.*` switch (all on by default), and the master `display.turnFooter` hides the row.

### Fixed

- Marketplace plugins pinned to a branch, tag, or plain ref now resolve to an exact commit before recording the installed revision; a moving branch can no longer silently change an approved plugin.
- The browser relay answers extension CORS requests from the loopback origin it actually serves instead of a fixed origin, so `/ext` registration reaches the relay from the served page.
- LSP rename refuses to apply edits whose target lines changed since `textDocument/rename`, reporting the stale range instead of corrupting the file.
- A partially invalid `models.yml` keeps every valid provider instead of discarding the whole file; the invalid entries are reported and the valid providers stay available.
- Compaction failures keep their `errorId` in the persisted error status, so the error remains traceable after the failed turn.
- DeepSeek web search accepts queries up to 10,000 characters, matching the documented provider limit.
- The hosted TUI sidebar keeps its screenshot rail, open/close controls, and title row when the host supplies its own chrome.

### Removed

- The duplicate composer telemetry row under the input (turn elapsed, session tokens, prompt-cache hit rate), the composer's own context meter above the field, and the separate start-screen context gauge. The first screen now uses the same configurable status band as a live session; the clickable terminal status line keeps the configurable context/cost/elapsed facts, and the removed widgets were hard-wired.
- `statusLine.turnTelemetry` and the never-rendered `turn_stats` status-line segment; the per-turn numbers now live in the turn footer.

## [19.3.0] - 2026-11-28

### Breaking Changes

- `/fast`, `/ultrafast`, and `/computer` now toggle with no arguments and accept `on` or `off`. Check their state with `/session info`. `/fast ultra` still enables Ultrafast.
- Snapcompact uses one installed font for the whole transcript. If it cannot cover the content, automatic compaction and manual compaction without a specified method try the next configured method; inline content stays text. The `silver16-bw` layout is now `cjk16-bw`.
- The `bash` tool and eval `sh` helper no longer accept `cwd`. Commands start in the session directory; use `cd <path> && …` to run them elsewhere.
- Use `providers.fetch: local` in place of `native`, `trafilatura`, or `lynx`.
- RPC and SDK `logout` no longer accept `disconnect`. Logout revokes the credential when the provider supports revocation.
- omp no longer imports other agents’ user configuration automatically. The first launch offers to migrate previously inherited settings to `~/.omp/agent`. Project discovery is limited to supported MCP servers, skills, commands, and `.claude/CLAUDE.md`; Gemini CLI, Copilot, Cursor, Windsurf, VS Code, and Cline configuration discovery was removed.
- Use `MOONSHOT_API_KEY` for Moonshot. `KIMI_API_KEY` is for mainland Kimi Code; use `KIMI_CODE_GLOBAL_API_KEY` for global Kimi Code ([#20509](https://github.com/can1357/oh-my-pi/pull/20509) by [@digi4care](https://github.com/digi4care), [#15889](https://github.com/can1357/oh-my-pi/pull/15889) by [@z80dev](https://github.com/z80dev), [#960](https://github.com/can1357/oh-my-pi/pull/960) by [@tsubus](https://github.com/tsubus), [#12405](https://github.com/can1357/oh-my-pi/pull/12405) by [@evanmaranzano](https://github.com/evanmaranzano)).
- Replace `display.hideToolActivity` with `display.toolActivity`, which supports `detailed`, `concise`, and `hidden` ([#2785](https://github.com/can1357/oh-my-pi/issues/2785)).

### Added

- **Startup and recovery:** Start with a saved model preset for one run using `--preset <name>`. Control early composer rendering with `--prepaint=on|off|force`. Compatible terminals can restore open sessions through OSC 7577 ([#20306](https://github.com/can1357/oh-my-pi/pull/20306) by [@nick-maderight](https://github.com/nick-maderight)).
- **Terminal:** Opt in to fullscreen with `tui.screen: fullscreen` for scrollback search, prompt navigation, and text selection. Press Esc to hide streaming command output without interrupting the turn, or choose “Insert as editable text” when pasting a large block ([#17954](https://github.com/can1357/oh-my-pi/issues/17954), [#2040](https://github.com/can1357/oh-my-pi/issues/2040), [#2103](https://github.com/can1357/oh-my-pi/pull/2103) by [@shoucandanghehe](https://github.com/shoucandanghehe), [#20766](https://github.com/can1357/oh-my-pi/pull/20766) by [@camjac251](https://github.com/camjac251), [#17037](https://github.com/can1357/oh-my-pi/issues/17037)).
- **Display:** `tui.showLinkUrl` can hide the printed URL after a named terminal hyperlink. `statusLine.segmentOptions.model` controls the provider label, model name or ID, and maximum label length. `completion.notify` alerts the terminal when a plan is ready for approval ([#13162](https://github.com/can1357/oh-my-pi/pull/13162) by [@pavel-kalmykov](https://github.com/pavel-kalmykov), [#20559](https://github.com/can1357/oh-my-pi/pull/20559) by [@Xytronix](https://github.com/Xytronix), [#7724](https://github.com/can1357/oh-my-pi/issues/7724)).
- **Credentials:** Encrypt stored credentials with `auth.encrypt` or `OMP_AUTH_ENCRYPT`, using the OS credential vault where available. Manage the master key with `omp auth key`.
- **Providers:** Added `kimi-code-global` for accounts outside mainland China, with regional login, API keys, quota reporting, and web search. Copilot AI credits now appear in session status, usage views, RPC statistics, and related scan and retry usage ([#15889](https://github.com/can1357/oh-my-pi/pull/15889) by [@z80dev](https://github.com/z80dev), [#960](https://github.com/can1357/oh-my-pi/pull/960) by [@tsubus](https://github.com/tsubus), [#12405](https://github.com/can1357/oh-my-pi/pull/12405) by [@evanmaranzano](https://github.com/evanmaranzano), [#20509](https://github.com/can1357/oh-my-pi/pull/20509) by [@digi4care](https://github.com/digi4care), [#20667](https://github.com/can1357/oh-my-pi/issues/20667), [#20806](https://github.com/can1357/oh-my-pi/pull/20806) by [@wapenshaw](https://github.com/wapenshaw)).
- **Voice:** Added xAI transcription, including `xai-oauth/grok-voice-transcribe-2.0`; local English dictation with `local/parakeet-tdt-0.6b-v2`; and 17 Codex live voices. Configure speech output formats with `models.yml` `voice` and `speechFormats`, and cloud playback with `speech.cloud` ([#19184](https://github.com/can1357/oh-my-pi/pull/19184) by [@Xytronix](https://github.com/Xytronix), [#19183](https://github.com/can1357/oh-my-pi/pull/19183) by [@Xytronix](https://github.com/Xytronix)).
- **GitLab:** The opt-in `gitlab` tool covers projects, files, issues, merge requests, discussions, search, worktrees, and CI. `mr://` resources now expose listings, cached overviews, and diff slices ([#20396](https://github.com/can1357/oh-my-pi/pull/20396) by [@asuffield](https://github.com/asuffield)).
- **Annotations and skills:** `/annotate` highlights source, selections, and diffs in ANSI terminals and Tern. Use `/skills learned` to inspect where learned skills came from and `/skills forget <name>` to remove one ([#20776](https://github.com/can1357/oh-my-pi/pull/20776) by [@anatoli-tsinovoy](https://github.com/anatoli-tsinovoy), [#2189](https://github.com/can1357/oh-my-pi/issues/2189)).
- **Routing and budgets:** Keep image questions on the active model with `images.questionRouting: active`. Set the compaction summary budget with `compaction.summaryMaxTokens`, the `find` deadline with `find.timeoutMs`, and the `wait` deadline with `wait.idleTimeout`, including unlimited waits. `codexResets.expirySalvage` controls early redemption of expiring Codex resets ([#18485](https://github.com/can1357/oh-my-pi/issues/18485), [#20029](https://github.com/can1357/oh-my-pi/issues/20029), [#18688](https://github.com/can1357/oh-my-pi/issues/18688), [#18335](https://github.com/can1357/oh-my-pi/issues/18335), [#18308](https://github.com/can1357/oh-my-pi/issues/18308)).
- **Model configuration:** Set `compat.neutralizeDeepseekSpecialTokens` per model in `models.yml`. `omp models --json` reports compatibility overrides under `compat`, with sensitive `extraBody` values redacted ([#20832](https://github.com/can1357/oh-my-pi/pull/20832) by [@dany-on-demand](https://github.com/dany-on-demand), [#17092](https://github.com/can1357/oh-my-pi/issues/17092)).
- **Extensions and RPC:** Cancel a session job with `ctx.cancelAsyncJob(id)`, validate todo updates with the backend’s `apply` hook, and track active agents and subagent models through events and task metadata. `clear_context` and `RpcClient.clearContext()` reset context without changing the transcript or session ID ([#20355](https://github.com/can1357/oh-my-pi/pull/20355) by [@Dangerboi](https://github.com/Dangerboi), [#19807](https://github.com/can1357/oh-my-pi/issues/19807), [#18033](https://github.com/can1357/oh-my-pi/issues/18033), [#16686](https://github.com/can1357/oh-my-pi/issues/16686), [#16546](https://github.com/can1357/oh-my-pi/issues/16546), [#16017](https://github.com/can1357/oh-my-pi/issues/16017)).
- **Repository discovery:** Disable automatic adoption of a lone child checkout with `git.childRepoDiscovery`.
- **Uninstall:** Use `--uninstall` (`-Uninstall` on PowerShell); add `--purge` (`-Purge`) to remove `~/.omp` too ([#3351](https://github.com/can1357/oh-my-pi/issues/3351)).

### Changed

- Interactive startup reaches the composer sooner. The model picker puts primary roles first and sorts background-role models by recent use. Tool-mount and model-scope notices are off by default; restore them with `tools.commandNotices` and `startup.modelScopeNotice` ([#20643](https://github.com/can1357/oh-my-pi/pull/20643) by [@Petyok](https://github.com/Petyok)).
- Find and message peer agents across projects. Mentions show folder context and separate models, agents, sessions, Git, pull requests, issues, MCP resources, and SSH hosts.
- `/tan` uses the parent conversation as reference, stops when the tangent is done, and reports back on the next message. Subagents can run scoped checks on their own changes; the parent handles full builds and suites.
- Million-token models compact at 690,000 tokens by default. Override the threshold with `compaction.thresholdPercent`, `compaction.thresholdTokens`, or a per-model limit. Idle waits now follow the prompt-cache lifetime up to 30 minutes, instead of using a fixed four-minute window.
- Shell and search tools block accidental filesystem-root searches. Explicit shallow searches and `--allow-root`/`-allow-root` still work. `bash.gitGuard` covers more history-changing operations in shared checkouts, and Bash can load approved `.envrc` and opt-in `.env` files without `direnv`.
- URL reads keep cookies across redirects, follow meta refreshes, and use browser fallback or site-specific readers where supported. Raw reads bypass rendering.
- Local dictation defaults to Fluid Speech Pro; existing Parakeet v3 roles and fallbacks migrate automatically. Live voice uses Codex’s `gpt-live-1.1-codex`.
- Language servers shut down after 15 minutes of inactivity by default. Set `idleTimeoutMs: 0` to keep them running. Configured MCP OAuth scopes take precedence during sign-in and reauthorization ([#17477](https://github.com/can1357/oh-my-pi/issues/17477), [#7841](https://github.com/can1357/oh-my-pi/issues/7841)).
- Recovery messages show what failed and which retry or fallback worked. Account usage-limit errors are clearer ([#20770](https://github.com/can1357/oh-my-pi/pull/20770) by [@dagurval](https://github.com/dagurval), [#10733](https://github.com/can1357/oh-my-pi/issues/10733)).
- Clarified in `/settings` and the settings reference that `statusLine.separator` applies to built-in `box` and `band` composer layouts (and `top-border`/`top-band` attachments) and is ignored by other layouts ([#20890](https://github.com/can1357/oh-my-pi/pull/20890) by [@5UM-4N](https://github.com/5UM-4N)).
- Print mode (`-p`, `--mode json`) now waits for the run's background jobs and continues the session with their results before exiting, instead of cancelling them; set `async.printWake: false` to restore single-shot runs, which also keep slow `bash`/`eval` calls in the foreground ([#20971](https://github.com/can1357/oh-my-pi/issues/20971))
- MCP/extension tool mount notices (`Tool commands: added …`) are now off by default; set `tools.commandNotices: true` to show them ([#20643](https://github.com/can1357/oh-my-pi/pull/20643) by [@Petyok](https://github.com/Petyok))
- The startup `Model scope: … (Ctrl+P to cycle)` notice is now off by default; set `startup.modelScopeNotice: true` to show it
- The model picker pins only the `default`, `smol`, `slow` and `plan` role models to the top; models holding background roles (`tiny`, `memory`, `commit`, `vision`, …) sort by recent use
- Launches with `--config` draw the composer before startup finishes unless an overlay sets a setting that frame shows (`tui.screen`, theme, symbols, composer shape, vim mode, quiet startup); `PI_CONFIG_FILES` overlays that set one now skip it too
- OTLP export runs on OpenTelemetry JS SDK 3; `OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG`, `OTEL_BSP_*` and the span limit variables are no longer read (the documented `OTEL_*` variables work as before)
- On public sites, browser `tab.console()` and `tab.errors()` record from the first call on a tab (the result's `captureStartedAt` marks when), so pages cannot detect the capture; local and dev pages still record from load
- Interactive startup loads fewer modules, and reading settings or caches no longer unlocks stored credentials.
- Startup no longer blocks the event loop while scanning session folders, relay endpoints, or old logs.
- Startup loads the selected or saved model’s provider first when possible and reuses matching local catalog entries between launch and session setup.
- Interactive startup resolves more configured default models without waiting for the full catalog and discovers task agents earlier.
- The composer accepts commands sooner at startup, including in projects with large session histories.
- Fresh interactive sessions can finish loading model caches after first paint when no native judge is available and startup only needs the selected model.
- Cross-instance agent messaging now spans projects: `agent://peers` still lists this folder's instances, `agent://peers?all` lists every project's, and `agent://<pid>` reads or messages an instance in any folder; `@p2p:` includes local agents and peers from every project, labeled with their folder when different, while plain `@` searches only this folder's peers
- The `@` mention palette and mention chips draw their icons from the symbol preset: Nerd Font glyphs under `nerd`, plain ASCII under `ascii`, and a single-width unicode set otherwise (themes can override the `mention.*` symbols)
- The `@` mention palette is colored: icons take their category's color, or the status of the row (running/idle/aborted agent, dirty file, open/merged/closed PR), and status badges take their tone
- Mention categories use `@m:` for models, `@p2p:` for agents and peers, `@ses:` for sessions, `@git:` for Git, `@pr:` for pull requests, `@iss:` for issues, `@mcp:` for MCP resources, and `@ssh:` for SSH hosts. Use `@` followed by a path to mention files; Git results can be narrowed with `@git:branch:`, `@git:commit:`, `@git:tag:`, or `@git:diff:`
- A bare `@` predicts files, and typing searches every category. Before you type, Tab and Shift+Tab walk the categories as scopes (Files, Models, Agents, Sessions, Git, PRs, Issues, MCP, SSH) in a scope bar over the list, and Backspace leaves the scope; once you type, Tab completes the highlighted row. In Tern what you type after the `@` goes into the scope bar's search field instead of showing in the message, the list stays open while nothing matches, and a click on a scope enters or leaves it
- Mixed mention results head each category with its icon and match count
- Role mentions now insert only the model without an explicit thinking level
- Models with 1M-class context windows (Claude extended context, GPT-6.2 Astra and Sol at 922K) auto-compact at 690K tokens by default instead of 85% of the window, cutting cache-read cost on long sessions; set `compaction.thresholdPercent`, `compaction.thresholdTokens`, or a `/models` compaction limit to compact later
- Back-to-back idle `wait` calls on jobs and services stretch their top window to the session's prompt-cache lifetime less 1m (up to 30m) instead of a fixed 4m, as reply waits already did
- Models configuration accepts `supportsPromptCacheBreakpoints` for custom OpenAI-compatible gateways ([#12880](https://github.com/can1357/oh-my-pi/pull/12880) by [@ZenAlexa](https://github.com/ZenAlexa)).
- Updated task prompt to forbid full builds or test suites mid‑flight and allow quick scoped checks
- The shell's `find`, `grep -r`, `rg`, `fd` and `ast-grep` refuse to search a filesystem root such as `/` and explain why; `find`, `rg` and `fd` still allow a shallow look (max depth 2), and `-allow-root` (`find`) or `--allow-root` searches the whole disk on purpose
- The `grep`, `glob`, `ast_grep` and `ast_edit` tools refuse a search scope that resolves to a filesystem root (`/usr/..`, `../../..`, `C:\`) and explain why; a bare `/` still means the workspace
- `/tan` agents now treat the conversation they fork from as reference only and stop after finishing your request, instead of picking up or deferring to the main agent's in-progress work
- The main agent no longer sees `/tan` dispatch notices or gets woken when a tangent finishes; with your next message it gets a short record linking the tangent's output
- Subagents may now run quick checks on their own files; only full builds and whole test suites wait for the parent agent.
- Recovered retry notices preview the saved error and show the successful fallback route ([#20770](https://github.com/can1357/oh-my-pi/pull/20770) by [@dagurval](https://github.com/dagurval)).
- Redesigned the `/live` call panel in Tern: your voice as a moving wave in the call's color, the transcript as a caption, and the call's status beside Mute and End call.
- Redesigned the composer's dictation control in Tern: while recording it shows a live wave of your voice and the time recorded beside a stop button.
- In Tern, only a click on a `/btw` note's question line points the composer at the note; clicking its answer to read or select it no longer does.
- Bash can now load approved `.envrc` files and opt-in `.env` files without requiring `direnv`, using the exact approved file contents.
- URL reading now preserves cookies across redirects, follows meta refreshes, falls back to the headless browser when plain fetching is blocked, and uses the native reader for X, YouTube, docs.rs, Discourse, and Mastodon while raw reads bypass site-specific rendering.
- Expanded `bash.gitGuard` protection in shared checkouts to cover more history-changing Git operations, including rebase, merge, pull, cherry-pick, revert, amend, and non-dry-run clean operations.
- Improved bash approval guidance by explaining which shell syntax prevents a `bash.patterns` rule from bypassing approval prompts.
- Exiting or restarting no longer flashes a "Closing session…" toast; a status appears only when closing takes longer than 3 seconds.
- Local dictation now defaults to Fluid Speech Pro (`local/fluid-speech-pro`), a further-trained Parakeet TDT 0.6B v3 that stays accurate with noise or music in the room. `local/parakeet-tdt-0.6b-v3` roles and fallback chains migrate to it automatically.
- Live voice mode now uses Codex's `gpt-live-1.1-codex` realtime model.
- Updated the local speech runtimes to sherpa-onnx 2.0.3 and Transformers.js 4.3.2; they reinstall on first use.
- Shortened and bracketed bash's notices, e.g. `[next call: cwd → …, set -e off]`, `[timeout clamped: 7200s → 3600s]`, `[backgrounded as bg_3, killed at 300s total; …]`, `[took 1.23s]`, `[exit code 3]`, `[timed out after 30s]`, `[cancelled]`; eval's notices follow suit, e.g. `[Python kernel restarted; earlier state gone]`, `[timed out after 30s; kernel interrupted, state kept]`.
- `cfg://` writes to map settings such as `modelRoles` now change only the entries they name (`null` removes one), so approval prompts and transcripts show just those entries instead of the whole map, and saving one entry keeps the others in your config.
- During `/live`, the coding agent is told that requests arrive by voice and its final message is read aloud, so it answers in speakable prose instead of tables; it is also told when the live session ends ([#20700](https://github.com/can1357/oh-my-pi/pull/20700) by [@materemias](https://github.com/materemias))
- The task tool's agent list now shows each restricted agent's tools (e.g. `scout` has no shell), and `scout` reports a requested method it cannot perform instead of silently substituting a weaker one ([#7020](https://github.com/can1357/oh-my-pi/issues/7020))
- The tool-call loop guard now also flags consecutive tool calls whose arguments drift only in numbers when the assistant's text repeats, and the loop-guard setting's description covers the wider detection. Progress-bearing arguments such as `grep`'s `skip` and file names inside shell commands stay distinct. Valid pagination and file sweeps are not interrupted ([#13426](https://github.com/can1357/oh-my-pi/pull/13426) by [@nick-maderight](https://github.com/nick-maderight))
- Moonshot no longer accepts `KIMI_API_KEY` as a fallback alias for `MOONSHOT_API_KEY`: the alias silently authenticated Moonshot and exposed Moonshot models whenever a Kimi Code key was set. `KIMI_API_KEY` now belongs to the `kimi-code` / `kimi-code-global` providers; set `MOONSHOT_API_KEY` for Moonshot ([#20509](https://github.com/can1357/oh-my-pi/pull/20509) by [@digi4care](https://github.com/digi4care)).
- Moonshot no longer accepts `KIMI_API_KEY` as a fallback alias for `MOONSHOT_API_KEY`: the alias silently authenticated Moonshot and exposed Moonshot models whenever a Kimi Code key was set. `KIMI_API_KEY` now belongs to the `kimi-code` / `kimi-code-global` providers; set `MOONSHOT_API_KEY` for Moonshot ([#20509](https://github.com/can1357/oh-my-pi/pull/20509) by [@digi4care](https://github.com/digi4care)).
- The eval `commit` draft summary now ends Review with a scoped recovery hint (`show(path)`, then `take(path, units)` for the units your edits or commands such as a formatter produced), and Unrecorded points to `take(path, units)` for part of a file ([#20556](https://github.com/can1357/oh-my-pi/issues/20556))
- LSP servers now shut down after 15 minutes idle by default instead of staying alive for the whole session; set `idleTimeoutMs: 0` in `lsp.json` to keep them running ([#17477](https://github.com/can1357/oh-my-pi/issues/17477))
- `omp plugin disable` and the Settings → Plugins enable toggle now note that running sessions keep the plugin until they restart ([#9722](https://github.com/can1357/oh-my-pi/issues/9722))
- Status line keeps the auto indicator on an auto-resolved thinking effort (e.g. `⟳ high`) so it is distinguishable from a pinned level ([#5951](https://github.com/can1357/oh-my-pi/issues/5951))
- A configured MCP `oauth.scope` now overrides scopes advertised by the server on initial authorization and `/mcp reauth`, so you can request a narrower (or different) scope set than discovery reports ([#7841](https://github.com/can1357/oh-my-pi/issues/7841))

### Fixed

- **Sessions:** Fixed stale output after restart or resume, unexpected jumps in rewind and copy, and todo updates hiding subsequent tool output. Fixed lost background-job status, subagent cleanup, and model restoration on resume ([#20964](https://github.com/can1357/oh-my-pi/issues/20964), [#20811](https://github.com/can1357/oh-my-pi/pull/20811) by [@satansdeer](https://github.com/satansdeer), [#20705](https://github.com/can1357/oh-my-pi/pull/20705) by [@JustasMasiulis](https://github.com/JustasMasiulis), [#20724](https://github.com/can1357/oh-my-pi/pull/20724) by [@JustasMasiulis](https://github.com/JustasMasiulis), [#20656](https://github.com/can1357/oh-my-pi/pull/20656) by [@loishi](https://github.com/loishi), [#20603](https://github.com/can1357/oh-my-pi/pull/20603) by [@JustasMasiulis](https://github.com/JustasMasiulis), [#20610](https://github.com/can1357/oh-my-pi/pull/20610) by [@JustasMasiulis](https://github.com/JustasMasiulis), [#20597](https://github.com/can1357/oh-my-pi/pull/20597) by [@daandden](https://github.com/daandden), [#20533](https://github.com/can1357/oh-my-pi/pull/20533) by [@g0spel](https://github.com/g0spel), [#17611](https://github.com/can1357/oh-my-pi/issues/17611), [#16448](https://github.com/can1357/oh-my-pi/issues/16448)).
- **Terminal and Tern:** Fixed focus, selection, shortcuts, and rendering across forms, pickers, overlays, plan review, and fullscreen. Images size and place correctly more often, including WebP and GIF embeds and annotated pastes. Collab hosts now show when the relay reconnects ([#20969](https://github.com/can1357/oh-my-pi/issues/20969), [#20945](https://github.com/can1357/oh-my-pi/issues/20945), [#20912](https://github.com/can1357/oh-my-pi/pull/20912) by [@thebtf](https://github.com/thebtf), [#20873](https://github.com/can1357/oh-my-pi/issues/20873), [#20791](https://github.com/can1357/oh-my-pi/pull/20791) by [@anatoli-tsinovoy](https://github.com/anatoli-tsinovoy), [#20843](https://github.com/can1357/oh-my-pi/issues/20843), [#20845](https://github.com/can1357/oh-my-pi/issues/20845), [#20842](https://github.com/can1357/oh-my-pi/issues/20842), [#20844](https://github.com/can1357/oh-my-pi/issues/20844), [#20819](https://github.com/can1357/oh-my-pi/issues/20819), [#20793](https://github.com/can1357/oh-my-pi/issues/20793), [#20123](https://github.com/can1357/oh-my-pi/issues/20123), [#17369](https://github.com/can1357/oh-my-pi/issues/17369), [#20771](https://github.com/can1357/oh-my-pi/issues/20771), [#20774](https://github.com/can1357/oh-my-pi/pull/20774) by [@C-W-Z](https://github.com/C-W-Z), [#20746](https://github.com/can1357/oh-my-pi/issues/20746), [#20731](https://github.com/can1357/oh-my-pi/issues/20731), [#20753](https://github.com/can1357/oh-my-pi/pull/20753) by [@yyydddkkk](https://github.com/yyydddkkk), [#20694](https://github.com/can1357/oh-my-pi/issues/20694), [#20681](https://github.com/can1357/oh-my-pi/issues/20681), [#20675](https://github.com/can1357/oh-my-pi/pull/20675) by [@H4vC](https://github.com/H4vC), [#20715](https://github.com/can1357/oh-my-pi/pull/20715) by [@JustasMasiulis](https://github.com/JustasMasiulis), [#20658](https://github.com/can1357/oh-my-pi/pull/20658) by [@H4vC](https://github.com/H4vC), [#20651](https://github.com/can1357/oh-my-pi/issues/20651), [#20620](https://github.com/can1357/oh-my-pi/pull/20620) by [@JustasMasiulis](https://github.com/JustasMasiulis), [#20628](https://github.com/can1357/oh-my-pi/issues/20628), [#20569](https://github.com/can1357/oh-my-pi/issues/20569), [#20576](https://github.com/can1357/oh-my-pi/pull/20576) by [@FYWinds](https://github.com/FYWinds), [#20539](https://github.com/can1357/oh-my-pi/issues/20539), [#20537](https://github.com/can1357/oh-my-pi/issues/20537), [#20552](https://github.com/can1357/oh-my-pi/issues/20552), [#20521](https://github.com/can1357/oh-my-pi/pull/20521) by [@shgew](https://github.com/shgew), [#20512](https://github.com/can1357/oh-my-pi/issues/20512), [#20503](https://github.com/can1357/oh-my-pi/pull/20503) by [@SenCha930511](https://github.com/SenCha930511), [#20642](https://github.com/can1357/oh-my-pi/pull/20642) by [@Petyok](https://github.com/Petyok), [#20548](https://github.com/can1357/oh-my-pi/issues/20548), [#20532](https://github.com/can1357/oh-my-pi/issues/20532), [#20636](https://github.com/can1357/oh-my-pi/issues/20636), [#20691](https://github.com/can1357/oh-my-pi/pull/20691) by [@Quik95](https://github.com/Quik95), [#18605](https://github.com/can1357/oh-my-pi/issues/18605), [#17411](https://github.com/can1357/oh-my-pi/issues/17411), [#16923](https://github.com/can1357/oh-my-pi/issues/16923), [#10664](https://github.com/can1357/oh-my-pi/issues/10664), [#20880](https://github.com/can1357/oh-my-pi/pull/20880) by [@brianzilla](https://github.com/brianzilla)).
- **Compaction and recovery:** Automatic compaction no longer gets in the way of plan review; failed or incomplete responses recover more reliably, and calls to nonexistent tools no longer loop ([#18031](https://github.com/can1357/oh-my-pi/issues/18031), [#10876](https://github.com/can1357/oh-my-pi/issues/10876), [#20754](https://github.com/can1357/oh-my-pi/pull/20754) by [@Waldenz](https://github.com/Waldenz), [#20662](https://github.com/can1357/oh-my-pi/issues/20662), [#15101](https://github.com/can1357/oh-my-pi/issues/15101), [#7932](https://github.com/can1357/oh-my-pi/issues/7932)).
- **Providers:** Fixed Copilot web search, OpenAI-compatible pricing and reasoning metadata, Bedrock model references, OpenRouter prompts, and model switching during streaming. Usage views now handle quota windows, authorization failures, and retry accounting more reliably ([#20667](https://github.com/can1357/oh-my-pi/issues/20667), [#20806](https://github.com/can1357/oh-my-pi/pull/20806) by [@wapenshaw](https://github.com/wapenshaw), [#20858](https://github.com/can1357/oh-my-pi/pull/20858) by [@JustasMasiulis](https://github.com/JustasMasiulis), [#20678](https://github.com/can1357/oh-my-pi/issues/20678), [#20701](https://github.com/can1357/oh-my-pi/pull/20701) by [@dagurval](https://github.com/dagurval), [#20581](https://github.com/can1357/oh-my-pi/issues/20581), [#18756](https://github.com/can1357/oh-my-pi/issues/18756), [#16568](https://github.com/can1357/oh-my-pi/issues/16568), [#16487](https://github.com/can1357/oh-my-pi/issues/16487), [#16081](https://github.com/can1357/oh-my-pi/issues/16081), [#15655](https://github.com/can1357/oh-my-pi/issues/15655), [#15551](https://github.com/can1357/oh-my-pi/issues/15551), [#20879](https://github.com/can1357/oh-my-pi/pull/20879) by [@Xytronix](https://github.com/Xytronix)).
- **Shell and file tools:** Improved GNU compatibility for Bash built-ins, including `grep`, `sed`, and `awk`. Fixed false approval prompts, nested-shell cleanup, and wildcard-rule freezes. File edits no longer treat truncated reads as complete; SSH fixes cover concurrent changes, symlinks, and remote notebooks ([#16631](https://github.com/can1357/oh-my-pi/pull/16631) by [@lHyperionl](https://github.com/lHyperionl), [#20591](https://github.com/can1357/oh-my-pi/issues/20591), [#20686](https://github.com/can1357/oh-my-pi/pull/20686) by [@asuffield](https://github.com/asuffield), [#20241](https://github.com/can1357/oh-my-pi/issues/20241), [#20244](https://github.com/can1357/oh-my-pi/pull/20244) by [@roboomp](https://github.com/roboomp), [#20317](https://github.com/can1357/oh-my-pi/issues/20317), [#20047](https://github.com/can1357/oh-my-pi/issues/20047), [#18855](https://github.com/can1357/oh-my-pi/issues/18855)).
- **Browser:** Fixed relay discovery, concurrent tab use, viewport emulation, and selector and storage validation, along with browser reuse and hidden windows on Windows ([#20809](https://github.com/can1357/oh-my-pi/pull/20809) by [@taibenvenuti](https://github.com/taibenvenuti), [#5397](https://github.com/can1357/oh-my-pi/issues/5397), [#5524](https://github.com/can1357/oh-my-pi/pull/5524) by [@dragonbaba](https://github.com/dragonbaba), [#18858](https://github.com/can1357/oh-my-pi/issues/18858), [#16100](https://github.com/can1357/oh-my-pi/issues/16100), [#16618](https://github.com/can1357/oh-my-pi/issues/16618)).
- **MCP and sign-in:** Fixed discovery on HTTP 415 responses, proxy TLS, OAuth reauthentication, and project-server precedence. Canceled sign-ins and revoked credentials now give clearer errors ([#20588](https://github.com/can1357/oh-my-pi/issues/20588), [#20499](https://github.com/can1357/oh-my-pi/pull/20499) by [@eggpeat](https://github.com/eggpeat), [#20627](https://github.com/can1357/oh-my-pi/issues/20627), [#18609](https://github.com/can1357/oh-my-pi/issues/18609)).
- **Extension and editor tooling:** Fixed JSX/TSX extension loading, custom editor behavior, widget restoration, and stale configuration overlays. Fixed LSP watcher crashes, diagnostics timeouts, and memory use in large trees ([#20853](https://github.com/can1357/oh-my-pi/issues/20853), [#20840](https://github.com/can1357/oh-my-pi/issues/20840), [#20725](https://github.com/can1357/oh-my-pi/issues/20725), [#20546](https://github.com/can1357/oh-my-pi/pull/20546) by [@rierek](https://github.com/rierek), [#20532](https://github.com/can1357/oh-my-pi/issues/20532), [#20517](https://github.com/can1357/oh-my-pi/issues/20517), [#20372](https://github.com/can1357/oh-my-pi/issues/20372), [#17092](https://github.com/can1357/oh-my-pi/issues/17092), [#10701](https://github.com/can1357/oh-my-pi/issues/10701)).
- **Git and worktrees:** Fixed selective commit and cross-worktree edit reporting, including handling of stale or conflicting remote changes ([#20801](https://github.com/can1357/oh-my-pi/pull/20801) by [@Quantum-Quasar](https://github.com/Quantum-Quasar), [#20823](https://github.com/can1357/oh-my-pi/pull/20823) by [@Quantum-Quasar](https://github.com/Quantum-Quasar), [#17446](https://github.com/can1357/oh-my-pi/issues/17446), [#20252](https://github.com/can1357/oh-my-pi/issues/20252)).
- **Dictation:** Fixed live transcription, GPU fallback messages, and completion notifications ([#11040](https://github.com/can1357/oh-my-pi/issues/11040), [#16121](https://github.com/can1357/oh-my-pi/issues/16121)).
- **Settings reference:** Documented 14 `tui.*` settings, including boxed-prompt IME layout, Kitty text sizing, inline image budget placeholders, and Mermaid diagrams ([#20863](https://github.com/can1357/oh-my-pi/issues/20863), [#20956](https://github.com/can1357/oh-my-pi/pull/20956) by [@koeria](https://github.com/koeria)).

### Removed

- Removed speculative reads and shadow eval execution, along with `tools.speculativeExecution.enabled` and `tools.speculativeExecution.maxInFlight`. `task.speculativeLaunch` is unchanged.
- Removed unused public CLI parser exports for configuration, grep, plugins, setup, shell, web search, and updates ([#20526](https://github.com/can1357/oh-my-pi/pull/20526)).

## [19.2.1] - 2026-11-25

### Breaking Changes

- Removed several internal utility exports from the coding-agent package. Import `errorMessage` from `@oh-my-pi/pi-utils/type-guards`, `flattenLine` from `@oh-my-pi/pi-tui/text/sanitize`, and `fuzzyHits` from `@oh-my-pi/pi-coding-agent/utils/fuzzy`; import `stripInlineMarkdown` from `plan-mode/plan-toc`.

### Added

- Background processes started by the bash tool are now detected when the agent stops, allowing them to be registered as services or terminated; background jobs using `&` are cleaned up when the session ends. Configure this behavior with `bash.reapBackground` (RPC mode does not reap processes).
- Added the `o2ctl services` shell commands for adopting an existing process as a named service, listing services, and stopping services.
- Agents can change their own model or a live child agent's model through the `agent://<id>/model` interface, including permitted user-tagged models, and adjust reasoning effort through `agent://<id>/effort` or a model suffix.
- In Tern, pasted-image attachments can be opened in the image annotator; completing annotation replaces the attachment with the edited image.
- Added `archive.transcript(id, { detail, budget, turns })` for rendering compacted, budget-limited views of previous evaluation sessions, with controls for transcript detail and turn ranges.

### Changed

- Session identifiers and session-file paths are now available to all commands run within a session, including evaluation shell commands, `!` commands, `/loop` conditions, and autoresearch runs.
- Isolated subagent and `/wt` ovnfs checkouts now record the session that created or moved into them, and `ovnfs ls` displays that session after the supporting daemon is restarted.
- `/fast` and `/fast ultra` automatically select an eligible account or stored API key, fall back to other accounts at standard speed when limits are reached, and resume using the fast account when it recovers. Refused fast-mode requests no longer disable `/fast` when another eligible credential remains available.
- `history://<id>` now uses the enhanced transcript view with numbered turns, grouped consecutive reads and searches, and `budget`, `detail`, and `turns` query parameters.
- Tern's agent tray now shows running and queued agents before completed agents, with each group ordered by spawn time.

### Fixed

- A queued or steered message keeps its queue pill until it appears in the transcript, instead of vanishing while its request is still being prepared.
- Fixed LSP diagnostics failing to load when imported before the LSP tool.
- Model lookups now reflect catalog changes from an extension provider’s OAuth login, including in mirrored registries.
- Tern browser actions now report the last observed reason a target was not actionable and discard target coordinates received after the deadline.
- Fixed checkout and workspace detection for paths inside directories whose names begin with `..`, so scoped settings, plugin roots, and folder restrictions apply correctly.
- Fixed broadcasts arriving while a subagent is finishing so they no longer replace the subagent's final report.
- On Linux, bash `time -l` and `time -v` now report the measured program's peak memory usage rather than the agent process's usage.
- Fixed zsh scripts rendered in the pseudo shell so shell syntax is displayed correctly instead of replacement characters.
- Fixed ACP session loading and resuming for saved Copilot 1M models during background model-catalog refreshes.
- Fixed Tern browser actions that ran out of time mid-wait reporting a transport timeout instead of why the element was not actionable (disabled, covered, moving).
- Fixed extension OAuth catalog modifiers (`oauth.modifyModels`) not rerunning on a model-catalog refresh when `models.yml` is unchanged or missing, so a login no longer leaves other providers' models unmodified until restart.
- Fixed `tui.colorfulMarkdown: false` and `tui.renderMermaid: false` so they apply consistently to assistant replies, thinking, user prompts, extension messages, summaries, and tool output.
- Fixed rules supplied by extensions in configuration overlays from disappearing when the system prompt is rebuilt.
- Fixed idle follow-ups becoming stuck after extension messages or compaction summaries.
- Fixed resuming goals whose token budget is exhausted so they remain budget-limited, and prevented incomplete-goal reminders from asking the agent to continue while budget-limited.
- Assistant replies show SVG fences and HTML image and page embeds inline again on terminals that support graphics ([#20508](https://github.com/can1357/oh-my-pi/issues/20508)).

## [19.2.0] - 2026-11-25

- `zetacode update` backs up a retired workbench `zeta` launcher before npm takes the bin, so upgrading from 1.5.x no longer fails with `EEXIST`; foreign launchers still fail closed.

## [1.5.42] - 2026-12-26

### Changed

- The composer's prompt field paints the theme's `selectedBg` in the status-band, Claude Code, Pi, borderless, and top-rule shapes; the filled `field` and `rail` shapes use the same gray. The rounded box keeps its framed surface. The input no longer blends into an arbitrary terminal background.
- Hosted TUI chrome now owns the sidebar title row and close/reopen affordances, and figure painters use the same `zetacode.figure.*` roles as the figure emitter.

## [1.5.41] - 2026-12-25

### Added

- `/history` opens one Session history page with Sessions, Tree, Context, Trajectory and Rewind tabs over the existing pickers and viewers. Rewind states that it creates a new session; Tree stays in the current file; `/resume` and `Ctrl+R` keep their standalone behavior.
- Hosted TUI chrome yields to Zeta Terminal: the TUI suppresses its header corners and session tabs when the host advertises `host-chrome`, `q host rail.toggle` toggles the native left rail, and `app.host.leftRail` / `app.host.agentPanel` provide keybindings.

### Fixed

- A partial npm/bun self-update can no longer leave an install whose split bundle references a missing `dist/chunks/<name>-<hash>.js`. Packaging verifies the emitted entries before promotion, and the updater checks the installed manifest version and every chunk reference without running the new launcher; on failure it reports the missing path and rolls back to the running version when possible instead of repairing the launcher with the standalone binary. Previously the install failed at the next launch with `Cannot find module './<name>-<hash>.js'` until a second update.
- A Team/Vibe worker teardown that failed once no longer ignores the workers after a later compaction rotates the transcript segment: the pending mode exit and its workers are anchored to the conversation id, a deferred rotation still runs after the failed exit, and the next `/team on` retries the teardown against the rotated segment. A `/team off` also appends one `mode_change: none` instead of two.
- The sidebar's subagent panel now mirrors the main HUD: only running agents are listed and counted, and rows use the agent display id instead of per-batch `Subagent #N` labels.

## [1.5.40] - 2026-12-24

### Added

- `vibe_send`, `vibe_kill` and `vibe_broadcast` accept `sessions` beside `session`, so one call can steer, kill or notify several workers with a per-target receipt. `outputSchema`, `schemaMode` and `handoffTo` stay single-target and a batch rejects them.
- The sidebar's todo panel renders the same tree as the dock HUD — phases keep their children, completed work stays visible, and the fold is a real toggle. Recent commits in the rail open the git overlay pinned to that commit.
- The sidebar is a panel now: it fills with the theme's `selectedBg`, a one-column divider on its inner edge is draggable (24–60 columns, keeping a 64-column transcript floor), and both corners carry a toggle that closes and reopens it. In attached mode the corner row sits above the session tab strip rather than replacing it.
- `Ctrl+Enter` in the composer sends the draft immediately as steering; `Ctrl+Q` remains the follow-up chord.
- Claude Opus 5.6, Claude Sonnet 5.6 and Gemini Helium are selectable from the refreshed catalog.

### Changed

- The GitHub bot is renamed from `robomp` to `robzeta` throughout: package and console script, package directory and imports, npm script namespace, environment variables (`ROBZETA_*` only, no fallback), Dockerfile, compose service, CLI-contract guard and docs. The two upstream account credits in vendored changelog entries keep their literal handle.

### Fixed

- ACP host mode: `session/load` now replays the host-owned transcript to the client, so a loaded session opens with its history instead of an empty transcript. `session/resume` still reconnects without replaying, and a transcript longer than 2,000 messages announces the omitted history instead of dropping it silently.
- A bracketed paste no longer carries the terminal's own pointer and focus reports into the draft. With pointer tracking on, a mouse move during a paste reached the editor as text and was painted back as a live escape sequence, which filled the screen with raw report fragments and eventually killed the process. The reports are consumed inside a paste now, and every paste ingress strips control bytes before they reach a draft or a cell.
- The first screen no longer draws the side rail and the fullscreen scrollbar over an empty conversation; both return on the first real turn.
- An answered turn ends in one footer row instead of two: the copy glyph leads, the metrics sit between, and the fork glyph closes the row. The separate Copy/Fork word row is gone; the hold menu keeps retry, rewind and the rest.
- Against a host, `/cd` now switches the attached session to that directory (reattaching the host session bound to it, or creating one there) instead of running a local working-directory change; `/move` keeps the relocation meaning. Remote paths are labelled `(remote)` and the workdir menu refuses to reveal a same-spelled local directory.
- Stats prices a custom-provider model from its bundled reference row instead of recording $0 when the id exists in the catalog under a different provider, and a model with no rate card anywhere is marked unpriced rather than counted as free.
- ADR-0038 is superseded by ADR-0112: the PM/Leader/Secretary foundation it preserved was deleted, and the docs that still described it as current now name the model that replaced it.

## [1.5.39] - 2026-12-24

- `remote.hosts.list` on the pages host now lists user-scope hosts only when the request has no conversation selection, instead of reading the serve process working directory's project hosts; a selected workspace still sees its project hosts.

### Added

- TUI: composer info row (current turn elapsed, session tokens, cache hit rate, optional live tok/s), clickable tool-card headers, per-answer **Copy** and **Fork** actions, and right-click copy with a short toast.
- TUI: session tab strip keeps `+` visible with a default current-session tab before the backend reports tabs; connected resume first paint uses cached listings and refreshes live rows without rescanning the session tree.
- `/resume` project usage strip now shows each top model's token share with a progress bar alongside its cache-hit rate.
- `/usage` dashboard header includes the current conversation model and repository context; attached clients read daily activity from the serve `/api/usage/activity` endpoint.
- `/usage` separates the main agent's own spend, tokens and requests from subagents: subagent count, total and average cost/tokens, success rate over finished subagents, and one clickable row per subagent (outcome, cost, tokens, token speed, requests) that opens its transcript and details.
- Agent Hub transcript viewer footer hints are localized and clickable (send, close, expand/collapse, top/bottom); its stats row shows token usage, token speed, duration, cost and context, and clicking it opens per-subagent details (outcome, token breakdown, speed, requests, tools, cost, context, timestamps, artifacts) with a main-usage cross-link back to `/usage`.
- Remote SSH hosts: `zetacode remote add/list/remove` manages `ssh.json` hosts with a loopback gateway port and stable host id; `remote tunnel` opens a managed `ssh -N -L 127.0.0.1:<ephemeral>:127.0.0.1:<remotePort>` tunnel with identity readiness checks and guaranteed child cleanup; `remote attach` attaches the full TUI to the remote serve (optional `--session`/`--new`). MyGo exposes a Remote SSH dialog over `remote list --json`.

### Changed

- Sidebar (`tui.sidebar`) is on by default and renders in plain terminals as well as TSP hosts when the terminal is wide enough (36-column rail, minimum 100 columns).

### Fixed

- Remote SSH: `remote add --key` now reaches the managed tunnel as `ssh -i` (while `remote list --json` keeps omitting identity paths), project-scope hosts resolve from the command's working directory, and MyGo's attach block runs `zetacode remote attach` through a direct `cmd` block instead of an interactive shell.
- `/team off` no longer leaves Team mode, tools, or owner scope behind after compaction rotates the transcript segment or worker teardown fails; deferred segment rotation waits for Team/Vibe exit and cleanup errors are reported after the mode is deterministically disabled.
- Per-turn cost text and `turn_stats` keep sub-cent precision (`$0.0034`, `<$0.0001`) instead of collapsing every small turn to `<$0.01`; `task` subagent usage is included in the turn tally, matching cumulative session totals.

## [1.5.38] - 2026-12-23

### Changed

- Unified per-agent model configuration on canonical `modelAgents` entries: normal `task` runs, Vibe/Team workers, Agents Hub and Models pages resolve model, thinking level and scoped fallback consistently; legacy `task.agentModelOverrides` remains a migrated fallback.

### Fixed

- Repository metadata now names the canonical `Linxira/linxira-zeta` GitHub repository so npm trusted publishing and provenance checks match GitHub Actions.

## [1.5.37] - 2026-12-22

### Added

- Built-in Sculta 3D modeling MCP preset (`mcp.presets.sculta`, default off): opt-in stdio preset for the upstream `sculta-3d@0.4.7` package (`eval`, `inspect`, `tx`, `export`) with user-visible settings/`/mcp preset`/`/extensions` toggles and agent-callable `mcp_manage` install/enable/disable/remove. The preset exposes its four tools directly when enabled so `modeler` workers can use them; Zeta does not vendor or distribute the GPL-3.0-or-later Sculta code (ADR-0189).
- `archive.replay(id, { since?, until? })` in the Eval archive prelude: read-only dry-run replay across `continuationOf` segments and the active branch; reconstructs files from `write`/`edit` records, marks unknown/pruned mutations partial, lists `bash`/`ssh_exec`/`eval` only as dry-run commands, and omits thinking/reply text.
- Claude Opus 5.6 and Claude Sonnet 5.6 catalog rows/rules, plus the Sarvam Token Factory (`sarvam`) and Neuralwatt (`neuralwatt`) providers.

### Changed

- Removed per-request usage rows and read-group usage lines from the transcript; each turn now shows one footer with requests/steps gated by `display.showTokenUsage` and `display.showTurnTime`, in both terminal and TSP.
- Removed legacy `display.hideToolActivity`; `display.toolActivity` is the single startup/live source with config migration.

### Fixed

- Cross-instance `agent://` peers now advertise every live serve-hosted root and standalone session independently, never attached display replicas; `agent://<pid>/<root>` targeting, non-primary reply routing, metadata refresh, and disconnect cleanup keep `agent://peers` live and addressable (ADR-0191).
- MCP Unicode schema regex compilation, `mcp__` host-tool reservation, OAuth endpoint scheme validation, and project MCP/Exa opt-out isolation.
- MCP optional empty string arguments are preserved when the server schema accepts them and omitted only when the schema rejects the empty value, identically on direct and Task-proxy paths.
- Resume now runs unanswered tool calls after display-only messages; idle cache warming stops after a failed main stream; evicted eval `agent()` handles remain usable.
- Decoded-audio budget clamping/source notes and destination-model media limits for compaction and side requests.
- SQLite `+` selector parsing, write format-drift reporting, LSP code-action line filtering, project-local `tsc` resolution, auth-broker token race, todo JSON `op`, `provider/*` slash matching, discovery proxy support, MCP optional empty strings, symlink cwd equality, and `tab.observe` deadline/cancel propagation.

## [1.5.36] - 2026-12-22

### Changed

- Ask/console desktop notification titles now use `zetacode` instead of the retired `omp` name. The TUI still emits the same OSC 9/OSC 99 notification contract; Zeta Terminal's native host converts it to a system notification.

### Fixed

- Cross-instance `agent://` peers now join the daemon's active global room, so `agent://peers` and peer reads/writes include other projects. The roster is ordered by recent activity and shows peer title, project, session id, status, and last activity; plain `@` peer mentions use the same recency order.

## [1.5.35] - 2026-12-20

### Added

- OpenCode-style start screen with centered logo/composer/shortcut hints, clickable working-directory path and version-update action, centered `/cd` directory picker, and Temp default for home launches; project-scope `/resume` shows real usage metrics and `resume.recentCount`; connected hosts own a global session tab registry (`/api/tabs`) with tab switching and close-detach semantics (ADR-0177).
- Unified Inspect page with Context, Trajectory and Rewind tabs. `/context` and `/trajectory` open the corresponding tab, `/branch`/`/rewind` and double-Esc open Rewind, tab switching preserves Rewind state, closed pages restore focus, and `/tree`/`/fork` remain separate. Context and Trajectory follow a focused subagent; Rewind and turn actions are main-session-only (ADR-0181).
- Session-scoped plugin activation with `SessionPluginScope`, session-owned installs, `plugin_manager` `scope` defaulting to `session`, TSP plugin detail All sessions/This session switches, and the hosted `/pages/plugins/` management page (ADR-0178).
- Distinct `/exit` and `/quit` lifecycle commands: `/exit` terminates, `/quit` detaches or promotes a standalone session to a background host, and `/standalone` demotes an attached local session. Exclusive lease handoff uses gateway adopt/commit/handoff/terminate routes with fail-closed rollback; startup auto-attaches to a unique live owner without starting a host, and terminal 409 conflicts stop reconnect loops (ADR-0179).
- Cross-host Resume liveness roster and safe-attach lifecycle (ADR-0174), read-only interactive hexagonal Team topology in Serve pages (ADR-0175), and the bundled `modeler` preset for external Sculta 3D modeling (ADR-0176).

### Changed

- Connected mode defaults `tui.screen` to fullscreen when unset so transcript scrolling stays inside the TUI; the backend-owned session tabs render in the fixed TUI/TSP header region and closing a tab does not stop its session.
- `plugin_manager` mutations default to the live session scope; serve plugin management and pages-host skills routes validate install/update/uninstall actions while rendering plugin text as text.
- Session handoff suspends writes, blocks new prompts/steers and background work while frozen, and refuses ambiguous or conflicting ownership instead of forking or duplicating writers.
- Inspect pages keep Context/Trajectory actions in the dock and dock Rewind's counter/filter bar; Trajectory is a read-only projection with timing, token usage, tool steps and main-session turn actions.

### Fixed

- Provider error classification recognizes Google account-verification 403 policy responses and retries upstream HTTP/2/stream-truncation failures; Codex streaming end events retain the closing content snapshot.
- Composer multiline gutter alignment keeps the corner and vertical guides aligned; directory picker and start-screen layouts stay centered and width-safe.
- Snapcompact frame budgets reserve half the model image budget (minimum one frame) for live screenshots; stats expose per-folder/model aggregation for resume usage.

## [1.5.34] - 2026-12-20

### Added

- Rich agent replies: TSP natively renders safe Rich Markdown (callouts, details, tabs, columns, card grids, timeline, stats, tree, inference badges, clickable `file:line`, diff highlights, sanitized inline SVG, images/media/attachments) with readable TUI/terminal/IM/ACP/export degradation; multimodal attachments and annotator image returns use artifact/blob references; `present` writes a self-contained HTML report with strict CSP/sandbox preview and is off by default (ADR-0170).
- Team projects/modules/role catalog schema v2 with `team_config`, `/team project|role|upgrade|status`, module/path write leases and Hub/status summaries; five-layer identity assembly isolates Team persona/role layers (ADR-0128, ADR-0092).
- First-level Team personas and content-addressed scoped persona plugin packs via lead-only `persona_manage`, with audit journal, versioning and rollback (ADR-0094).
- Persona/conversation/private-DM memory scopes with dual-scope reads, explicit promotion-only persona writes, and default-off persona-only dreaming (ADR-0114, `docs/memory.md`).
- Release-manager and external-liaison role presets; per-group functional coordinator boundary; `manage_agent` member-preserving `set_enabled`/`set_group` switches (ADR-0147).
- Built-in StyleKit MCP preset, per-server `toolExposure: "on-demand"`, discoverable profile-exempt `mcp_manage`, `/mcp preset` and CLI/config flows (ADR-0172); agent-callable OpenDesign `design_status`/`design_enable`/`design_disable` and discoverable `design` tool (ADR-0173).
- Parallel subagent/Team/Vibe writes use optimistic shared-tree concurrency: whole-run checkout writer lease removed, short git locks and Team project/module leases retained, `task.maxConcurrency` queues overflow, session JSON writes are per-session (ADR-0171).

### Changed

- Connected/attach mode no longer auto-resumes or creates empty ghost sessions on bare entry; session deletion is tombstoned and does not rebound; backend print/rpc transport, serve modes, session ownership and 2FA write boundaries are tightened.
- Process execution uses explicit console layouts (`terminal` / `hosted` / `process`) with hidden Windows spawns across JS helpers, shell and VCS paths so attached/backend/console-less sessions never flash console windows.
- Browser lifecycle tracking/cleanup is centralized across dispose, abort, error, timeout, process exit and orphan recovery; plugin CLI/panel/page routes, IM account leases, thread context, outbound allowlist and chat-type classification are aligned.
- Team/Vibe mode exit defers compaction segment rotation while owner scopes are active and performs best-effort teardown, preventing stale parent-session scopes from stranding `/team off`.

### Fixed

- `/team off` reliably exits Team mode after compaction segment rotation or worker teardown failures: Team state, tools, tracking/board overrides, context, owner scope binding and `mode_change: none` are cleaned up, and failures surface to the UI.
- Team fork re-anchoring and relocation refusal, Vibe worker/lease restart and handoff, approval-cache disposal, subagent cancellation/status scopes, TUI chrome i18n/widths and export Markdown link routing.

## [1.5.33] - 2026-12-17

### Added

- `--safe-mode` starts a core-only session with `read`/`write`/`edit`/`bash` (or an explicit `--tools` built-in list), loads no plugins/extensions/hooks/MCP/LSP/skills/rules/context files, and supports `--resume`/`--continue`.
- Prompt history separates free-form prompts from locally executed slash/shell/Python commands, and slash-command/prompt-template expansions are excluded from user-message statistics (`promptOrigin` metadata is stripped before provider requests).
- A bundled, self-extensible example plugin (`example-panel`) ships in the npm package and compiled binaries, seeded disabled and ready for `plugin_manager`/`plugin_inspect` to enable or use as a scaffold reference.

### Changed

- `tools.profile` and `tools.disabled` now enforce the built-in exposure tier, disabled names, and `xd://` enable requests, including when a built-in is named explicitly in `--tools`.
- `plugin_manager` and `plugin_inspect` are available in the full tool tier and in interactive TUI/ACP sessions; loading, reloading, or discarding a dev plugin refreshes slash-command pickers live, and the creator scaffold emits a tool plus a slash command.

### Removed

- The abandoned `pi-messenger` plugin, its docs, and its publish wiring are removed; the official-plugin catalog is replaced by the built-in example catalog (ADR-0158).

## [1.5.32] - 2026-12-17

### Added

- Native audio and video input: `read` supports audio/video for capable models, with provider-native video on OpenAI Responses, Moonshot/Kimi, StepFun, and Gemini, client-executed `video_read` for GPT-6.3, and local audio spectrogram fallback when native input is unavailable.
- `/live` and `Ctrl+L` start a hands-free dictation/STT to speech/TTS conversation without Codex realtime; legacy RPC and extension live APIs remain available.
- The resume picker shows live running status with an animated success-colored indicator while it stays open, and running backend conversations can be stopped with the row action or `S`.
- ACP clients now receive permission dialogs for extension tool approvals, with allow once/always and reject once/always options; internal synthetic reminders are no longer replayed as client-visible turns.
- Fetching a GitHub commit `.patch` or `.diff` URL returns the raw patch. URL reads now report redirects, linked documents, and rewritten line selectors in their notes.
- Workspace directory commands (`/add-dir`, `/remove-dir`) accept shell-escaped paths such as `/tmp/My\ Folder`.

### Changed

- Read-only `session://`, `history://`, and `agent://` transcripts keep pre-compaction and pre-reset turns and render compactions chronologically.
- Sloppy edits now forgive punctuation only in fuzzy matches, prefer whole-line or indentation-matching candidates, handle literal ellipses and unified-diff-shaped Find/Replace input, reject operations that only match earlier operations' output, and no longer rewrite a restatement of its Find.
- Gemini function calls with unparseable arguments are reported as malformed, surface provider finish details, and are omitted with their paired results from Gemini replay; the malformed-function-call corrective retry also runs after a preserved failed turn.
- Anthropic API-key low-credit HTTP 400 responses are treated as usage-limit/billing-cap errors, and credential selection serves last-known usage reports while refreshing expired ones in the background.
- LSP root markers are discovered from any ancestor directory, `reload` refreshes command lookups, session mentions deduplicate by conversation ID, and eval bash exposes `o2ctl` when launch mode is enabled.

### Fixed

- Backend attach replicas no longer resurrect synthetic conversation IDs or the attaching client's launch directory: replica recovery imports canonical session identity/cwd from the backend conversation, repairs or safely quarantines legacy recovered duplicates, and refuses to attach when the backend omits the session working directory. ACP/runtime-settings recover idle older-version hosts on their own ports instead of only failing with a version conflict.
- Backend sessions now converge on the canonical session id, broadcast workspace moves to every attached client, and refuse to open/delete/add a session leased by a standalone Zeta process (`409 session-owned-elsewhere`); explicit attach failures no longer silently fall back to an empty in-process session at the client's launch folder.
- Partial `edit` payloads now return an error while keeping the applied diff visible and committed, and partial-line edits are noted.
- `write` reports the verified post-write byte count, and background bash job results show the tail/deadline suffix only when applicable.
- Removes the catalog's append-only context provider list so append-only context is no longer auto-selected from compat behavior.

## [1.5.31] - 2026-12-15

### Added

- Agent presets now have user-visible Chinese display labels and reusable capability groups: ordinary defaults, Vibe/Team default copies, opt-in enhanced teams, and user-created groups. Role prompts are English task contracts rather than identity claims.
- `/agents` supports group filtering and user-group creation/rename/delete.
- Main agents can use `manage_agent` to draft a persistent preset or user group and write it only after explicit interactive confirmation; workers and headless sessions cannot persist presets.
- First-level workers can opt into their own TODO list with `owns-todo`, preserved across warm/cold revival while parents observe read-only; nested workers never own a TODO.

### Fixed

- `--preset` now applies the saved model preset at launch instead of being a no-op.
- Added optional `wait.watchdog` wakeups for quiet or completed caller-owned wait work.
- OMP v19.6.0/v19.6.1 fixes: retry-veto fallback, binary Bash output handling, append-only context sync, MCP `properties` schema preservation, `/clear` reset boundaries, and long-session fork/resume staging/reload reductions.

## [1.5.30] - 2026-12-14

### Added

- A conversation now has an immutable canonical id shared by every compaction or contested-file segment; resume, attach, listings and aliases resolve historical segment ids to the live file (ADR-0142).

### Changed

- Team Git rows show compact staged/unstaged/untracked markers beside the checkout kind and branch; base repositories remain read-only and worktrees actionable.
- The start card now presents the update line as an interactive row: hovering paints a quiet band and clicking installs the offered version through the existing auto-update worker; without an offer it stays a static version label.
- Computer use asks once after it is enabled whether the user wants the optional DeepSeek Harness CUA MCP or upstream Cua Driver MCP; native remains the default and nothing is installed or switched automatically.
- The model catalog recognizes DeepSeek V4.1 Flash 1214 dated checkpoints on Factory Droid, Cline Pass, Cursor, OpenCode Go, and CommandCode; DeepSeek's first-party API continues to use `deepseek-flash`.

### Fixed

- Hosted embedded shells on Windows no longer create a visible console when launched from a GUI-hosted backend.
- Resuming a compacted v4 conversation now probes the file/segment lease instead of the canonical conversation id, so a valid local resume is not falsely rejected as another zetacode process.

## [1.5.29] - 2026-12-14

### Fixed

- Attached TUIs wait for the backend subagent roster snapshot before the first frame, and a replacement backend rebuilds the replica before its identity is committed; subagent rows, model/queue state and the TODO HUD no longer disappear after a reconnect or resync.
- `/todo expand` and `/todo collapse` now stay in the attached client instead of being refused by the backend.
- Background backend catch-up no longer waits on a busy old host or restarts it; it retries on the next idle sweep.
- Hosted one-shot shell commands share the backend's hidden console on Windows, matching persistent shell behavior and avoiding a ConPTY flash.

## [1.5.28] - 2026-12-13

### Fixed

- Backend-attached bash and named services no longer create a local PTY when the host cannot draw a custom view; they run on pipes instead of flashing a Windows console or stealing focus ([ADR-0140](../../document/adr/0140-hosted-tools-require-explicit-custom-view.md)).
- A newer backend drains the active turn, dialog, queue and subagents before handoff; a bounded timeout reopens admissions and keeps the old host instead of killing work ([ADR-0141](../../document/adr/0141-backend-upgrades-drain-active-work.md)).

## [1.5.27] - 2026-12-12

### Added

- `zetacode --backend-own` starts an invocation-owned backend with an isolated instance root, free loopback ports, and IM/MCP/browser-relay isolation; `zetacode backend status/handoff/restart [--force]` exposes and controls the lifecycle.
- A different-version backend is no longer an unconditional attach failure: an idle backend can hand off in place, while busy work starts a side-by-side instance and leaves the old one running.

### Fixed

- Snapcompact enforces the upstream 5% glyph-fallback budget and preserves the original archive source; a transcript that would lose more than 5% of its visible characters to `?` advances to the next compaction method instead of producing a degraded image archive.
- The TODO HUD now identifies a focused owner, hides completed history on attach/startup, drops a fully closed plan that predates the latest compaction, and no longer leaves a completed plan in the sidebar.
- Agent/TSP blocks can direct-spawn a native guest instead of wrapping it in a pane shell, so Nu, PowerShell 7, and Git Bash deliver TSP frames without shell-specific patches.
- Backend-attached prompts render an optimistic row immediately; the canonical replicated user entry replaces it when accepted. Alt+Up restores backend-owned queued prompts into the composer.
- ACP stdio is documented in `docs/acp.md`: initialize, session, prompt, permissions, and resume limits.
- The stats panel keeps large ports bound; enabled secrets fail closed, auto-repair only re-reads, and shell/console helpers never open a visible console window.

## [1.5.26] - 2026-12-11

### Fixed

- `zetacode update` now accepts the `zetacode/X.Y.Z` output printed by both npm launchers; a successful launcher update no longer falls through to the unsupported Stencil build service.
- An unused `/new` boundary stays lazy: quitting without a turn no longer writes a blank, resumable session.

## [1.5.25] - 2026-12-10

### Added

- Production launches now start or reuse the backend host (`zetacode serve`) and own the session there: `--resume <id>` names the host session, `/new` creates a new host session, `/cd` changes the host working directory, and the session picker shows `running` from host leases. Explicit `--standalone` and `--no-session` launches stay in-process.
- ACP runs as a client of the backend host: session new/load/resume/list/prompt/cancel/close, fork, model and thinking configuration, permissions and elicitation are bridged to the host; unmatched dialogs fail closed.
- Team mode can attach the current session to an existing Team without starting a second conversation.

### Fixed

- Tests, CI, and `--no-session` launches stay in-process and never attach to an ambient `zetacode serve`; explicit `--backend`/`--attach` still names its host.
- Resuming a session owned by another live process is refused; same-process resume is allowed.

## [1.5.24] - 2026-12-09

### Added

- `/relay [focus]` writes a ten-section handoff document at `.zeta/relay/<timestamp>.md`; ordinary sessions continue with `/new`, Team mode with `/clear` so the session id and workers survive.

### Fixed

- Chinese mode translates slash-menu descriptions and completion hints, default session and model labels, and recap and status notices. New idle recaps follow the selected language.
- Typing `、` or `／` at the start of the composer now opens the slash-command menu, like `/`. Punctuation in a message stays unchanged.
- Resumed sessions can continue when a saved image is missing. The model sees a text notice in its place; other images and the saved transcript are preserved.
- Team workspace repositories can be opened while their Git summaries are still loading. Slow status scans no longer overlap the next automatic refresh.

## [1.5.23] - 2026-12-06

### Added

- Composer attachment chips appear as soon as an image paste starts, show loading progress, and keep input responsive while large images or OSC 5522 transfers finish; submitting waits for the image.

### Fixed

- `/cd` switches workspace/session without moving the current transcript; `/move` remains the explicit relocation command.
- Fleet wait-card tiles open live job output, agent rows open their chat, and finished items leave a receipt.
- The working row keeps the last tool intent after `turn_start` and hands off to the newest still-running tool.
- Eval model results include the cell’s `log()` lines within the inline budget.
- A failed memory reset no longer stops a new session from answering; rotated provider credentials use compare-and-set disable.

## [1.5.22] - 2026-12-05

### Added

- Slash commands accept a leading `、` or `／` from Chinese IMEs when it names a registered command; unknown aliases stay ordinary text.

### Fixed

- The board tool stays Team-only by default; `--tools board` or `xd://enable board` opts in.
- MCP tool calls restart a session after a redeployed HTTP server answers 502/503.

## [1.5.21] - 2026-12-03

- Zeta Terminal's terminal cog menu defaults **Agent rendering** to TUI and can opt into TSP from the same menu (new panes; the default path sets `PI_TUI_NATIVE=0`) and switches the interface language between English and 中文. A first run follows the system language. The packaged Terminal carries a matching `zetacode` and prefers it over PATH, so no npm uninstall is required.
- Settings → Runtime → Identity (two-factor) and IM pages are mounted again and follow the selected language, including status rows, hints, choice labels and dynamic instance/conversation summaries.
- Zeta Terminal keeps input focus in the visible conversation. Model search and effort controls work with the keyboard and pointer, and live subagent rows open a dedicated Activity page. See ADR 0110 for the input contract.
- In Terminal Resume, All projects lists paths by latest activity and shows five conversations per path, with an option to reveal older entries. Saved pins remain visible without changing that order.
- Native TSP subpages, Git, Model, Resume and Settings close through an upper-right control and carry a grip that moves the panel within the Terminal. Provider marks render their initials instead of a fallback dot, and dialog actions are real buttons in both the plain TUI and TSP. Dialogs keep keyboard and pointer focus while covered cards stay inert, and a committed conversation opens at its latest message without losing a manual scroll.
- Intermediate tool calls fold into one expandable group that keeps the current file and summed red/green line counts visible; `display.tspToolCards: full` restores full cards. `/hotkeys`, Git help and Settings labels, descriptions and provider-limit copy follow the selected language live. Every visible builtin slash description and the welcome tip body now switch too, with a parity test that blocks an untranslated builtin after a sync.
- TSP panels consume the active light/dark palette and session accent, blend transparent backgrounds, and fit narrow pickers, Git toolbars and slash descriptions without horizontal page scroll. Picker, Git and expanded tool rows carry table separators, and the open Settings window keeps switching labels and descriptions live after an upstream merge.
- Attached Resume switches between backend sessions. `/cd` changes the directory for new work while background jobs keep their launch directory and deliver results to their original session. See ADR 0088.
- Correction to the 19.3.0 notes. The right sidebar is available through `/sidebar`. It is off by default.

## [1.5.20] - 2026-12-01

### Fixed

- Added `/strategy` prompt-only review, QA, speed, delete-half, and gremlin directives.
- Restored title usage accounting, restart safety, shell termination, MCP host lifecycle, and singleton-bucket contracts.

## [1.5.19] - 2026-11-30

### Added

- `/ambient` adds an opt-in TSP-only ASCII fish tank; it is off by default, never paints on plain ANSI hosts, and honors reduce-motion.
- `modelAgents` and scoped `fallbackScopes` give each subagent and Vibe/Team role its own model, effort and fallback chain without migrating existing `modelRoles`.
- Team Board reads the Team root's `.zeta/board` cards; Calendar reads `.zeta/calendar/events`; Mail reads `mail/*.eml` with a bounded text parser.
- Settings -> General adds an Emoji labels switch; team tabs fall back to text-only labels when it is off.
- `/cd` completion and the directory picker cover POSIX `/`, refreshed mounts, pins and roots; directory caching is bounded and invalidatable.
- The sidebar includes cached Git status and an unread BTW entry; third-party widgets stay opt-in.
- `/btw queue` (also `/btw list`) opens a side-question drawer: unread and recent questions with answer previews, Enter opens one in BTW history, `i` adds a bounded context pack to the draft, `x` dismisses, and `/btw open <id>` / `/btw dismiss <id>` work by id. The unread count is published as `btwQueueUnread` for a status-line or side-region BTW entry.
- Zetacode defaults to Terminal's embedded Chromium through `ZETA_BROWSER_CDP_URL`; agent pages recycle at turn end, after 5 minutes idle, and at a per-owner tab cap unless `persist: true`.
- TSP now advertises the Tern protocol identity and full v1 kind set, accepts flow, font, stylesheet, listen, and closable surface settings, and renders the added kinds.
- OMP v19.3.0 runtime integration, including the Google Gemini Interactions provider and Google API-key login.

### Changed

- Settings no longer adds a top-level Runtime page; identity and IM remain child pages of the existing Interaction settings.
- The composer's More Models flyout links to model visibility, where exact `provider/model` entries can be hidden without hiding an entire provider.
- The Windows desktop installer now repairs the Start Menu and desktop shortcut AppUserModelID, so the taskbar associates the running window with the Zeta icon.
- Sidebar project names are explicitly left-aligned instead of inheriting the button's centered text alignment.
- Release notes now start with a user-facing summary; technical traceability is folded at the end.
- Zeta extensions and product surfaces were migrated to the 19.3 runtime APIs while retaining Team, IM, settings, TSP and terminal behavior.

### Fixed

- Cleared upstream OMP residue across CLI names, roles, env keys, completion functions, and archive manifest identity.

## [1.5.18] - 2026-11-29

### Added

- `/team` opens the full Team workspace and `/team hub` opens the dedicated Hub with rooms, events, composer, roster and task actions.

### Changed

- `zeta` is now the local-first coding-agent binary; `zetacode` remains the shared-Host TUI.
- The archived `web` command is retired. `serve` is the only headless backend.
- Settings page titles/leads, sidebar/Team/BTW chrome and runtime host errors follow the active language.
- `/2fa` and `/im` reuse or start the matching local serve host instead of dead-ending when none is running.

## [1.5.17] - 2026-11-28

### Added

- The right sidebar is back (`tui.sidebar`, now on by default, and `/sidebar`): the native TSP surface gets a side rail with the context gauge, todo/plan, detached agents and MCP health, while plain terminals keep those HUDs in the dock.

## [1.5.16] - 2026-11-28

### Added

- Binary file previews render a bounded read-only hex window, and local previews can open the file in `zetaide` without replacing the in-app editor.
- `serve` mounts the Team/Rooms/IM pages at `/pages/{team,rooms,im}`, the model control page at `/pages/models`, and advertises `identity.pages`.
- The TUI restores Settings → Runtime → Identity & devices / IM runtime; `/2fa`, `/channels` and `/im` open them directly, including in attached sessions.
- The model control page projects provider visibility, roles, normalized fallback chains, per-agent/Team/Vibe targets and typed model kinds from one secret-free snapshot, with a Blueprint view.
- The ACP panel gains session list/switch, model and effort controls, and a visible prompt queue.

### Changed

- Resuming a session whose saved model disappeared now keeps the current or first credentialed model, records it on the session, and warns instead of refusing to resume.

### Fixed

- Fullscreen TUI menus (settings, model hub, dashboards) restore the pre-pi-tui mouse tracking level, so click, hover and wheel work in plain terminals again.
- Team/Rooms/IM pages recover room membership, IM state and auth-loss cases instead of showing another room/chat's stale data.

## [1.5.15] - 2026-11-27

### Fixed

- Restored backend attach for the TUI: bare `/resume` opens the host session picker, cwd/settings follow the backend workspace, and `zeta update` restarts live backends. Read pagination, approval policy keys, shell worker child reaping, and the 19.2 native contracts are restored.

## [1.5.13] - 2026-11-21

### Changed

- Z Work Studio advances to the Studio v0.2.4 renderer/shared packages through the Zeta Host adapter, without downgrading the OMP 18.22 runtime.
- Plan mode is no longer armed from guessed wording. It requires a visible Ask confirmation (`plan_mode=yes`, any language) or the user's `/plan` / `/ultra plan` command; timeouts and simple proposal/方案 requests do not count. Writing `local://<slug>-plan.md` outside active plan mode is rejected.
- Backend mode is on by default. A TUI connects to a reachable machine-wide backend without starting one, and falls back to its own local process when none is running; explicit `--backend`/`--attach` still fails closed. The Desktop install owns the login item by default; npm keeps the bundled-only OS autostart gate.
- BTW answers can be sent back to the working main agent: `C` sends only the latest answer, the panel menu can send the full question/answer conversation or multiple space-selected topics, and the complete transcript can be copied. Escape stops only the current BTW lane; Backspace returns to the coding-agent page.

## [1.5.12] - 2026-11-20

### Added

- A bare `zetacode` launch now starts or reuses one shared Host instead of racing a second daemon; `zetacode web` serves `web-app` directly.
- Studio Team opens the full workspace: Team tabs, tasks, rooms, direct-message rooms, Board, Calendar, Mail and IM chat.

### Fixed

- Resuming a session keeps background jobs running and delivers their results to the transcript that owned them.

## [1.5.11] - 2026-11-20

### Fixed

- Fixed a 1.5.10 startup crash when `web.yml` contained IM instances created by the instance editor with an empty peer allowlist; empty peers remain deny-by-default but are valid config.
- Fixed a disassembler connection race where a reference closed just before disconnect could issue one request into the destroyed host and report its exit instead of `dsm.open`.

Older entries are archived in [packages/coding-agent/CHANGELOG.md@0d1952571415](https://github.com/Linxira-OS/linxira-zeta/blob/0d1952571415c72cca38cd02ff3728cbbd3d3584/packages/coding-agent/CHANGELOG.md).
