# Zeta Terminal User Guide

A short guide for everyday use. Full documentation: <https://linxira-os.github.io/zh/docs/>.

## Supported platforms

- **Windows 10/11 x64**: WebView2, Nushell or PowerShell 7+ (`pwsh.exe`). Windows PowerShell 5.1 and `cmd.exe` are not supported.
- **Linux x64**: GTK 4 and WebKitGTK 6.0. Nushell is recommended; Bash, Zsh and Fish are also supported.
- **Full packages** include a matching `zetacode` CLI and `zetaide` beside the Terminal host and prefer them. **Pure packages** omit both and use the matching commands from PATH or system packages (Arch/LinxiraOS may use system packages).

## First launch

Start Zeta Terminal. A fresh profile opens a bilingual welcome guide with a language dropdown that switches the whole shell and persists the choice; reopen the guide any time with `F1`. The starter workspace opens with a terminal and the right-side widget rail. The window uses Zeta Terminal's own top bar, tabs, workspace menu and minimize/maximize/close controls; there is no native menu bar.

## Workspaces, tabs, panes and windows

- Click the workspace name in the top bar to open, save, switch or create workspaces. Right-click the workspace name for Open, Save, New, Rename and Delete actions. Multiple workspaces stay saved in the Terminal profile; there is no permanent left sidebar.
- Top tabs are pages. Use the tab bar to create, close, rename, reorder and drag tabs; drag a tab past the window edge (or choose **Move tab to new window**) to tear it out into an independent window.
- Each tile/pane inside a page owns its own small tab strip and can hold terminal, files, browser, System Info, Resource Manager or other blocks. Split a pane, drag the divider to resize, or magnify the focused pane. Pane tabs can also be torn out into their own window.
- The right widget rail opens the common surfaces: **Terminal**, **Files**, **Web**, **System Info**, **Resource Manager**, **Git** and bottom **Settings**. `Ctrl+N` / `Cmd+N` opens a new block using `app:defaultnewblock`.
- **New Window** from the tray creates another window connected to the same Terminal backend; each window keeps its own active workspace and tab.

## Tray and background behavior

- Zeta Terminal keeps a system-tray icon with its own logo. Click it to show or create a window; right-click for Open, New Window, Settings, Start at login, Close to tray and Quit.
- **Close to tray** is on by default: closing the window hides it while terminals and blocks keep running. Disable it in Settings or the tray menu to make closing the last window quit.
- **Start at login** is off by default. When enabled, a login launch starts hidden in the tray when the tray is available.
- Only one Zeta Terminal host runs per profile. Launching it again focuses or restores an existing window.

## Files, cwd and shells

- Terminal blocks run local PTYs through the shell chosen by Zeta Terminal, or a configured SSH connection (local/SSH status is shown in the terminal strip; switch with `Ctrl+G` / `Cmd+G`). Zeta Terminal does not modify your login shell.
- Nushell, Bash, Zsh, Fish and PowerShell 7+ report their working directory with OSC 7. The Files widget opens a file tree rooted at the current tab's first terminal cwd and follows it as you `cd` in the terminal or change the Zeta Code session cwd. Click a file in the tree to preview or open it.
- Changing the Zeta Code session cwd updates the hosting terminal block's cwd metadata and the Files tree; a live parent shell cannot be externally chdir'd, so the updated cwd applies to the Files tree, new blocks and durable/restarted shells.

## System Info and Resource Manager

- **System Info** shows real host/hardware readings, bounded CPU/memory history graphs, and a collapsible calendar with local date/time. GPU fan and temperature cards stay hidden when the device cannot provide them; right-click the page and choose **Show unavailable GPU sensors** to display them manually. The CPU card reports physical cores and logical threads/SMT when the OS exposes them; the CPU cores card toggles **Cores** and **Threads** so you can inspect aggregate per-core or per-logical-thread utilization. Windows uses PDH/WMI topology, Linux reads sysfs topology and `/proc/stat`; a device without exact SMT mapping shows the per-thread view instead of guessing pairs. Seconds are hidden by default; enable them in the System Info clock control. Unavailable metrics display as unavailable rather than guessed values.
- The primary GPU is the first hardware adapter, with virtual display adapters kept as fallbacks. Utilization comes from OS GPU counters (PDH on Windows, DRM/sysfs or `nvidia-smi` on Linux); total VRAM uses the Windows driver registry size when available and vendor readings where exposed. Fan/temperature inside the GPU need vendor SDKs or `nvidia-smi`; when no reliable reading exists the card says **Unavailable** rather than copying a CPU thermal zone into the GPU slot.
- **Resource Manager** is the task-manager view: PID, PPID, name, CPU%, memory/RSS, threads and state, with sortable columns, name/PID filtering and a full scrollable list. Hold **Ctrl** to freeze the snapshot and current sort order; release to resume. **End** asks for confirmation, tries normal permission first, and on access denial requests explicit elevation (Windows UAC or Linux pkexec/sudo) without storing credentials or running the whole app elevated.
- Tiles and page-like blocks carry a standard top-right close control; terminal, preview, browser and Git chrome use the same icon and tooltip. Window-scoped menu shortcuts use MyGo’s platform symbols (Ctrl on Windows/Linux, Command on macOS), while terminal copy/paste shows the exact per-platform chord. Right-click menus in these pages and the surrounding chrome use the Terminal theme and shortcut labels; empty or irrelevant context menus are suppressed.

## Terminal and coding agent

Run `zetacode` in a terminal block to start the coding agent. The `agent:renderer` setting selects how it renders:

- `tui` (default): the plain terminal UI.
- `tsp`: the native TSP surface inside Zeta Terminal.

With TSP enabled, open a new terminal block after changing the setting. TSP supports transcript, tool cards, pickers, dialogs and composer input; an unresponsive or unsupported guest falls back to terminal output. Zeta Code reports cwd changes back to the terminal so the Files tree follows the active workspace.

## Browser and preview blocks

Web blocks use the system WebView (WebView2 on Windows, WebKitGTK on Linux) with native browser chrome and tabs; the right-rail **Web** button opens this surface at `web:defaulturl` (the Zeta repository by default), and new tabs use the same homepage. Address-bar searches use Bing when the UI language is Chinese and Google when it is English; a custom `web:defaultsearch` template takes precedence. Set `web:defaulturl` to `about:blank` if you prefer a blank browser start page. On Windows the agent can automate embedded pages through WebView2 CDP. On Linux, WebKitGTK has no CDP endpoint, so agent browser automation uses the external Chromium/CDP fallback.

Preview blocks render local Markdown, text, unified diffs, CSV/TSV tables and common images. Other formats open in an external application or `zetaide` when available.

## Settings and language

Open Settings with the gear button at the bottom of the right widget rail (`Ctrl+,` / `Cmd+,`) or from the tray. The native settings dialog groups options into **Terminal** and **Zeta Code** sections with human-readable labels and descriptions instead of raw setting keys:

- **General**: start at login, close to tray and interface language.
- **Appearance / Editor / Terminal**: native theme, editor and terminal behavior such as scrollback and inline images.
- **Agent**: agent renderer (`tui` or `tsp`) and related Zeta Code options.
- **Models**: loads the available Zeta Code model catalog from `zetacode models --json` and lets you search, inspect context/output/cost/reasoning metadata and copy a model selector. Refresh reloads the catalog.
- **Settings**: raw `settings.json` access for advanced keys; only known keys are shown with labels in the regular sections.

`app:language` accepts `en` or `zh-CN`; it applies to the native UI and tray, and is shared with configured agent sessions. `agent:renderer` selects `tui` or `tsp` for new agent panes. The built-in Help guide and welcome tutorial can be switched between English and Simplified Chinese. Windows use system acrylic vibrancy where available and fall back to solid theme surfaces when transparency is unavailable.

## Keyboard shortcuts

| Action | Windows/Linux | macOS |
|---|---|---|
| New tab | `Ctrl+T` | `Cmd+T` |
| New block | `Ctrl+N` | `Cmd+N` |
| New workspace | `Ctrl+Shift+N` | `Cmd+Shift+N` |
| Split right / down | `Ctrl+D` / `Ctrl+Shift+D` | `Cmd+D` / `Cmd+Shift+D` |
| Magnify pane | `Ctrl+M` | `Cmd+M` |
| Close pane / tab | `Ctrl+W` / `Ctrl+Shift+W` | `Cmd+W` / `Cmd+Shift+W` |
| Rename tab | `F2` | `F2` |
| Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` | `Cmd+Tab` / `Cmd+Shift+Tab` |
| Jump to tab 1–9 | `Ctrl+1`…`Ctrl+9` | `Cmd+1`…`Cmd+9` |
| Move focus between panes | `Ctrl+Shift+Arrow` or `Ctrl+Shift+H/J/K/L` | same |
| Refocus block | `Ctrl+I` | `Cmd+I` |
| Split before / after | `Ctrl+Shift+S` then arrow keys | same |
| Switch connection | `Ctrl+G` | `Cmd+G` |
| Terminal copy / paste | `Ctrl+Shift+C` / `Ctrl+Shift+V` | `Cmd+C` / `Cmd+V` |
| Clear terminal | `Ctrl+K` | `Cmd+K` |
| Terminal newline | `Shift+Enter` | `Shift+Enter` |
| Pause Resource Manager while held | `Ctrl` | `Ctrl` |
| Open settings | `Ctrl+,` | `Cmd+,` |
| User Guide | `F1` | `F1` |

## Troubleshooting and known limits

- **Windows shell prompt**: install Nushell or PowerShell 7+. Windows PowerShell 5.1 and `cmd.exe` are intentionally rejected.
- **Linux window**: install GTK 4 and WebKitGTK 6.0 runtime packages. Zeta Terminal ships no Chromium.
- **Browser automation**: on Linux use an external Chromium/CDP browser; WebKitGTK automation is not available.
- **Cwd shells**: shells without OSC 7 integration fall back to workspace/block cwd metadata; they do not invent a cwd.
- **Package updates** are disabled in the current beta packaging line. Use the package manager or a new build to update.
- **Headless or remote sessions**: open files in the connected terminal or IDE; remote preview is not rendered natively.

## Help and feedback

Open the user guide with `F1` (or from the workspace/Help menu). The **About Zeta Terminal** button in the guide shows version, build and platform information. Report Zeta Terminal issues to the Zeta maintainers at <https://github.com/Linxira-OS/linxira-zeta/issues>; do not report Zeta-specific issues to the upstream Wave Terminal project.
