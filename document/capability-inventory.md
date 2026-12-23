# Capability inventory

Stable IDs for user-visible capabilities. A new feature or a layout change must
update its row in the same change; removing a capability requires an ADR
(ADR-0133). `coverage` says whether the mode has a contract test, not whether a
specific screen has a golden frame: `full` = the named guards exercise the
capability in that mode; `partial` = one path is covered but the other is not;
`missing` = known gap; `n/a` = mode does not own the capability.

`bun scripts/check-capability-inventory.ts` validates this table. Release review
runs it with `--release`, which rejects `partial` and `missing` on the listed
rows unless the row explicitly carries `deferred=<ADR>`.

| ID | Surface | Standalone | Backend-attached | TUI parity | Guard tests | Notes |
|---|---|---|---|---|---|---|
| C01 | Backend own / handoff / restart / daemon | n/a | full | partial | packages/coding-agent/test/backend-own.test.ts<br>packages/coding-agent/test/backend-handoff.test.ts<br>packages/coding-agent/test/commands/daemon-supervisor.test.ts | Backend lifecycle is host-side; TUI status/restart surfaces still need paired frames. |
| C02 | Resume, session delete, attach | full | full | partial | packages/coding-agent/test/backend-client-delete.test.ts<br>packages/coding-agent/test/modes/controllers/resume-preflight.test.ts<br>packages/coding-agent/test/modes/components/session-selector-running.test.ts<br>packages/coding-agent/test/main-resume-lease.test.ts | Delete is covered in both stores; picker frames are not yet paired. Resume liveness dots, cross-host live roster, multi-client stop confirmation, and startup foreign-lease refusal are covered. |
| C03 | TODO HUD, owner scope, completed-plan archival | full | full | full | packages/coding-agent/test/interactive-mode-todo-clear.test.ts<br>packages/coding-agent/test/session-focus-controller.test.ts | Canonical TODO stays on the main session. |
| C04 | Shell routing, client terminal, hidden console | full | full | partial | packages/coding-agent/test/bash-client-terminal.test.ts<br>packages/coding-agent/test/bash-acp-terminal.test.ts | Windows ACP path is still platform-dependent. |
| C05 | TSP transport, hello, surfaces | full | full | partial | packages/tui/test/driver-io/terminal-input.test.ts<br>terminal/frontend/app/view/term/tsp/host.test.ts | App is metadata; valid hello is the gate. |
| C06 | ACP server and host client | full | full | n/a | packages/coding-agent/test/acp-agent.test.ts | ACP is a host client, not a second loop. |
| C07 | Stats ports and process reclaim | n/a | full | partial | packages/stats/test/server-port-conflict.test.ts | Dashboard frames are outside the agent TUI. |
| C08 | Snapcompact frame archive | n/a | full | n/a | packages/snapcompact/test/snapcompact.test.ts<br>packages/snapcompact/test/archive-in-shape.test.ts | 5% fallback budget and preserved source. |
| C09 | Secrets, auto-repair, commit privacy | full | full | n/a | packages/coding-agent/test/sdk-session-isolation.test.ts<br>packages/coding-agent/test/edit-auto-repair-concurrent-save.test.ts<br>packages/coding-agent/test/role-thinking-helper-propagation.test.ts | Commit diffs must not enter model_usage. |
| C10 | Update, bundle staging, sidecars | n/a | full | n/a | packages/coding-agent/test/dist-bundle-promotion.test.ts<br>packages/coding-agent/test/update-cli.test.ts | Loaded processes keep their files; npm real-world update still a release check. |
| C11 | Model catalog rows, pricing, metrics | n/a | full | partial | packages/catalog/test/gpt-6.3-astra.test.ts<br>packages/catalog/test/multimodal-input.test.ts<br>packages/ai/test/multimodal-input.test.ts<br>packages/coding-agent/test/tools/read-audio.test.ts | GPT-6.3 uses client-executed `video_read` (server only for pre-uploaded tool-free requests); StepFun and Gemini chat rows advertise native video; Moonshot K3 stays video. Vision-only `read` audio/video uses local spectrogram fallback. |
| C12 | TUI connected vs standalone parity | partial | partial | missing | packages/coding-agent/test/backend-attach-state.test.ts<br>packages/coding-agent/test/web-gateway-agent-queue-state.test.ts<br>packages/coding-agent/test/backend-subagent-mirror.test.ts<br>packages/coding-agent/test/active-team-hub.test.ts<br>packages/coding-agent/test/modes/controllers/resume-preflight.test.ts | deferred=ADR-0133; state hydration, queue/liveSteered, resync, idle/parked agents, Team observe, resume rename and backend settings are covered; paired semantic frames for startup, animation, attachments and auth still open. |
