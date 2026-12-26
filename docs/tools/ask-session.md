# ask_session

> Asks another Zeta session — including a closed or past one — through `zetacode serve` and returns its final answer.

## Source

- Entry: `packages/coding-agent/src/tools/ask-session.ts`
- Model-facing prompt: `packages/coding-agent/src/prompts/tools/ask-session.md`
- Serve route: `packages/coding-agent/src/server/web-gateway/session-ask.ts`
- Serve discovery/client: `packages/coding-agent/src/server/web-gateway/session-ask-client.ts`
- Key collaborators:
  - `packages/coding-agent/src/server/web-gateway/agents.ts` — `startRpcSession` activation and `started` ownership
  - `packages/coding-agent/src/server/web-gateway/sessions.ts` — `listAllSessionsWeb`, `resolveGatewaySessionTarget`
  - `packages/coding-agent/src/server/serve-registry.ts` — `serve.json` + per-pid records and the identity probe
  - `packages/coding-agent/src/tools/approval-cache.ts` — remembered "Always allow" grants

## Inputs

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `string` | Yes | The question; copied verbatim into the target transcript under a provenance envelope. |
| `sessionId` | `string` | No | Exact canonical session id or historical segment alias. Cannot be combined with `cwd`. |
| `cwd` | `string` | No | Repository/workspace to select from; relative paths resolve against the caller's cwd. Defaults to the caller's cwd when `sessionId` is absent. |
| `index` | `number` | No | `0`/omitted = latest session in `cwd`; `1` = the one before it; and so on. The caller's own session is never a candidate. |
| `timeoutMs` | `number` | No | Maximum wait for the target turn, clamped to 1 s–10 min; default 120 s. |

## Outputs

- `content[0].text`: `Asked <title|id> (<id>) in <cwd>; <lifecycle>.\n\nAnswer:\n<text>`.
  - `lifecycle` is `activated temporarily for this ask and shut down afterwards` or `already live and left running`.
- `details`: `AskSessionToolDetails` — `{ op: "ask", sessionId, cwd, title?, activated, answer, requester: { sessionId?, cwd, agentId? } }`.
- Failures throw `ToolError` with the route's message: `no-serve`, `serve-unreachable`, `session-not-found`, `session-busy`, `session-owned-elsewhere`, `ask-timeout`, `ask-no-answer`, or `ask-failed`.

## Permission

The tool's own approval declaration is `allow` at the `exec` tier so a permissive `tools.approvalMode` cannot silently forward messages. Before any request, `execute` asks the local user:

- **Allow once** — send this message only.
- **Always allow** — record an `exec` grant in `approval-cache.db` keyed by the target repository (`cwd`) or exact session id; later asks from any session skip the prompt.
- **Deny** — send nothing.

The prompt shows the origin (agent/session/workspace), the destination, and the shared text (previewed at 4,000 characters when long; the full message is what gets sent). A session with no interactive UI is refused with no message sent. In a serve host with no attached client the prompt cannot be answered; the call times out as a denial rather than waiting forever. `tools.restrictedFolders` still forces its own approval before this gate; a user `tools.approval.ask_session: deny` also remains authoritative.

## Flow

1. Validate the selector and refuse a self-ask.
2. Resolve the remembered grant; without one, prompt for the explicit decision.
3. Discover the serve:
   - the process's own serve when `registerServeInstanceUrls` has published a URL (direct in-process call);
   - otherwise `listServeRegistrations` → probe `/api/server/identity` on loopback URLs, preferring this pid, then a registration whose workspace contains (or sits under) `cwd`.
4. `POST /api/sessions/ask` with the selector, message, requester provenance, and timeout.
5. The serve resolves the target from the shared session store, reuses a live wrapper or activates the transcript, refuses a busy/foreign-owned target, sends the provenance prompt, waits for the turn, verifies a new assistant message, and returns its text.
6. A wrapper this request started is aborted (on timeout) and destroyed; an already-live wrapper is left alone.

## Side Effects

- Appends one user message (with provenance) and the assistant answer to the target transcript. This is a real turn, not a read-only inspection.
- Appends the returned answer to the caller's tool result; both transcripts keep their own copy.
- A temporary activation claims/releases the target's file lease through the existing `startRpcSession` path and writes no lifecycle breadcrumbs (`suppressBreadcrumb`).
- Never queues an offline message. Without a serve the call fails with `no-serve` and the text "No message was sent."

## Limits

- A live session owned by another serve is asked through that serve; a live session owned by a standalone process is refused (`session-owned-elsewhere`) — use `agent://<pid>/<root-id>` for that live peer.
- Activating a past session runs it with its own repository's tool policy and approval mode; the ask permission only authorizes contact, never capability.
- The ask mutates the target conversation; there is no fork/read-only variant in this slice.
