# ACP external agents: inventory and open gaps

Status: internal record, 2026-12-24. Ships nothing; the pending row lives in
[`pending-investigations.md`](./pending-investigations.md) and the user-facing
summary in [`docs/acp.md`](../docs/acp.md#external-acp-agents).

Scope: what Zeta already does on both sides of ACP, which commands a non-Zeta
client cannot drive, which third-party agent packages exist, and the gaps plus
the handshake blocker and security boundary that any fix must respect.
[ADR-0126](./adr/0126-acp-is-a-host-client.md) settles the architecture (ACP is
a host client, not a second agent loop); this page does not reopen it.

## 1. Zeta as ACP server

`zetacode acp` is the stdio entry point; the implementation is
`packages/coding-agent/src/modes/acp/` with shared types in
`packages/utils/src/acp/`, and the runtime doc is [`docs/acp.md`](../docs/acp.md).

The server advertises, in `initialize` (`packages/coding-agent/src/modes/acp/acp-agent.ts:1085-1100`):

- `agentCapabilities.loadSession: true`, `promptCapabilities { embeddedContext, image }`,
  `mcpCapabilities { http, sse }`;
- `sessionCapabilities { list, fork, resume, close }`.

`session/resume` is a real handler (`acp-agent.ts:1191`), not an advertisement:
in host mode it reconnects the adapter to the existing host session through
`#host.resumeSession`, in local mode it reopens the managed session.

Slash commands are advertised with the standard `available_commands_update`
notification (`acp-agent.ts:2941-2942` → `toAcpAvailableCommands(await buildAvailableSlashCommands(session))`).

Known defect on `main`: host-mode `session/load` read `GET /api/sessions/:id`
and discarded `context.messages`, so a loaded Zeta session opened empty.
Fixed on `fix/acp-load-replay` (shared `#replayMessages`, `toReplayableMessages`,
2000-message cap with an explicit omission chunk); not merged at the time of
writing. Anything below that assumes "external client resumes a Zeta session"
should land after that fix.

## 2. Zeta Terminal as ACP client

`terminal/pkg/acp/` is the protocol client, `terminal/pkg/service/agentservice/`
the session/panel owner, `terminal/frontend/app/aipanel/` the UI.

**One hardcoded agent.** `resolveAgentCommand` (`terminal/pkg/blockcontroller/agentcontroller.go:722-752`)
tries `ZETACODE_PATH` → `acp.BundledZetcode()`
(`terminal/pkg/acp/bundled.go:18`; resources dir, then next to the executable)
→ `zetacode`/`zetacode.exe` on `PATH`, and always appends `acp`
(`agentcontroller.go:730`, `:733`). npm launchers are unwrapped to a native
runtime rather than run through a shell (`terminal/pkg/acp/command.go:20-52`).
There is no branch that names any other agent.

**One process-wide panel.** `var agentPanel = &panelSession{}`
(`terminal/pkg/service/agentservice/panel.go:74`); every panel RPC
(`PanelStart`, `PanelPrompt`, `PanelLoadSession`, …) goes through that singleton,
so two blocks cannot host two different agents today.

**Client → agent** (`terminal/pkg/acp/types.go:38-50`, implemented in
`terminal/pkg/acp/client.go:217-366`): `initialize`, `authenticate`,
`session/new`, `session/load`, `session/list`, `session/close` (on shutdown,
`client.go:519-525`), `session/prompt`, `session/cancel`, `session/set_mode`,
`session/set_config_option`.

**Agent → client**: exactly two inbound requests are understood —
`session/request_permission` and `$/cancel_request` (`client.go:452-461`).
Everything else returns JSON-RPC `-32601` (`client.go:460`, code defined at
`types.go:55`).

**Capabilities declared**: `clientCapabilities` is an empty map
(`client.go:220`). That single line is why a standards-abiding agent offers no
`fs/*`, no terminal, and only non-interactive auth methods; the server-side gate
that would consume those capabilities exists but stays off
(`packages/coding-agent/src/modes/acp/acp-client-bridge.ts:32-36`).

**Replay**: `session/load` (and the panel's `PanelLoadSession`) buffers the
agent's replayed `session/update` notifications so the UI never races the live
event stream (`terminal/pkg/service/agentservice/panel.go:596-600`). When a load
fails, the TSP controller appends an `agent_reset` marker before falling back to
`session/new`, so a half-applied replay cannot leak into the new session
(`terminal/pkg/blockcontroller/agentcontroller.go:250-259`,
`terminal/pkg/acp/stream.go:101-106`).

## 3. The command gap

An ACP client can only drive a builtin slash command that declares a text-mode
`handle`; `handleTui` is invisible to it.

- Advertisement filters on `command.handle !== undefined`
  (`packages/coding-agent/src/slash-commands/acp-builtins.ts:43-44`) and
  `buildAvailableSlashCommands` skips `!command.handle`
  (`packages/coding-agent/src/slash-commands/available-commands.ts:52`).
- Dispatch returns `false` for a command without `handle`
  (`acp-builtins.ts:65-76`), and the caller then sends the text to the model as
  a prompt (`packages/coding-agent/src/modes/acp/acp-agent.ts:1505`).

Eleven builtins that a TUI user takes for granted are therefore TUI-only, and
typing them in an ACP client sends literal prompt text (paths under
`packages/coding-agent/src/slash-commands/`):

| Command | File | Why it cannot run |
|---|---|---|
| `/resume` | `builtin-lifecycle.ts:448` | `handleTui` opens the session selector |
| `/new` | `builtin-lifecycle.ts:307` | `handleTui` calls the TUI new-session flow |
| `/clear` | `builtin-lifecycle.ts:336` | `handleTui` resets the TUI transcript |
| `/fork` | `builtin-session.ts:715` | `handleTui` calls the TUI fork/multiplexer flow |
| `/tree` | `builtin-session.ts:755` | `handleTui` opens the tree selector |
| `/plan` | `builtin-modes.ts:356` | `handleTui` calls the TUI plan-mode command |
| `/goal` | `builtin-modes.ts:406` | `handleTui` calls the TUI goal-mode command |
| `/vibe` | `builtin-modes.ts:388` | `handleTui` calls the TUI vibe-mode command |
| `/agents` | `builtin-session.ts:663` | `handleTui` opens the agents dashboard |
| `/hub` | `builtin-session.ts:694` | `handleTui` opens the Agent Hub |
| `/queue` | `builtin-modes.ts:473` | `handleTui` queues into the TUI input |

The list is illustrative, not exhaustive: the rule covers every builtin without
a text-mode handler, and the same is true of e.g. `/skills`
(`builtin-skills.ts:120`), `/extensions` (`builtin-session.ts:653`), `/git`
(`builtin-session.ts:672`) and `/login` (`builtin-session.ts:764`).

Two of the eleven have an obvious protocol answer that already exists and is
simply not wired to the command: `session/list` + `session/load` (for
`/resume`) and `session/fork` (advertised, `acp-agent.ts:1095-1100`, for
`/fork`).

## 4. Third-party agent packages

Verified against the npm registry on 2026-12-24. Versions are what the registry
served that day; they are not pinned by anything in this repo.

| package | version | bin | requires |
|---|---|---|---|
| `@agentclientprotocol/claude-agent-acp` | 0.119.2 | `claude-agent-acp` | `@anthropic-ai/claude-agent-sdk` (win32-x64 optional dep is ~328 MB unpacked) |
| `@agentclientprotocol/codex-acp` | 2.18.0 | `codex-acp` | `@openai/codex ^0.180` (native binaries as per-platform optional deps) |
| `@zed-industries/claude-code-acp` / `@zed-industries/codex-acp` | 0.16.x | same names | older naming, still published |
| `pi-acp` | 0.0.36 | — | Pi agent |
| `@google/gemini-cli` | 0.74.1 | `gemini` | `--experimental-acp` flag, not a separate package |

What `claude-agent-acp` expects from a client, and why the empty
`clientCapabilities` matters:

- it advertises `protocolVersion: 1`, `promptCapabilities { image, embeddedContext }`,
  `loadSession: true`, and `sessionCapabilities { additionalDirectories, close,
  delete, fork, list, options, resume, status, systemPrompt, title }`
  (`dist/v1/acp-agent.js:550-600`);
- it calls `fs/read_text_file` and `fs/write_text_file` (`dist/v1/acp-agent.js:7038-7044`)
  — both currently answered `-32601` by Zeta Terminal;
- it only offers terminal auth methods when the client declares `auth.terminal`
  or `_meta["terminal-auth"]` (`dist/auth-methods.js:20-60`).

## 5. The gaps

1. **No agent catalog.** The panel resolves one command chain and caches one
   singleton session; there is no list of agents to pick from and no per-agent
   state. Adding one is a UI + service change, not a protocol change.
2. **`availableCommands` is carried but never rendered.** Two client paths
   receive `available_commands_update` and store it: the panel
   (`terminal/pkg/service/agentservice/panel.go:759-761`, exposed as
   `AvailableCommands` at `panel.go:150`) and the per-block TSP controller
   (`terminal/pkg/blockcontroller/agentcontroller.go:332-336`, republished at
   `agentcontroller.go:439`). Neither is consumed by the UI: the only frontend
   references are the generated type
   (`terminal/frontend/types/gotypes.d.ts:754`) and a replay test that asserts
   `available_commands_update` contributes no messages
   (`terminal/frontend/app/aipanel/acp-panel-replay.test.ts:99-108`). So a host
   that advertises dozens of text-mode builtins shows the user nothing.
3. **Empty `clientCapabilities` plus `-32601` for `fs/*`.** Because
   `client.go:220` declares nothing, a conforming external agent will not ask
   for file access, terminal access, or terminal auth; if it asks anyway the
   answer is a protocol error rather than a decision. This is the deliberate
   consequence recorded in ADR-0126 ("Terminal's ACP client declares empty
   `clientCapabilities` today"), so changing it is an owner decision, not a bug
   fix.

A fourth, smaller one sits in the handshake and would bite before any of the
above: both client entry points call `client.Authenticate(ctx, "agent")`
unconditionally (`terminal/pkg/service/agentservice/panel.go:378`,
`terminal/pkg/blockcontroller/agentcontroller.go:220`). `"agent"` is Zeta's own
auth method id (`acp-agent.ts:1061-1066`, enforced at `acp-agent.ts:1113-1119`)
and means "use the credentials already under `~/.zeta`". A third-party agent
advertises its own methods, and `claude-agent-acp` advertises none at all
against this client: it offers terminal auth only when the client declares
`auth.terminal` or `_meta["terminal-auth"]`
(`dist/auth-methods.js:20-60`). So the first `initialize` would be followed by
`authenticate("agent")` and an error. Hosting an external agent therefore
requires picking a method from `initRes.AuthMethods` (or skipping `authenticate`
when the list is empty), not a constant.

## 6. Owner decision: no vendoring

无法打包，检测到用户机器上已有 Codex/Antigravity/Pi 就驱动它，不 vendoring。

In English, and as the binding part of this record:

- **No vendoring, no bundled third-party agent.** Zeta Terminal ships no copy of
  `claude-agent-acp`, `codex-acp`, `pi-acp`, or the CLIs behind them. The
  `zetacode` CLI bundled with Terminal (`bundled.go:13-19`) stays the only agent
  shipped inside that product.
- **External agents install themselves on the user's machine.** Zeta's job is to
  *detect* that Codex / Antigravity / Pi is already installed and running, then
  *drive* that agent over ACP.
- **Consent is explicit and per-agent.** Detection may populate a catalog; it
  must never spawn an agent the user did not approve. Installing one is a user
  action (`npm i -g …`, a vendor installer), never an implicit side effect,
  because `npx`/`npm i` executes downloaded code with the user's privileges.

### The vendored zetaide precedent, and why it does not transfer

The `termide/` snapshot vendored as `zetaide` already has the catalog this
record is about — and it does the thing the owner ruled out. It classifies an
agent from the command line it was given (`AcpFlavor::detect`,
`termide/crates/agent-core/src/acp.rs:99`) and, for its
`claude_code` / `codex` / `gemini_cli` providers, spawns
`npx -y --prefer-offline <package>@latest` (`termide/crates/app/src/app/agent_panel.rs:3973-4010`).
That is an automatic download-and-execute on first panel open, plus a background
version check per process.

It is a working design and proves the protocol side costs nothing — but it is
exactly the behaviour the consent rule above forbids, so it must not be copied
into Terminal. What *is* worth reusing is the classification idea (name the
adapter from the command line) and the per-provider config shape; what is not is
the implicit `npx`.

## 7. Security boundary for any fix

These are constraints on the implementation, not preferences.

- **`fs/read_text_file` may be declared only as read-only and path-confined.**
  Every path must resolve inside the ACP session's `cwd` after symlink
  resolution; anything outside it — including `..` escapes, absolute paths, and
  links that leave the tree — is refused, not clamped.
- **`fs/write_text_file` returns a structured refusal** (a JSON-RPC error, not
  an empty success) until an owner decision says otherwise. A silent no-op
  write is worse than a refusal: the agent believes the edit landed.
- **Declaring a capability is not a grant.** `fs.readTextFile` /
  `writeTextFile` must still flow through the normal approval path
  (`session/request_permission`) per call; capability advertising is not
  blanket consent.
- **Third-party agent install is an explicit consent step**, with the package
  name and version shown, and must never be triggered by opening a panel,
  detecting a binary, or loading a session.
- **Terminal auth** (advertising `auth.terminal` or `_meta["terminal-auth"]`)
  stays off until someone owns the pass-through: it hands a foreign agent a
  shell inside Zeta's process tree.

## 8. What closes the ledger row

A single owner decision covering (a) a per-panel agent catalog fed by detection
and never by vendoring, (b) whether the client declares read-only `fs` with the
confinement above, and (c) whether any of the eleven TUI-only builtins gains an
ACP handler. One thing is cheaper than all three and needs no decision at all:
the command list already reaches both client paths and is only missing a render,
so the panel can show it as soon as someone writes that view.
