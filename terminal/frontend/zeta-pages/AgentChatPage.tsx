/**
 * Agent chat: rooms and agents on the left, the selected conversation on the
 * right. The graph is the only roster source; a room's ordered events and an
 * agent's canonical session transcript are the only message sources.
 *
 * Entering an agent keeps the chat surface open. It never navigates to the
 * coding page; that page remains the workbench, not a contact.
 */
import { useEffect, useMemo, useState } from "react";
import type { StudioWebClient } from "./client";
import type { SessionId, TeamAgentNode, TeamGraphReadModel, TeamRoomNode } from "./contract";
import { loadImChatTranscript, type ImChatBubble } from "./teamImChatGateway";
import { useI18n } from "./i18n";
import { Bubble } from "./TeamImChatPane";
import "./TeamImChatPane.css";

type Selection =
  | { readonly kind: "room"; readonly node: TeamRoomNode }
  | { readonly kind: "agent"; readonly node: TeamAgentNode };

function roomId(node: TeamRoomNode): string | undefined {
  return node.objectId;
}

function agentSessionId(node: TeamAgentNode): SessionId | undefined {
  return node.sessionId;
}

function statusClass(status: string | undefined): string {
  return status === undefined ? "" : `tic-status status-${status}`;
}

export function AgentChatPage({ client }: { client: StudioWebClient }) {
  const { locale } = useI18n();
  const [graph, setGraph] = useState<TeamGraphReadModel | undefined>(undefined);
  const [selected, setSelected] = useState<Selection | undefined>(undefined);
  const [bubbles, setBubbles] = useState<ReadonlyArray<ImChatBubble>>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const next = await client.query("team.graph.get", {});
        if (live) setGraph(next);
      } catch (cause) {
        if (live) setError(cause instanceof Error ? cause.message : String(cause));
      }
    };
    void load();
    const timer = setInterval(() => void load(), 5_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [client]);

  const rooms = useMemo(
    () => (graph?.nodes ?? []).filter((node): node is TeamRoomNode => node.kind === "db-room"),
    [graph],
  );
  const agents = useMemo(
    () =>
      (graph?.nodes ?? []).filter(
        (node): node is TeamAgentNode => node.kind === "agent" || node.kind === "subagent",
      ),
    [graph],
  );

  useEffect(() => {
    if (selected === undefined) {
      const firstRoom = rooms[0];
      if (firstRoom) setSelected({ kind: "room", node: firstRoom });
      else if (agents[0]) setSelected({ kind: "agent", node: agents[0] });
    }
  }, [agents, rooms, selected]);

  const selectedAgent = selected?.kind === "agent" ? selected.node : undefined;
  const sessionId = selectedAgent ? agentSessionId(selectedAgent) : undefined;
  useEffect(() => {
    if (!sessionId) {
      setBubbles([]);
      return;
    }
    let live = true;
    void loadImChatTranscript(sessionId)
      .then(next => {
        if (live) setBubbles(next.bubbles);
      })
      .catch(cause => {
        if (live) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      live = false;
    };
  }, [sessionId]);

  const send = async () => {
    const text = draft.trim();
    if (!text || selected === undefined || busy) return;
    setBusy(true);
    setError("");
    try {
      if (selected.kind === "room") {
        const id = roomId(selected.node);
        if (!id) throw new Error("This room has no addressable id");
        await client.command("team.room.post", { roomId: id, body: text });
      } else {
        const id = agentSessionId(selected.node);
        if (!id) throw new Error("This agent has no session to message");
        const response = await fetch(`/api/agent/${encodeURIComponent(String(id))}`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ type: "prompt", message: text }),
        });
        if (!response.ok) throw new Error(`Send failed (${response.status})`);
        setBubbles(await loadImChatTranscript(id).then(next => next.bubbles));
      }
      setDraft("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const title = selected?.kind === "room" ? `#${selected.node.displayName}` : selected?.node.displayName;

  return (
    <div className="tic-root">
      <section className="tic-list">
        <header>
          <strong>{locale === "zh-CN" ? "联系人" : "Contacts"}</strong>
        </header>
        <ul>
          <li className="tic-group">{locale === "zh-CN" ? "群聊" : "Rooms"}</li>
          {rooms.map(node => (
            <li key={node.nodeId}>
              <button
                type="button"
                className={`tic-row ${selected?.kind === "room" && selected.node.nodeId === node.nodeId ? "active" : ""}`}
                onClick={() => setSelected({ kind: "room", node })}
              >
                <span className="tic-number">#</span>
                <span className="tic-main">
                  <span className="tic-name">{node.displayName}</span>
                  <span className="tic-summary">{node.lastSeq ? `${node.lastSeq} messages` : ""}</span>
                </span>
              </button>
            </li>
          ))}
          <li className="tic-group">{locale === "zh-CN" ? "代理" : "Agents"}</li>
          {agents.map(node => (
            <li key={node.nodeId}>
              <button
                type="button"
                className={`tic-row ${selected?.kind === "agent" && selected.node.nodeId === node.nodeId ? "active" : ""}`}
                onClick={() => setSelected({ kind: "agent", node })}
              >
                <span className={`tic-number ${statusClass(node.status)}`}>●</span>
                <span className="tic-main">
                  <span className="tic-name">{node.displayName}</span>
                  <span className="tic-summary">{node.role ?? node.kind}</span>
                </span>
                <span className="tic-channel">{node.status}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="tic-chat">
        <header className="tic-chat-head">
          <strong>{title ?? (locale === "zh-CN" ? "选择一个联系人" : "Select a contact")}</strong>
        </header>
        {error ? <div className="tic-error">{error}</div> : null}
        <div className="tic-messages">
          {selected?.kind === "room"
            ? (selected.node.events ?? []).map(event => (
                <div key={event.seq} className="tic-bubble role-assistant">
                  <div className="tic-meta">
                    <span>{event.senderName}</span>
                    <time>{event.sentAt}</time>
                  </div>
                  <p>{event.body}</p>
                </div>
              ))
            : bubbles.map((bubble, index) => <Bubble key={`${bubble.role}-${index}`} bubble={bubble} />)}
        </div>
        <div className="tic-composer">
          <textarea
            value={draft}
            onChange={event => setDraft(event.target.value)}
            placeholder={locale === "zh-CN" ? "输入消息…" : "Message…"}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <button type="button" className="btn primary" disabled={busy || draft.trim() === ""} onClick={() => void send()}>
            {locale === "zh-CN" ? "发送" : "Send"}
          </button>
        </div>
      </section>
    </div>
  );
}
