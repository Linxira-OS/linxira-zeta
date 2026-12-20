# 0114. Persona and conversation memory scopes for IM agents

- **Status:** Accepted
- **Date:** 2026-12-05
- **Deciders:** Zeta owner (scope accepted 2026-12-19 in [ADR-0169](0169-1-5-mainline-adr-queue.md))
- **Links:** [Memory](../../docs/memory.md), [scope resolver](../../packages/coding-agent/src/agent-profile/scopes.ts), [profile resolver](../../packages/coding-agent/src/agent-profile/resolve.ts), [IM transcript metadata](../../packages/coding-agent/src/session/session-im.ts), [ADR-0113](0113-im-instance-agent-entrance.md), [ADR-0061](0061-explicit-shared-im-conversation.md), [ADR-0007](0007-agent-profile-runtime.md)

## Context

Claims in this record carry an evidence label so a reader never has to guess
whether a sentence describes code, intent, or an unverified assumption:

- **Current (verified):** this tree does it today.
- **Implemented (this lane):** pure code and metadata added with this ADR;
  no runtime behavior consumes it yet.
- **Proposed:** not implemented. Requires an owner decision and the backend
  gate described below.
- **Unverified:** not established by reading this tree; confirm before relying
  on it.

### The conversation transcript is not the memory store

**Current (verified).** A conversation is a `SessionManager`-owned JSONL
transcript. Its header records session identity; its entries record user and
assistant messages. IM provenance (platform, instance, chat, thread, sender,
message id, route snapshot) is durable entry metadata owned by
`session-im.ts`, not a memory row. Memory is an optional, separate backend
selected by `memory.backend` (`off`, `local`, `hindsight`, `mnemopi`,
`sharpshooter`). Local memory consolidates past sessions into `MEMORY.md`,
`memory_summary.md`, and skills under an agent memory root; Mnemopi uses a
SQLite store; Hindsight uses a remote bank; Sharpshooter keeps project decision
files; the taste layer keeps preference stores. None of these stores is the
conversation of record, and deleting a memory does not delete the transcript.

**Current (verified).** Memory is injected as heuristic context (system-prompt
guidance and recall results). The docs already require current repository state
and direct user instruction to win over memory. A persona fact stored in a
memory backend therefore cannot grant permissions, change routing, or become
transcript history.

### One memory namespace per runtime today

**Current (verified).** `SessionHeader.memoryNamespace` is one optional string.
`SessionManager.getMemoryNamespace()` / `setMemoryNamespace()` expose that one
value. Every backend consumes at most one namespace:

- local: `getMemoryRoot(agentDir, cwd, namespace)` maps it to one agent root;
- Hindsight: `computeBankScope(config, directory, namespace)` returns one bank;
- Mnemopi: `computeMnemopiBankScope(..., namespace)` returns one bank family;
- taste and window learning: one namespace each, with the window journal under
  `<agentDir>/memories/window-learning/<namespace>/<session>.json`.

`MemoryBackend` start, clear, enqueue, status, search, save, and window-learning
methods receive `agentDir`, `cwd`, and the session; none accepts a read set or a
write target. There is no multi-scope read API to call.

**Implemented (this lane).** `resolveImAgentProfileRuntime` computes one
`memoryNamespace` exactly as before and additionally populates an advisory
`memoryScopes` object on `AgentProfileOptions`. `memoryScopes` does not replace,
alter, or feed `memoryNamespace`, and no backend reads it.

**Current (verified).** `AgentProfileOptions.memoryNamespace` is passed by
`startRpcSession` and the router's raw bot-session start path into
`createAgentSession`. `createAgentSession` pins it with
`SessionManager.setMemoryNamespace`, so the started session's
`SessionHeader.memoryNamespace` and `SessionManager.getMemoryNamespace()`
carry the computed profile value before memory backends resolve scope.
`SessionManager.newSession` carries that namespace into a new session, and the
local root, Mnemopi banks, Hindsight banks, taste scopes, and window-learning
journal read it from the session manager. This is still one effective
namespace per runtime; the backend contract remains single-scope.

### IM identity is richer than the profile runtime sees

**Current (verified).** ADR-0113 makes one channel instance one bot credential
and one agent profile; chats are entrances. Inbound transcript entries carry
`chatId`, `threadId`, `senderId`, and instance. The profile resolution context
(`ImAgentProfileRuntimeContext`) carries only `instanceId`, `profileId`,
`bindingId`, `agentDir`, `cwd`, and persona text. `bindingId` is the stable
per-conversation key; two entrances that explicitly share a conversation pass
the same key (ADR-0061).

**Current (verified).** Therefore the current profile call site can derive a
persona scope and a conversation scope, but it cannot distinguish a group from
a direct message or a thread without additional router context. The resolver's
default is deliberately non-private (`conversation`), never a guessed DM.

### Team tracking and rooms are not persona memory

**Current (verified).** Project tracking documents live under
`<project>/.zeta/tracking/` plus a global index; Team rooms are stored in
`rooms.db` with members, events, and delivery state. Both are operational
project/team state. They are shared process state, not a per-person or
per-conversation relationship store, and they have no persona read/write
policy. They must not be repurposed as a dream journal or persona database.

### No dreaming module exists

**Current (verified, absence).** A case-insensitive search of the tree finds no
`dreaming` module, setting, scheduler, or prompt. Dreaming below is therefore a
proposal, not a description of shipped behavior.

## Decision

**Accepted (2026-12-19, [ADR-0169](0169-1-5-mainline-adr-queue.md)).** The owner accepted the following scope model for the next 1.5 mainline under the review/retention gates below; it is no longer Proposed. The pure resolver and metadata are implemented, and the backend/runtime wiring lands with this accepted contract.

1. **Three scope kinds.** Every IM runtime resolves:
   - a **persona/relationship** scope shared by all conversations of one
     instance and profile, keyed `im-persona:<instance>:<profile>`;
   - a **conversation** scope for the current group, DM, or thread, keyed
     `im-conversation:<instance>:<profile>:<conversation>[:thread:<thread>]`;
   - a **private DM** scope for a direct message, keyed
     `im-dm:<instance>:<profile>:<conversation>`.
   Keys are identifiers, not storage paths and not `memoryNamespace` values.
   Every component is injectively sanitized, so two distinct
   instance/profile/conversation/thread tuples never share a key. A thread is a
   qualifier on its conversation, not a third read scope.
2. **Read set.** A turn reads exactly the persona scope and the current
   conversation scope, in that order. It never reads another conversation's
   scope and never reads Team tracking or `rooms.db`. A group turn never reads a
   private DM scope.
3. **Write target.** An ordinary turn writes the current conversation scope.
   Only an explicitly promoted fact may write the persona scope. Promotion must
   be an explicit, reviewable operation; no extraction pass may promote on its
   own. A promoted fact must not carry conversation-only details (raw messages,
   attachments, secrets, or third-party data) into the shared scope.
4. **Privacy.** A DM conversation uses the private-DM scope and is never read
   from a group or another person's DM. An unclassified entrance resolves as a
   non-private conversation; the runtime must not guess that it is a DM.
5. **Dreaming is persona-mode only and off by default.** Proposed dreaming may
   read the persona scope and propose persona candidates for review. It must not
   write conversation scopes, must not send channel output, must not run while
   `memory.backend` is `off`, and must stay default-off until the owner accepts
   a review surface and retention policy. There is no dreaming module today.
6. **Backend gate.** Do not wire multi-scope reads until a backend can consume a
   two-scope read set and a distinct write target. The current blocker is
   concrete: `MemoryBackend` and its implementations resolve one namespace (or
   cwd) per session, and the local root, Mnemopi bank, Hindsight bank, taste
   store, and window-learning journal each key off that single value. Until the
   interface and every backend accept the scope contract, `memoryScopes` stays
   advisory metadata and `memoryNamespace` remains the only effective scope.

## Implementation status (2026-12-19)

- `memory-backend/scopes.ts` carries the dual-scope read set, explicit write
  target, privacy checks, storage-key mapping, and single-namespace legacy
  compatibility; `memory-backend/promotion.ts` implements explicit reviewed
  persona promotion with an audit journal; `memory-backend/dreaming.ts` is
  default-off and enforces the backend-off, persona-only, review-surface and
  retention-policy gates.
- `MemoryBackend` context/start options and the local, Mnemopi, Hindsight,
  taste, and window-learning paths accept the scope binding; session headers
  persist `memoryScopes` and inherit them across `newSession`.
- The channel router persists group/DM/thread context into the profile runtime;
  unclassified entrances remain non-private conversations. New tests cover
  binding/privacy, promotion review/secret rejection, dreaming gates, and
  router scope resolution (`memory-scopes-binding`, `memory-promotion`,
  `memory-dreaming`, `memory-scope-routing`).

## Consequences

**Easier.** The contract can be reviewed and tested before a storage migration.
A future backend has stable keys and an explicit privacy rule. Persona and
conversation data stop being conflated with Team operations, and the single
namespace remains backward compatible.

**Harder.** A real implementation needs router context at session start (to
distinguish group, DM, and thread), a promotion/review surface, a backend API
that can read two scopes and choose a write target, and a migration decision for
existing single-namespace data. The existing profile namespace now reaches the
session header and the single-scope backends, but the multi-scope read set and
write target still have no backend contract. The absence of a dreaming module
means that part cannot ship without new code, prompts, scheduling, and output
suppression.

**Cost of doing nothing.** Memory remains one scope per runtime. A companion bot
can still keep a per-binding namespace, but it cannot read a durable persona
scope alongside the current chat, and a group member's DM facts cannot be
isolated by construction.

## Alternatives

- **Keep one namespace per conversation.** Rejected as the full model: a bot
  that joins many groups would restart its relationship from zero in each one.
  It remains the only implemented behavior today.
- **One machine-global persona store.** Rejected: one bot credential may serve
  unrelated groups and users, and two agents on one machine must not share a
  personality or private facts.
- **Store persona facts in Team tracking or `rooms.db`.** Rejected: wrong
  ownership, shared visibility, and no per-conversation privacy boundary.
- **Auto-promote every extracted fact.** Rejected: one group message or a
  prompt-injection attempt could become a durable persona claim. Promotion must
  be explicit and reviewable.
- **Ship dreaming now.** Rejected: no module exists, and an unreviewed
  background writer that can reach a channel is an unacceptable default.

## Links

- [Memory documentation](../../docs/memory.md)
- [Scope resolver](../../packages/coding-agent/src/agent-profile/scopes.ts)
- [Profile resolver](../../packages/coding-agent/src/agent-profile/resolve.ts)
- [IM transcript metadata](../../packages/coding-agent/src/session/session-im.ts)
- [ADR-0113](0113-im-instance-agent-entrance.md)
- [ADR-0061](0061-explicit-shared-im-conversation.md)
- [ADR-0007](0007-agent-profile-runtime.md)
