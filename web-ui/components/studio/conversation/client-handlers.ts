"use client";

/**
 * Studio operation names → Zeta gateway calls.
 *
 * The shell registers these with `StudioClientImpl.registerQueries` /
 * `registerCommands`. Only operations with a real Zeta endpoint appear here; an
 * absent name throws `UnsupportedStudioOperationError`, which is the correct
 * outcome for a surface Zeta does not serve.
 *
 * Reads go to `/api/sessions/:id/context` (the session file's active branch) and
 * `/api/sessions/:id`. Writes go to `POST /api/agent/:id` with Zeta's own
 * `AgentCommand` payloads — Studio's `core.prompt` becomes `{type:"prompt"}`,
 * never the other way round.
 */

import type {
  CommandInput,
  CommandName,
  QueryInput,
  QueryName,
  ConversationItem,
  ConversationTranscriptPage,
  ConversationTranscriptReadPage,
  OpaqueCursor,
} from "@/lib/studio-protocol/contract";
import type { CommandHandler, QueryHandler } from "@/lib/studio-client";
import type { AgentMessage, SessionContext, SessionTreeNode } from "@/lib/types";
import { projectEntry } from "@/lib/studio-client/events";

/** The slice of `StudioClientImpl` the handlers use. */
export interface HandlerClient {
  readonly get: <T>(path: string, query?: Record<string, string | number | boolean | null | undefined>) => Promise<T>;
  readonly requestJson: <T>(method: string, path: string, body?: unknown) => Promise<T>;
  readonly sessionId: string | null;
}

/** `GET /api/sessions/:id/context` body. */
interface SessionContextResponse {
  readonly messages?: readonly AgentMessage[];
  readonly entryIds?: readonly string[];
  readonly thinkingLevel?: string;
  readonly model?: { provider: string; modelId: string } | null;
  readonly tree?: readonly SessionTreeNode[];
  readonly leafId?: string | null;
}

/** `GET /api/sessions/:id` body (the session file header + stats). */
interface SessionDetailResponse {
  readonly id?: string;
  readonly cwd?: string;
  readonly modified?: string;
  readonly created?: string;
  readonly path?: string;
  readonly name?: string;
}

function requireSessionId(client: HandlerClient, explicit?: string | null): string {
  const sessionId = explicit ?? client.sessionId;
  if (sessionId === null || sessionId.length === 0) throw new Error("no session selected");
  return sessionId;
}

/** Active-branch entries, oldest first, from the persisted session tree. */
function branchEntries(tree: readonly SessionTreeNode[] | undefined, leafId: string | null | undefined): ConversationItem[] {
  if (tree === undefined || tree.length === 0 || leafId == null) return [];
  const byId = new Map<string, SessionTreeNode>();
  const walk = (nodes: readonly SessionTreeNode[]): void => {
    for (const node of nodes) {
      byId.set(node.entry.id, node);
      walk(node.children);
    }
  };
  walk(tree);
  const ordered: SessionTreeNode[] = [];
  const seen = new Set<string>();
  let cursor = byId.get(leafId);
  while (cursor !== undefined && !seen.has(cursor.entry.id)) {
    seen.add(cursor.entry.id);
    ordered.push(cursor);
    cursor = cursor.entry.parentId === null ? undefined : byId.get(cursor.entry.parentId);
  }
  ordered.reverse();
  const items: ConversationItem[] = [];
  for (const node of ordered) {
    const item = projectEntry(node.entry);
    if (item !== null) items.push(item);
  }
  return items;
}

/** Items from `messages`/`entryIds` when the gateway returned no tree (older sessions). */
function flatEntries(context: SessionContextResponse): ConversationItem[] {
  const items: ConversationItem[] = [];
  const messages = context.messages ?? [];
  messages.forEach((message, index) => {
    const itemId = context.entryIds?.[index] ?? `entry-${index}`;
    const previous = items.at(-1);
    const parentId = previous === undefined ? null : previous.itemId;
    const timestamp = typeof message.timestamp === "number" ? new Date(message.timestamp).toISOString() : new Date(0).toISOString();
    const item = projectEntry({ type: "message", id: itemId, parentId, timestamp, message });
    if (item !== null) items.push(item);
  });
  return items;
}

function headCursorOf(items: readonly ConversationItem[]): OpaqueCursor {
  const last = items.at(-1)?.itemId ?? "";
  return last as OpaqueCursor;
}

async function readTranscript(client: HandlerClient, sessionId: string): Promise<{ items: ConversationItem[]; leafId: string | null; context: SessionContextResponse }> {
  const context = await client.get<SessionContextResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/context`);
  const fromTree = branchEntries(context.tree, context.leafId);
  return {
    items: fromTree.length > 0 ? fromTree : flatEntries(context),
    leafId: context.leafId ?? null,
    context,
  };
}

/** Body for `POST /api/agent/:id`; `AgentCommand` subset this module issues. */
type AgentCommandBody = { readonly type: string; readonly [key: string]: unknown };

/** Studio prompt images (`{data, mimeType}`) → Zeta `ImageContent`. */
function zetaImages(images: CommandInput<"core.prompt">["images"]): unknown[] | undefined {
  if (images === undefined || images.length === 0) return undefined;
  return images.map((image) => ({
    type: "image",
    source: { type: "base64", media_type: image.mimeType, data: image.data },
  }));
}

/**
 * The registry dispatches by name, so each handler only ever sees its own
 * input. These two helpers state that contract once instead of at 15 call sites.
 */
function asQuery(handler: (input: never) => Promise<unknown>): QueryHandler {
  return handler as unknown as QueryHandler;
}
function asCommand(handler: (input: never) => Promise<unknown>): CommandHandler {
  return handler as unknown as CommandHandler;
}

export function createConversationHandlers(client: HandlerClient): {
  queries: Partial<Record<QueryName, QueryHandler>>;
  commands: Partial<Record<CommandName, CommandHandler>>;
} {
  const send = async (body: AgentCommandBody, sessionId?: string | null): Promise<{ requestId: string }> => {
    const id = requireSessionId(client, sessionId);
    const response = await client.requestJson<{ ok?: boolean; error?: string }>("POST", `/api/agent/${encodeURIComponent(id)}`, body);
    if (response.error !== undefined) throw new Error(response.error);
    return { requestId: `${body.type}:${Date.now().toString(36)}` };
  };

  const handle = (requestId: string, commandName: CommandName) => ({
    requestId: requestId as never,
    commandName,
    status: "local_pending" as const,
    idempotencyKey: requestId as never,
    issuedAt: new Date().toISOString(),
  });

  const queries: Partial<Record<QueryName, QueryHandler>> = {
    "conversation.open": asQuery(async (input: QueryInput<"conversation.open">) => {
      const target = input.target;
      const sessionId = target.kind === "session" ? String(target.sessionId) : String(target.parentSessionId);
      const { items, leafId } = await readTranscript(client, sessionId);
      const page: ConversationTranscriptPage = {
        runtimeEpoch: 1 as never,
        sessionId: sessionId as never,
        branchLeafId: leafId,
        items,
        headCursor: headCursorOf(items),
        hasMoreBefore: false,
      };
      return {
        target: { kind: "session", sessionId: sessionId as never, conversationSessionId: sessionId as never },
        page,
        // The gateway has no buffered replay: a client that wants live frames
        // subscribes to `/api/agent/:id/events` itself, so there is nothing to
        // replay here and `complete` with an empty event list is the truth.
        live: { status: "complete" as const, watermark: 0, events: [] },
      };
    }),

    "session.transcript.read": asQuery(async () => {
      const sessionId = requireSessionId(client);
      const { items, leafId } = await readTranscript(client, sessionId);
      return {
        runtimeEpoch: 1 as never,
        sessionId: sessionId as never,
        branchLeafId: leafId,
        items,
        headCursor: headCursorOf(items),
        hasMoreBefore: false,
      } satisfies ConversationTranscriptPage;
    }),

    "session.transcript.readPage": asQuery(async (input: QueryInput<"session.transcript.readPage">) => {
      const sessionId = requireSessionId(client, String(input.sessionId));
      const { items, leafId } = await readTranscript(client, sessionId);
      const detail = await client.get<SessionDetailResponse>(`/api/sessions/${encodeURIComponent(sessionId)}`).catch(() => ({}) as SessionDetailResponse);
      return {
        sessionId: sessionId as never,
        transcriptRevision: (detail.modified ?? detail.path ?? "") as never,
        branchLeafId: leafId,
        items,
        headCursor: headCursorOf(items),
        hasMoreBefore: false,
      } satisfies ConversationTranscriptReadPage;
    }),
  };

  const commands: Partial<Record<CommandName, CommandHandler>> = {
    // --- prompts ---------------------------------------------------------
    "core.prompt": asCommand(async (input: CommandInput<"core.prompt">) => {
      const images = zetaImages(input.images);
      const { requestId } = await send({ type: "prompt", message: input.text, ...(images === undefined ? {} : { images }) });
      return handle(requestId, "core.prompt");
    }),
    "core.steer": asCommand(async (input: CommandInput<"core.steer">) => {
      const images = zetaImages(input.images);
      const { requestId } = await send({ type: "steer", text: input.text, ...(images === undefined ? {} : { images }) });
      return handle(requestId, "core.steer");
    }),
    "core.followUp": asCommand(async (input: CommandInput<"core.followUp">) => {
      const images = zetaImages(input.images);
      const { requestId } = await send({ type: "follow_up", text: input.text, ...(images === undefined ? {} : { images }) });
      return handle(requestId, "core.followUp");
    }),
    "queue.enqueue": asCommand(async (input: CommandInput<"queue.enqueue">) => {
      const { requestId } = await send({ type: "follow_up", text: input.text });
      return handle(requestId, "queue.enqueue");
    }),
    "core.abort": asCommand(async () => {
      const { requestId } = await send({ type: "abort" });
      return handle(requestId, "core.abort");
    }),

    // --- session ---------------------------------------------------------
    "session.fork": asCommand(async () => {
      // Studio forks "the current leaf"; Zeta needs an explicit entry id, which
      // the branch picker supplies, so the bare command targets the tail.
      const sessionId = requireSessionId(client);
      const { items } = await readTranscript(client, sessionId);
      const entryId = items.at(-1)?.itemId ?? "";
      const { requestId } = await send({ type: "fork", entryId });
      return handle(requestId, "session.fork");
    }),
    "session.tree.navigate": asCommand(async (input: CommandInput<"session.tree.navigate">) => {
      const { requestId } = await send({ type: "navigate_tree", entryId: input.targetId });
      return handle(requestId, "session.tree.navigate");
    }),
    "session.model.set": asCommand(async (input: CommandInput<"session.model.set">) => {
      const selector = input.selector;
      const slash = selector.indexOf("/");
      if (slash <= 0) throw new Error(`model selector must be "provider/modelId": ${selector}`);
      const { requestId } = await send({ type: "set_model", provider: selector.slice(0, slash), modelId: selector.slice(slash + 1) });
      return handle(requestId, "session.model.set");
    }),
    "session.thinking.set": asCommand(async (input: CommandInput<"session.thinking.set">) => {
      const { requestId } = await send({ type: "set_thinking_level", level: String(input.level) });
      return handle(requestId, "session.thinking.set");
    }),

    // --- modes -----------------------------------------------------------
    "mode.plan.enter": asCommand(async (input: CommandInput<"mode.plan.enter">) => {
      const { requestId } = await send({ type: "enter_plan_mode", ...(input.initialPrompt ? { initialPrompt: input.initialPrompt } : {}) });
      return handle(requestId, "mode.plan.enter");
    }),
    "mode.plan.exit": asCommand(async () => {
      const { requestId } = await send({ type: "mode_exit", mode: "plan" });
      return handle(requestId, "mode.plan.exit");
    }),
    "mode.plan.review.respond": asCommand(async (input: CommandInput<"mode.plan.review.respond">) => {
      const mode = input.decision === "compact" ? "compact" : input.decision === "execute" || input.decision === "approve" ? "preserve" : "cancel";
      const sessionId = requireSessionId(client);
      // The gateway wants the plan file path; a session's plan lives at its
      // `plan` path, so ask for it rather than guessing a filename.
      const plan = await client.requestJson<{ planFilePath?: string }>("POST", `/api/agent/${encodeURIComponent(sessionId)}`, { type: "get_state" }).catch(() => ({}) as { planFilePath?: string });
      const planFilePath = plan.planFilePath ?? "";
      if (planFilePath.length === 0) throw new Error("session has no plan file to approve");
      const { requestId } = await send({ type: "plan_approve", planFilePath, mode });
      return handle(requestId, "mode.plan.review.respond");
    }),
  };

  return { queries, commands };
}

/** Model context of a session read; exposed for the transcript header. */
export function sessionContextOf(context: SessionContextResponse): SessionContext {
  return {
    messages: [...(context.messages ?? [])],
    entryIds: [...(context.entryIds ?? [])],
    thinkingLevel: context.thinkingLevel ?? "off",
    model: context.model ?? null,
  };
}
