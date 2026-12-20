# Background daemon (`zetacode daemon`)

`zetacode daemon` manages a **background** backend. It does not redefine
[`zetacode serve`](./cli-reference.md#subcommands): `serve` is still the
foreground process that owns its ports, prints its URLs, and exits on Ctrl+C.
The daemon simply spawns that same `zetacode serve` command detached, keeps a
record of the pid and ports, and appends its output to a log.

```sh
zetacode daemon status [--json]
zetacode daemon start [--web-port 43141] [--stats-port 43147] [--gateway-port 43143]
zetacode daemon stop [--timeout <seconds>]
zetacode daemon restart
zetacode daemon logs [--lines 80] [--follow]
zetacode daemon install-autostart
zetacode daemon uninstall-autostart
```

`zetacode` with no arguments starts its own interactive process. With
`backend.enabled` on, it reuses or starts the machine-wide backend; `--standalone`
keeps it local. Print/json runs use a reachable backend when `backend.enabled`
is on and stay local when none is reachable; explicit `--backend`/`--attach*`
flags fail closed. ACP has a host mode governed by the same switch (`--standalone`
keeps ACP local); RPC stays local and rejects explicit backend flags. Attaching
is otherwise a separate surface.
`start` accepts the same exposure flags as `serve` (`--host`, `--tls`,
`--tls-cert`, `--tls-key`, `--allow-plain-http`, `--channels`), and the same
refusals apply: a non-loopback bind still needs `remote.token` and TLS (or an
explicit plaintext opt-in).

## Backend mode

`backend.enabled` (default `true`) is the machine-wide switch. It is a
**global-only** setting (`~/.zeta/agent/config.yml`); a project config cannot
enable a background service.

- **Off** — every bare `zetacode` launch is a local process. Nothing is
  auto-started, probed, or attached.
- **On** — a bare interactive TUI reuses the one default backend when it is
  live, or starts it before opening the session. A bare print/json `zetacode`
  becomes a backend client when one is reachable and otherwise stays local; a
  bare ACP launch uses host mode (and starts/reuses the host).
- **`--standalone`** — force a local process even while the switch is on. It
  never registers or listens, and may coexist with the backend.
- Explicit `--attach`, `--attach-session`, `--attach-new`, `--backend`,
  `--backend-url`, and `--backend-own` still select backend mode on their own;
  the switch governs the implicit TUI/print/ACP default, not an explicit request.
  The standalone `zeta` bin rejects these flags (naming `zetacode`), and RPC
  modes always run locally and reject them.

```sh
zetacode backend status [--json]
zetacode backend on [--workspace <dir>]
zetacode backend off [--timeout <seconds>] [--force]
zetacode backend handoff [--gateway-url <url>]
zetacode backend restart [--force] [--gateway-url <url>]
zetacode backend migrate [--wait <seconds>] [--json]
zetacode backend doctor [--json]
zetacode backend logs
```

| Action | Behaviour |
| --- | --- |
| `on` | Sets `backend.enabled=true`, records `backend.workspace` (default: the stable `~/.zeta/workspace`), and starts the hidden detached backend there. Idempotent: an already-running backend is reported, not duplicated. Refuses when more than one live backend is registered. |
| `off` | Sets `backend.enabled=false` immediately. New clients become local; active work is drained before the backend is stopped. Drain uses the full backend work state (running turns, admitted submissions, queued input, pending approvals/dialogs, active subagents, and registered probes), not only busy turn ids. `--timeout` bounds the wait; `--force` stops immediately. After the backend stops, attach replicas under `<config root>/backend` are imported into normal resume history, so a standalone `zetacode --resume` can reopen the full backend conversation. Attach mirrors for a backend whose transcript is not already in this client's standard sessions tree are written into that tree, so `/resume` finds them even while the backend keeps running. `backend on` during a drain cancels the drain and leaves the backend running. |
| `status` | Prints the switch, default workspace, backend pid/URLs, and running-session count. `--json` is machine-readable. |
| `doctor` | Read-only machine check: live host count/pid/version/URLs, own-instance roots, the daemon record, config/session/replica roots, `models.yml` path and mtime, a warning when it changed after the live host started, replica count, and stale registrations removed by the sweep. `--json` is stable for scripts. |
| `logs` | Prints the tail of the same daemon log. |

The backend runs detached, so closing the terminal that launched it does not
stop it. Only one backend is expected; a second live registration is an error
to clean up, not a candidate for automatic selection. `daemon start` remains a
low-level explicit command; `backend on` is the normal switch.

### Safe version handoff and restart

A newer client that finds an older backend endpoint does not kill it:

| Action | Behaviour |
| --- | --- |
| Implicit backend launch | Discovers the old backend, asks `POST /api/server/handoff` for an idle handoff; if it answers `READY`, the old process flushes sessions, releases its ports, starts the new version, and exits. If the handoff route is missing or unhealthy and the host is idle, it performs the same non-forced restart as `backend migrate`; if the host answers `BUSY`, the client starts a same-version backend beside it (`--backend-own` semantics, free ports). A live host is never terminated before handoff or restart. |
| `backend handoff` | Same protocol from the command line. Refuses with the exact busy reasons; never forces. |
| `backend restart` | Idle check first. Busy → refuses and prints the reasons plus the `--force` hint. `--force` flushes transcripts, terminates only the selected pid, starts the current installed version on its ports, waits for health, and reports failure. Never touches another instance. The attached `POST /api/server/restart` route follows the same rule: loopback-only, answers `409` with `{ accepted: false, reason: "busy", reasons }` while work is active, and restarts only when the local caller explicitly sends `{ force: true }`. |
| Attach reconnect recovery | Recovery is non-forced: it re-reads backend work state and refuses to restart a host with a turn, dialog, queued input, or subagent in flight, leaving the busy host running. |
| `backend migrate` | Every live different-version backend is offered an idle handoff to this CLI's version on its own ports; if the handoff route is missing, an idle host gets a non-forced restart. Busy hosts and isolated `--backend-own` instances are left alone unless `--wait` gives them a bounded retry window. Then imports attach replicas into resume history. Reports each target and exits nonzero if any host could not migrate. |
| Explicit `--attach`/`--attach-session` | Fails closed on a version mismatch; it never switches to another backend. |
| `--backend-own` | Starts an isolated backend on free ports and a private runtime root; never discovers or reuses one. |

Every decision is appended to `<config root>/run/backend-audit.jsonl`
(`action`, pids/versions, ports, flush counts, reasons, result).

`backend status` reports each live instance's pid, version, ports, isolated
instance root (for own backends), active work blockers, and whether
handoff/restart is safe.

Handoff request rules: only a genuine loopback request is accepted; the body
carries a nonce and the replacement argv; the old process answers `BUSY` when a
turn, admitted submission, queued input, approval dialog, or active subagent
exists, and `READY` otherwise. A replacement that fails to answer within the
timeout is killed and the old process re-execs itself, so service is restored.

### Supervisor and idle self-retire

For a long-lived server, run `zetacode serve` (or `zetacode daemon start`) under
the platform supervisor: a user systemd unit, a launchd agent, or a Windows
service wrapping the installed `zetacode`. The supervisor starts the installed
version; upgrades then use `zetacode backend handoff` (safe, idle-only) or
`backend restart` instead of a reboot.

Isolated instances (`--backend-own`, `serve --own-instance <root>`) also
self-retire: a newer instance writes `<root>/retire.json` for older own
instances of a different version. The old process exits only after the marker's
TTL (default 60s) *and* when it is idle with no live session, logging the reason
to the audit trail and keeping session files on disk. Their `own: true` per-pid
registry records are visible only to the owning pid: other launches never
discover, probe, reuse, or hand off an isolated instance.

## Installation forms and autostart

Serve is a machine-level process, so its autostart belongs to the installation
form, not to `zetacode` startup:

| Install form | Serve lifecycle | Autostart owner |
| --- | --- | --- |
| npm global (`@linxiraos/zeta`) | the TUI ensures/reuses the Host on launch; no OS service is registered | none; login autostart is bundled-app only |
| Arch/pacman package | the package may register a user service; the service starts `serve`, not a TUI | package metadata / explicit `systemctl --user enable` |
| Desktop installer | the Electron shell owns its bundled service lifecycle for that app | the installer or desktop login item |

A `zetacode` TUI launch with backend mode on reuses a healthy Host or starts one
before opening its session; `--standalone` (or `backend.enabled: false`) keeps
it local. Bare `zeta` is always standalone and never starts or discovers a
Host. A TUI never asks the installer, package service, or desktop shell to
start serve. On the npm form the Host therefore starts with the first
`zetacode` launch, not at login; only the bundled desktop install owns a login
item.

## Lifecycle

| Action | Behaviour |
| --- | --- |
| `start` | Spawns `zetacode serve --no-browser …` detached and writes the daemon record. **Idempotent:** if a backend is already running, prints its pid and port and does nothing else. |
| `stop` | Terminates the backend (graceful first, hard kill after `--timeout`, default 10s) and removes its records. A stale record (dead pid) or corrupt state file is cleaned immediately — it never waits on a pid that is gone. |
| `restart` | `stop` followed by `start`; starting when nothing runs is the same as `start`. |
| `status` | Reports the live backend (pid, ports, URLs, source) or the stale record. `--json` prints the shape below. |
| `logs` | Prints the last `--lines` lines of the daemon log; `--follow` streams new lines until Ctrl+C. |

Only one backend runs per user. `start` serialises concurrent invocations,
records the live backend in `<config root>/run/daemon.lock` (the shared
instance-lock format), and also recognises a `serve` instance registered in
`serve.json` — so it will not start a second backend beside a foreground
`zetacode serve`.

Daemon records live under `<config root>/run` (`~/.zeta/run` by default):

| File | Purpose |
| --- | --- |
| `daemon.json` | pid, ports, URLs, cwd, start time, log path. |
| `daemon.log` | Combined stdout/stderr of the detached `serve`. |
| `daemon.lock` | Live-backend pid in the shared instance-lock format. |
| `daemon.start.lock` | Short-lived mutex that serialises `daemon start`. |

## `status --json`

```json
{
	"running": true,
	"stale": false,
	"pid": 4812,
	"port": 43141,
	"webPort": 43141,
	"statsPort": 43147,
	"gatewayPort": 43143,
	"webUrl": "http://127.0.0.1:43141",
	"statsUrl": "http://127.0.0.1:43147",
	"gatewayUrl": "http://127.0.0.1:43143",
	"startedAt": "2026-10-21T09:12:00.000Z",
	"cliVersion": "1.4.0",
	"source": "daemon",
	"statePath": "/home/me/.zeta/run/daemon.json",
	"lockPath": "/home/me/.zeta/run/daemon.lock",
	"logPath": "/home/me/.zeta/run/daemon.log",
	"autostart": {
		"platform": "linux",
		"supported": true,
		"installed": true,
		"enabled": true,
		"active": false,
		"path": "/home/me/.config/systemd/user/zetacode-daemon.timer",
		"setting": true,
		"installForm": "bundled"
	}
}
```

`source` is `daemon` (our record), `instance-lock` (record lost but the lock is
live), or `serve-registry` (a foreground `serve` or an OS-supervised backend).
For a stopped backend, `running` is `false`; `stale: true` means a dead pid's
records are still on disk and `stop` will remove them. `port` is the web port.

`autostart.installed`, `autostart.enabled` and `autostart.active` come from the
OS (`systemctl --user show` / `Get-ScheduledTask`), never from `daemon.json` or
`serve.json`: our pid file cannot know that the user disabled the timer or
ended the task. `setting` is the global `backend.autostart` value, and
`installForm` is `bundled` or `npm`.

## Autostart

Autostart is a real per-user OS component, installed only by the bundled app.
The npm/source form (a script or `node_modules` shim, i.e. `PI_COMPILED` is not
`true`) is refused: `install-autostart` writes **no** unit, task, registry
entry, or setting, and exits non-zero with a message naming the bundled app as
the only supported form. `detectInstallForm()` in
`packages/coding-agent/src/autostart/install-form.ts` is the single decision;
`daemon status`, the refusal and the docs all use it.

### The setting

`backend.autostart` (default `false`) is the decision “start the backend with
the system”. It lives in the **global user config only**
(`~/.zeta/agent/config.yml`); a project `.zeta/config.yml` or a `--config`
overlay is deliberately ignored, so checking out a repository cannot make the
machine start a service. `backend.enabled` must also be true: autostart is
inert while backend mode is off. It is also the checkbox **Start Backend at Login**
in the desktop app's settings surface (`PUT /api/settings` with path
`backend.autostart`), which writes the same file — there is no GUI-only state.

The setting alone installs nothing. `install-autostart` is the explicit
command; it writes the component and sets the setting to `true`.
`uninstall-autostart` disables/removes the component and sets it to `false`.
The installed component consults the setting at start-up:

- Linux: `ExecCondition=… daemon autostart-enabled` (exit 0 only when both
  global values are true).
- Windows: the task runs `serve --autostart`, which exits quietly when either
  global value is false.

So editing the config to `false` disables the OS-triggered start without
removing the component. Pointing the setting at `true` does not resurrect a
component the OS has disabled: `daemon start` never calls `enable`, `schtasks
/Change`, or any installer, and the units/task are created with
`Restart=no` / no restart-on-failure, so nothing respawns itself.

### Linux: systemd user service + timer

`install-autostart` writes two files under
`$XDG_CONFIG_HOME/systemd/user` (default `~/.config/systemd/user`):

- `zetacode-daemon.service` — `Type=exec`, runs `zetacode serve --no-browser …`
  in the foreground, `Restart=no`, `KillMode=control-group`;
- `zetacode-daemon.timer` — `OnBootSec=3min` **and** `OnStartupSec=3min`, so
  the backend starts three minutes after boot or login.

Both names are visible in `systemctl --user list-timers` /
`systemctl --user status zetacode-daemon.service`. Installation runs
`systemctl --user daemon-reload` and
`systemctl --user enable --now zetacode-daemon.timer`.

**Lingering:** a user manager normally exists only while the user is logged in.
Starting the backend at boot, before login, additionally needs
`loginctl enable-linger $USER` (a privileged, one-time change). Without it the
timer fires three minutes after login.

Disable or force-stop from the OS (this also wins over the config; `daemon
start` will not re-enable it):

```sh
systemctl --user disable --now zetacode-daemon.timer
systemctl --user stop zetacode-daemon.service   # force-stop the running backend
systemctl --user status zetacode-daemon.service
```

`uninstall-autostart` runs `disable --now`, stops the service, deletes both
files, and reloads systemd.

### Windows: Task Scheduler

`install-autostart` writes a task definition to
`%LOCALAPPDATA%\Zeta\autostart\zetacode-backend.xml` and registers it through
the Task Scheduler API (`Register-ScheduledTask -Xml … -Force`), which creates
a task that runs as the current user without elevation. `schtasks /Create
/SC ONLOGON` is deliberately not used: that form demands an elevated shell.
The task:

- is registered for the current user (`InteractiveToken`,
  `RunLevel=LeastPrivilege`) with **no elevation requirement** and no stored
  password;
- has a logon trigger with `<Delay>PT3M</Delay>` — three minutes after sign-in;
- appears in Task Scheduler as **Zeta Backend Autostart** and is controllable
  there (Run, End, Disable, Delete).

Force-stop / disable from the OS:

```bat
schtasks /End /TN "Zeta Backend Autostart"
schtasks /Change /TN "Zeta Backend Autostart" /DISABLE
schtasks /Delete /TN "Zeta Backend Autostart" /F
```

`uninstall-autostart` deletes the task and removes the XML. Task Scheduler
owns the `serve` process, so ending the task releases the ports; the normal
`serve` shutdown path (SIGTERM/SIGINT, and `daemon stop`) also reaps the
Web UI child and every gateway PTY before exiting.

### macOS

Reported as unsupported. Run `zetacode daemon start` at login or add a launchd
agent yourself.

## The desktop app

`zetawork` (the egui desktop shell) owns the backend instead of hoping one is
running, but it honors the same product switch as the CLI. On launch it asks
this command surface, on a worker thread:

1. `zetacode backend status --json` — when `backend.enabled` is false the shell
   starts nothing and every `zetacode` tab is local;
2. when enabled and a backend is live (whatever its `source`), it connects to
   it as-is; nothing is started beside it;
3. when enabled with no live backend, `zetacode backend on` starts the daemon
   in `backend.workspace` (or the stable default workspace), and the shell
   waits for the record (up to 20 s).

The shell always says which of its two modes it is in:

- **独立进程模式** — `backend.enabled` is false: no daemon is
  started, no banner is drawn, every terminal tab is an independent local
  process (its status line reads 本地进程), and 设置 → 常规 → 后台服务 reads
  独立进程模式（后端未启用） with one 启用后端 button. Enabling the backend is
  a single explicit toggle; the default is on.
- **后端模式** — the default, or after 启用后端:
  a banner across the top says *starting* / *stopping* / *stopped* / *not
  ready* (with 重试 on a failure), and the settings row names the mode plus the
  running pid and `webUrl` when ready, with 重启 and 停止 beside it.

Those tab rules belong to the retired zetawork shell, not the current product.
A current `zetacode` TUI ensures/reuses the Host on launch in backend mode, and
the same switch governs its runtime settings, the fallback pages and print/protocol
access.

A probe that cannot run at all — no `zetacode` beside the shell, or one too old
to have the `backend` subcommand — is not a backend failure: the shell stays in
独立进程模式 and names the CLI (独立进程模式 · zetacode 不可用：…), so a
default-mode window never claims a backend broke. The health check and every
daemon command run off the UI thread; a slow or missing `zetacode` never blocks
a frame.

A `zetacode` tab is a **client** of the backend, not a second agent: when the
backend is reachable the gateway hosts the PTY for the workspace and runs the
shipped CLI there, which attaches to that workspace's newest backend session
(the attach client described in
[Backend attach](./cli-reference.md#backend-attach)). If the attach cannot be
made, the tab reports the failure instead of starting a second local session;
attach is a contract, not a best-effort redirect.

Restarting or stopping from that settings row reconnects every attached
terminal and tab to the address the restarted daemon publishes; the
conversation list keeps its last snapshot while the backend is away, and a
backend that disappears after it was ready surfaces as a banner instead of a
frozen pane.

### Quitting

`backend.keep_on_quit` (设置 → 常规 → 退出后保留后台服务, default `false`)
decides what quitting does:

| Setting | Backend this window started | Backend already live when the window opened |
| --- | --- | --- |
| `false` (default) | `zetacode backend off` (drain, detached) | left alone |
| `true` | left running | left alone |

The stop is spawned detached, so closing the app never waits for the daemon to
exit.
