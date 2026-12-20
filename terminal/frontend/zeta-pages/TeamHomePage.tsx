/**
 * Team Home: the HTML chat-app face of the active Team.
 *
 * Target design (recorded for the later blueprint view): a clean white/gray
 * honeycomb canvas with a hexagon blueprint grid, an infinite draggable
 * canvas of blueprint/honeycomb nodes, and curved message-flow connectors with
 * subtle blue particle animation, managing multiple sessions/groups beyond
 * one repository Team. This first slice ships the functional chat layout:
 *
 *   left   contacts/groups — Team rooms, mains and direct first-level workers
 *   center selected conversation + composer (room events or agent transcript)
 *   right  live status — running workers plus the selected contact's facts
 *
 * The active Team graph is the only roster source. It is deliberately
 * distinct from the TUI Team Hub: the browser page can be opened remotely from
 * `zetacode serve` while the TUI remains the terminal operator workspace.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { SessionId, TeamAgentNode, TeamGraphReadModel, TeamRoomNode } from "@linxiraos/pages-contract";
import type { PagesWebClient } from "./client";
import { hostErrorMessage, waitReceipt } from "./hostError";
import { Icon } from "./icons";
import { useI18n } from "./i18n";
import { teamAgentColorToken, teamAgentColorVariables, type TeamAgentColorToken } from "./teamColors";
import {
  buildTeamHomeRoster,
  teamHomeContactKey,
  teamHomeOwnerId,
  teamHomeParentSessionId,
  teamHomeRoomMembers,
  teamHomeRunningAgents,
  teamHomeTeamRoom,
  type TeamHomeRoster,
} from "./teamHome";
import { isAgentNode } from "./teamGraph";
import { teamRoomMentionMembers, teamRoomPostInput } from "./teamMentions";
import { loadImChatTranscript, loadSubagentChatTranscript, type ImChatBubble } from "./teamImChatGateway";
import { TeamRoomComposer } from "./TeamPage";
import "./styles/teamHome.css";

type Phase = "loading" | "ready" | "error";

const EMPTY_ROSTER: TeamHomeRoster = { rooms: [], mains: [], directWorkers: [], nestedAgents: [] };

function colorStyle(token: TeamAgentColorToken): CSSProperties {
  return teamAgentColorVariables(token) as CSSProperties;
}

function formatTime(value: string | undefined, locale: string): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale);
}

function StatusDot({ token, status }: { token: TeamAgentColorToken; status: TeamAgentNode["status"] }) {
  return (
    <span
      className={`team-home-agent-scope team-home-dot status-${status}`}
      style={colorStyle(token)}
      aria-hidden="true"
    />
  );
}

export function TeamHomePage({ client }: { client: PagesWebClient }) {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<Phase>("loading");
  const [graph, setGraph] = useState<TeamGraphReadModel | undefined>(undefined);
  const [error, setError] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  const [bubbles, setBubbles] = useState<readonly ImChatBubble[]>([]);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [transcriptError, setTranscriptError] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState("");
  const [nonce, setNonce] = useState(0);
  const versionRef = useRef<string | undefined>(undefined);
  const messagesRef = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(() => {
    versionRef.current = undefined;
    setNonce(value => value + 1);
  }, []);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    const load = async (showLoading: boolean) => {
      if (inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      if (showLoading) setPhase("loading");
      try {
        const sinceVersion = versionRef.current;
        const result = await client.query(
          "team.graph.get",
          sinceVersion === undefined ? {} : { sinceVersion },
        );
        if (!active) return;
        versionRef.current = result.version;
        if (result.unchanged === true) {
          setPhase("ready");
          return;
        }
        setGraph(result);
        setError("");
        setPhase("ready");
      } catch (cause) {
        if (!active) return;
        setError(hostErrorMessage(cause, t("teamHome.error")));
        setPhase("error");
      } finally {
        inFlight = false;
      }
    };
    void load(true);
    const timer = setInterval(() => void load(false), 2000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void load(false);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [client, nonce, t]);

  const roster = useMemo(() => (graph ? buildTeamHomeRoster(graph) : EMPTY_ROSTER), [graph]);
  const ownerByCluster = useMemo(() => {
    const owners = new Map<string, string | undefined>();
    if (!graph) return owners;
    for (const cluster of graph.clusters) owners.set(cluster.clusterId, teamHomeOwnerId(graph, cluster.clusterId));
    return owners;
  }, [graph]);
  const runningAgents = useMemo(() => (graph ? teamHomeRunningAgents(graph) : []), [graph]);
  const allAgents = useMemo(
    () =>
      graph
        ? graph.nodes
            .filter(isAgentNode)
            .sort(
              (a, b) =>
                Number(b.status === "running") - Number(a.status === "running") ||
                b.lastActivityAt.localeCompare(a.lastActivityAt) ||
                a.displayName.localeCompare(b.displayName),
            )
        : [],
    [graph],
  );

  useEffect(() => {
    if (!graph) return;
    if (selectedKey !== undefined && graph.nodes.some(node => teamHomeContactKey(node) === selectedKey)) return;
    const teamRoom = roster.rooms.find(room => room.roomKind === "team") ?? roster.rooms[0];
    const main = roster.mains.find(agent => agent.role === "owner") ?? roster.mains[0];
    const first = teamRoom ?? main ?? roster.directWorkers[0];
    setSelectedKey(first === undefined ? undefined : teamHomeContactKey(first));
  }, [graph, roster, selectedKey]);

  const selected = useMemo(() => {
    if (!graph || selectedKey === undefined) return undefined;
    return graph.nodes.find(node => teamHomeContactKey(node) === selectedKey);
  }, [graph, selectedKey]);
  const selectedRoom = selected?.kind === "db-room" ? selected : undefined;
  const selectedAgent = selected && isAgentNode(selected) ? selected : undefined;
  const selectedAgentNodeId = selectedAgent?.nodeId;
  const selectedAgentId = selectedAgent?.agentId;
  const selectedAgentIsMain = selectedAgent?.kind === "agent";
  const selectedAgentSessionId = selectedAgent?.sessionId;
  const selectedAgentParentSessionId =
    graph && selectedAgent && !selectedAgentIsMain ? teamHomeParentSessionId(graph, selectedAgent) : selectedAgentSessionId;
  const selectedIsDirectWorker =
    selectedAgent?.kind === "subagent" &&
    roster.directWorkers.some(worker => worker.nodeId === selectedAgent.nodeId);
  const teamRoom = useMemo(() => (graph ? teamHomeTeamRoom(graph) : undefined), [graph]);
  const teamRoomOwnerSessionId = useMemo(() => {
    if (!graph || !teamRoom) return undefined;
    const owner = graph.nodes.find(
      node => node.kind === "agent" && node.role === "owner" && node.clusterId === teamRoom.clusterId,
    );
    return owner && isAgentNode(owner) ? owner.sessionId : undefined;
  }, [graph, teamRoom]);
  const canPostToWorker = selectedAgent?.kind === "subagent" && selectedIsDirectWorker && teamRoom !== undefined;
  const canPromptAgent = selectedAgent?.kind === "agent" && selectedAgent.sessionId !== undefined;
  const roomEvents = selectedRoom?.events ?? [];
  const roomMembers = useMemo(
    () => (graph && selectedRoom ? teamHomeRoomMembers(graph, selectedRoom) : []),
    [graph, selectedRoom],
  );
  const roomMentionMembers = useMemo(
    () => (graph && selectedRoom ? teamRoomMentionMembers(graph, selectedRoom) : []),
    [graph, selectedRoom],
  );

  useEffect(() => {
    setDraft("");
    setSendError("");
  }, [selectedKey]);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    if (!selectedAgent || !graph) {
      setBubbles([]);
      setTranscriptError("");
      setTranscriptLoading(false);
      return;
    }
    const hasSource = selectedAgentIsMain
      ? selectedAgentSessionId !== undefined
      : selectedAgentParentSessionId !== undefined;
    const load = async (showLoading: boolean) => {
      if (showLoading) setTranscriptLoading(true);
      try {
        let next: { readonly bubbles: readonly ImChatBubble[] } | undefined;
        if (selectedAgentIsMain) {
          if (selectedAgentSessionId) next = await loadImChatTranscript(selectedAgentSessionId);
        } else if (selectedAgentParentSessionId) {
          next = await loadSubagentChatTranscript(
            selectedAgentParentSessionId as SessionId,
            selectedAgentId ?? "",
          );
        }
        if (!live) return;
        setBubbles(next?.bubbles ?? []);
        setTranscriptError(next ? "" : t("teamHome.noTranscript"));
      } catch (cause) {
        if (!live) return;
        setTranscriptError(hostErrorMessage(cause, t("teamHome.transcriptError")));
      } finally {
        if (live) setTranscriptLoading(false);
      }
    };
    void load(true);
    if (hasSource) timer = setInterval(() => void load(false), 3000);
    return () => {
      live = false;
      if (timer !== undefined) clearInterval(timer);
    };
  }, [
    graph,
    selectedAgentId,
    selectedAgentIsMain,
    selectedAgentNodeId,
    selectedAgentParentSessionId,
    selectedAgentSessionId,
    t,
  ]);

  const messageCount = selectedRoom ? roomEvents.length : bubbles.length;
  useEffect(() => {
    const element = messagesRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [selectedKey, messageCount]);

  const sendAgent = async () => {
    const text = draft.trim();
    if (!text || !selectedAgent || busy) return;
    setBusy(true);
    setSendError("");
    try {
      if (canPromptAgent && selectedAgent.kind === "agent" && selectedAgent.sessionId) {
        const response = await fetch(`/api/agent/${encodeURIComponent(String(selectedAgent.sessionId))}`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ type: "prompt", message: text }),
        });
        if (!response.ok) throw new Error(`${t("teamHome.sendError")} (${response.status})`);
        setDraft("");
        const next = await loadImChatTranscript(selectedAgent.sessionId);
        setBubbles(next.bubbles);
        refresh();
        return;
      }
      if (canPostToWorker && selectedAgent.kind === "subagent" && teamRoom) {
        const handle = await client.command(
          "team.room.post",
          teamRoomPostInput(teamRoom, text, [selectedAgent.agentId], {
            ...(teamRoomOwnerSessionId !== undefined ? { sessionId: teamRoomOwnerSessionId } : {}),
          }),
        );
        await waitReceipt(client, handle.requestId);
        setDraft("");
        refresh();
        if (selectedAgentParentSessionId) {
          const next = await loadSubagentChatTranscript(selectedAgentParentSessionId as SessionId, selectedAgent.agentId);
          setBubbles(next.bubbles);
        }
        return;
      }
      throw new Error(t("teamHome.workerReadOnly"));
    } catch (cause) {
      setSendError(hostErrorMessage(cause, t("teamHome.sendError")));
    } finally {
      setBusy(false);
    }
  };

  const onAgentKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendAgent();
    }
  };

  const cluster = graph?.clusters[0];
  const activeAgentCount = roster.mains.length + roster.directWorkers.length + roster.nestedAgents.length;
  const selectedTitle =
    selectedRoom !== undefined
      ? selectedRoom.displayName
      : selectedAgent !== undefined
        ? selectedAgent.displayName
        : undefined;
  const selectedOwnerId = selected !== undefined ? ownerByCluster.get(selected.clusterId) : undefined;
  const selectedToken =
    selectedAgent !== undefined ? teamAgentColorToken(selectedAgent.agentId, selectedOwnerId) : "main";
  const canSendSelection = canPromptAgent || canPostToWorker;

  const roomComposer =
    graph && selectedRoom ? (
      <TeamRoomComposer
        client={client}
        room={selectedRoom}
        members={roomMentionMembers}
        onPosted={refresh}
      />
    ) : undefined;

  const agentComposer = selectedAgent ? (
    <section className="team-home-composer" aria-label={t("teamHome.composer")}>
      {canSendSelection ? (
        <>
          <textarea
            className="team-home-input"
            value={draft}
            rows={2}
            disabled={busy}
            placeholder={
              selectedAgent.kind === "subagent"
                ? t("teamHome.workerComposerHint")
                : t("teamHome.agentComposerHint")
            }
            onChange={event => setDraft(event.target.value)}
            onKeyDown={onAgentKeyDown}
          />
          <div className="team-home-composer-actions">
            <span className="team-home-composer-note">
              {selectedAgent.kind === "subagent" ? t("teamHome.workerDmNotice") : t("teamHome.agentDmNotice")}
            </span>
            <button
              type="button"
              className="btn small primary"
              disabled={busy || draft.trim() === ""}
              onClick={() => void sendAgent()}
            >
              {busy ? t("teamHome.sending") : t("teamHome.send")}
            </button>
          </div>
        </>
      ) : (
        <p className="team-home-empty-note">{t("teamHome.workerReadOnly")}</p>
      )}
      {sendError ? (
        <div className="team-home-error" role="alert">
          {sendError}
        </div>
      ) : null}
    </section>
  ) : undefined;

  return (
    <div className="team-home">
      <header className="team-home-head">
        <div>
          <h2 className="team-home-title">
            {t("teamHome.title")}
            {cluster?.label ? <span className="team-home-team-label"> · {cluster.label}</span> : null}
          </h2>
          <p className="team-home-subtitle">{t("teamHome.subtitle")}</p>
        </div>
        <div className="team-home-head-meta">
          {graph ? (
            <span className="team-home-summary muted small">
              {t("teamHome.summary", {
                rooms: roster.rooms.length,
                agents: activeAgentCount,
                running: runningAgents.length,
              })}
            </span>
          ) : null}
          <button type="button" className="icon-btn" onClick={refresh} aria-label={t("teamHome.refresh")} data-tip={t("teamHome.refresh")}>
            <Icon name="refresh" />
          </button>
        </div>
      </header>

      {phase === "error" ? (
        <div className="banner amber" role="alert">
          <Icon name="alert" />
          <span>
            <b>{t("teamHome.error")}</b> · <span className="banner-detail">{error}</span>
          </span>
          <button type="button" className="btn small outline" onClick={refresh}>
            {t("teamHome.retry")}
          </button>
        </div>
      ) : null}

      {phase === "loading" && graph === undefined ? (
        <p className="muted">{t("teamHome.loading")}</p>
      ) : null}

      {graph && graph.nodes.length === 0 && phase === "ready" ? (
        <div className="team-empty">
          <Icon name="network" />
          <h3>{t("team.empty.title")}</h3>
          <p>{t("team.empty.detail")}</p>
          <button type="button" className="btn small outline" onClick={refresh}>
            {t("teamHome.refresh")}
          </button>
        </div>
      ) : null}

      {graph && graph.nodes.length > 0 ? (
        <div className="team-home-columns">
          <aside className="team-home-panel" aria-label={t("teamHome.contacts")}>
            <header className="team-home-panel-head">
              <strong>{t("teamHome.contacts")}</strong>
              <span className="muted small">{t("teamHome.contactsHint")}</span>
            </header>
            <div className="team-home-scroll">
              <div className="team-home-group-title">{t("teamHome.groups")}</div>
              {roster.rooms.length === 0 ? (
                <p className="team-home-empty-note">{t("teamHome.noRooms")}</p>
              ) : (
                <ul className="team-home-list">
                  {roster.rooms.map(room => {
                    const key = teamHomeContactKey(room);
                    const active = key === selectedKey;
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          className={`team-home-contact${active ? " active" : ""}`}
                          aria-current={active ? "true" : undefined}
                          onClick={() => setSelectedKey(key)}
                        >
                          <span className="team-home-hash" aria-hidden="true">#</span>
                          <span className="team-home-contact-main">
                            <span className="team-home-contact-name">{room.displayName}</span>
                            <span className="team-home-contact-sub">
                              {t("teamHome.roomMeta", {
                                kind: t(`teamHome.roomKind.${room.roomKind ?? "team"}`),
                                members: room.memberCount ?? 0,
                              })}
                            </span>
                          </span>
                          <span className="team-home-contact-meta">{room.lastSeq ? `#${room.lastSeq}` : ""}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="team-home-group-title">{t("teamHome.directMessages")}</div>
              {roster.mains.length === 0 && roster.directWorkers.length === 0 ? (
                <p className="team-home-empty-note">{t("teamHome.noDirect")}</p>
              ) : (
                <ul className="team-home-list">
                  {roster.mains.map(agent => {
                    const key = teamHomeContactKey(agent);
                    const active = key === selectedKey;
                    const token = teamAgentColorToken(agent.agentId, ownerByCluster.get(agent.clusterId));
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          className={`team-home-contact${active ? " active" : ""}`}
                          aria-current={active ? "true" : undefined}
                          onClick={() => setSelectedKey(key)}
                        >
                          <StatusDot token={token} status={agent.status} />
                          <span className="team-home-contact-main">
                            <span className="team-home-contact-name">{agent.displayName}</span>
                            <span className="team-home-contact-sub">
                              {t("team.agentRole.owner")} · {t(`team.status.${agent.status}`)}
                            </span>
                          </span>
                          {agent.activity ? (
                            <span className="team-home-contact-meta team-home-ellipsis" title={agent.activity}>
                              {agent.activity}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                  {roster.directWorkers.map(agent => {
                    const key = teamHomeContactKey(agent);
                    const active = key === selectedKey;
                    const token = teamAgentColorToken(agent.agentId, ownerByCluster.get(agent.clusterId));
                    const detail = [
                      agent.worker?.role,
                      agent.status,
                      agent.worker?.model,
                    ].filter(Boolean).join(" · ");
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          className={`team-home-contact${active ? " active" : ""}`}
                          aria-current={active ? "true" : undefined}
                          onClick={() => setSelectedKey(key)}
                        >
                          <StatusDot token={token} status={agent.status} />
                          <span className="team-home-contact-main">
                            <span className="team-home-contact-name">{agent.displayName}</span>
                            <span className="team-home-contact-sub">
                              {agent.worker?.role ?? t("team.agentRole.worker")} · {t(`team.status.${agent.status}`)}
                              {agent.worker?.model ? ` · ${agent.worker.model}` : ""}
                            </span>
                          </span>
                          {agent.activity || agent.assignment ? (
                            <span
                              className="team-home-contact-meta team-home-ellipsis"
                              title={agent.activity ?? agent.assignment}
                            >
                              {agent.activity ?? agent.assignment}
                            </span>
                          ) : null}
                          <span className="sr-only">{detail}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {roster.nestedAgents.length > 0 ? (
                <>
                  <div className="team-home-group-title">{t("teamHome.nestedAgents")}</div>
                  <ul className="team-home-list">
                    {roster.nestedAgents.map(agent => {
                      const key = teamHomeContactKey(agent);
                      const active = key === selectedKey;
                      const token = teamAgentColorToken(agent.agentId, ownerByCluster.get(agent.clusterId));
                      return (
                        <li key={key}>
                          <button
                            type="button"
                            className={`team-home-contact${active ? " active" : ""}`}
                            aria-current={active ? "true" : undefined}
                            onClick={() => setSelectedKey(key)}
                          >
                            <StatusDot token={token} status={agent.status} />
                            <span className="team-home-contact-main">
                              <span className="team-home-contact-name">{agent.displayName}</span>
                              <span className="team-home-contact-sub">
                                {t("teamHome.nestedAgentMeta")} · {t(`team.status.${agent.status}`)}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : null}
            </div>
          </aside>

          <section className="team-home-panel team-home-conversation" aria-label={t("teamHome.conversation")}>
            <header className="team-home-chat-head">
              <div className="team-home-chat-title">
                <strong className="team-home-agent-scope" style={colorStyle(selectedToken)}>
                  {selectedTitle ?? t("teamHome.selectContact")}
                </strong>
                <span className="muted small">
                  {selectedRoom
                    ? t("teamHome.roomChatSubtitle", {
                        members: selectedRoom.memberCount ?? 0,
                        seq: selectedRoom.lastSeq ?? 0,
                      })
                    : selectedAgent
                      ? [
                          selectedAgent.kind === "agent" ? t("team.agentRole.owner") : selectedAgent.worker?.role ?? t("team.agentRole.worker"),
                          t(`team.status.${selectedAgent.status}`),
                          selectedAgent.worker?.model,
                        ].filter(Boolean).join(" · ")
                      : ""}
                </span>
              </div>
              <div className="team-home-view-count muted small">
                {selectedRoom ? t("teamHome.messageCount", { count: roomEvents.length }) : null}
              </div>
            </header>

            {error && phase === "ready" ? (
              <div className="team-home-error" role="alert">{error}</div>
            ) : null}

            <div className="team-home-messages" ref={messagesRef}>
              {selectedRoom ? (
                roomEvents.length === 0 ? (
                  <div className="team-home-empty-note">{t("teamHome.noMessages")}</div>
                ) : (
                  roomEvents.map(event => {
                    const token = teamAgentColorToken(event.senderId, selectedOwnerId);
                    return (
                      <article
                        key={event.seq}
                        className="team-home-agent-scope team-home-bubble"
                        style={colorStyle(token)}
                      >
                        <div className="team-home-bubble-meta">
                          <strong className="team-home-bubble-sender">{event.senderName}</strong>
                          <span className="muted small">#{event.seq}</span>
                          <time className="muted small">{formatTime(event.sentAt, locale)}</time>
                        </div>
                        <p>{event.body}</p>
                      </article>
                    );
                  })
                )
              ) : selectedAgent ? (
                <>
                  {transcriptLoading && bubbles.length === 0 ? (
                    <div className="team-home-empty-note">{t("teamHome.loadingTranscript")}</div>
                  ) : null}
                  {transcriptError ? (
                    <div className="team-home-error" role="alert">{transcriptError}</div>
                  ) : null}
                  {!transcriptLoading && bubbles.length === 0 && !transcriptError ? (
                    <div className="team-home-empty-note">{t("teamHome.noMessages")}</div>
                  ) : null}
                  {bubbles.map(bubble => {
                    const token = bubble.role === "user" ? "user" : selectedToken;
                    const tool = bubble.text === "" && bubble.toolName !== undefined;
                    return (
                      <article
                        key={bubble.itemId}
                        className={`team-home-agent-scope team-home-bubble role-${bubble.role}${tool ? " is-tool" : ""}`}
                        style={colorStyle(token)}
                      >
                        <div className="team-home-bubble-meta">
                          <strong className="team-home-bubble-sender">
                            {bubble.role === "user" ? t("teamHome.you") : selectedAgent.displayName}
                          </strong>
                          {bubble.toolName ? <span className="muted small">{bubble.toolName}</span> : null}
                          {bubble.createdAt ? (
                            <time className="muted small">{formatTime(bubble.createdAt, locale)}</time>
                          ) : null}
                        </div>
                        {tool ? (
                          <code className="team-home-tool">{bubble.toolName}</code>
                        ) : (
                          <p>{bubble.text}</p>
                        )}
                      </article>
                    );
                  })}
                </>
              ) : (
                <div className="team-home-empty-note">{t("teamHome.selectContact")}</div>
              )}
            </div>

            {roomComposer ?? agentComposer}
          </section>

          <aside className="team-home-panel team-home-status" aria-label={t("teamHome.status")}>
            <header className="team-home-panel-head">
              <strong>{t("teamHome.status")}</strong>
              {graph ? (
                <span className="muted small">
                  {t("teamHome.updated", { time: formatTime(graph.generatedAt, locale) })}
                </span>
              ) : null}
            </header>
            <div className="team-home-scroll">
              <section className="team-home-status-section">
                <h3 className="team-home-group-title">
                  {t("teamHome.liveAgents")} <span className="count">{allAgents.length}</span>
                  {runningAgents.length > 0 ? (
                    <span className="team-home-running-count">
                      {t("teamHome.runningCount", { count: runningAgents.length })}
                    </span>
                  ) : null}
                </h3>
                {allAgents.length === 0 ? (
                  <p className="team-home-empty-note">{t("teamHome.noAgents")}</p>
                ) : (
                  <ul className="team-home-status-list">
                    {allAgents.map(agent => {
                      const key = teamHomeContactKey(agent);
                      const token = teamAgentColorToken(agent.agentId, ownerByCluster.get(agent.clusterId));
                      return (
                        <li key={key}>
                          <button
                            type="button"
                            className={`team-home-status-row${key === selectedKey ? " active" : ""}`}
                            onClick={() => setSelectedKey(key)}
                          >
                            <StatusDot token={token} status={agent.status} />
                            <span className="team-home-contact-main">
                              <span className="team-home-contact-name">{agent.displayName}</span>
                              <span className="team-home-contact-sub team-home-ellipsis">
                                {t(`team.status.${agent.status}`)} ·{" "}
                                {agent.activity ?? agent.assignment ?? agent.worker?.role ?? agent.kind}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="team-home-status-section">
                <h3 className="team-home-group-title">{t("teamHome.selectedStatus")}</h3>
                {selectedRoom ? (
                  <dl className="team-home-facts">
                    <dt>{t("teamHome.fact.kind")}</dt>
                    <dd>{t(`teamHome.roomKind.${selectedRoom.roomKind ?? "team"}`)}</dd>
                    <dt>{t("teamHome.fact.members")}</dt>
                    <dd>{selectedRoom.memberCount ?? roomMembers.length}</dd>
                    <dt>{t("teamHome.fact.lastSeq")}</dt>
                    <dd>#{selectedRoom.lastSeq ?? 0}</dd>
                    <dt>{t("teamHome.fact.updated")}</dt>
                    <dd>{formatTime(selectedRoom.lastActivityAt, locale)}</dd>
                  </dl>
                ) : selectedAgent ? (
                  <dl className="team-home-facts">
                    <dt>{t("teamHome.fact.kind")}</dt>
                    <dd>
                      {selectedAgent.kind === "agent"
                        ? t("team.nodeKind.agent")
                        : selectedIsDirectWorker
                          ? t("team.nodeKind.subagent")
                          : t("teamHome.nestedAgents")}
                    </dd>
                    <dt>{t("teamHome.fact.role")}</dt>
                    <dd>
                      {selectedAgent.kind === "agent"
                        ? t("team.agentRole.owner")
                        : selectedAgent.worker?.role ?? t("team.agentRole.worker")}
                    </dd>
                    <dt>{t("teamHome.fact.status")}</dt>
                    <dd>{t(`team.status.${selectedAgent.status}`)}</dd>
                    <dt>{t("teamHome.fact.mode")}</dt>
                    <dd>{t(`team.mode.${selectedAgent.executionMode}`)}</dd>
                    <dt>{t("teamHome.fact.lifetime")}</dt>
                    <dd>{t(`team.lifetime.${selectedAgent.lifetime}`)}</dd>
                    {selectedAgent.worker?.generation !== undefined ? (
                      <>
                        <dt>{t("teamHome.fact.generation")}</dt>
                        <dd>{selectedAgent.worker.generation}</dd>
                      </>
                    ) : null}
                    {selectedAgent.worker?.lifecycle ? (
                      <>
                        <dt>{t("teamHome.fact.lifecycle")}</dt>
                        <dd>{t(`teamHome.workerLifecycle.${selectedAgent.worker.lifecycle}`)}</dd>
                      </>
                    ) : null}
                    {selectedAgent.worker?.cli ? (
                      <>
                        <dt>{t("teamHome.fact.cli")}</dt>
                        <dd>{selectedAgent.worker.cli}</dd>
                      </>
                    ) : null}
                    {selectedAgent.worker?.model ? (
                      <>
                        <dt>{t("teamHome.fact.model")}</dt>
                        <dd>{selectedAgent.worker.model}</dd>
                      </>
                    ) : null}
                    {selectedAgent.worker?.queued ? (
                      <>
                        <dt>{t("teamHome.fact.queued")}</dt>
                        <dd>{selectedAgent.worker.queued}</dd>
                      </>
                    ) : null}
                    {selectedAgent.parentNodeId ? (
                      <>
                        <dt>{t("teamHome.fact.parent")}</dt>
                        <dd>
                          {graph?.nodes.find(node => node.nodeId === selectedAgent.parentNodeId)?.displayName ?? "—"}
                        </dd>
                      </>
                    ) : null}
                    {selectedAgent.workspaceName ? (
                      <>
                        <dt>{t("teamHome.fact.workspace")}</dt>
                        <dd>{selectedAgent.workspaceName}</dd>
                      </>
                    ) : null}
                    {selectedAgent.assignment ? (
                      <>
                        <dt>{t("teamHome.fact.assignment")}</dt>
                        <dd>{selectedAgent.assignment}</dd>
                      </>
                    ) : null}
                    {selectedAgent.activity ? (
                      <>
                        <dt>{t("teamHome.fact.activity")}</dt>
                        <dd>{selectedAgent.activity}</dd>
                      </>
                    ) : null}
                    <dt>{t("teamHome.fact.updated")}</dt>
                    <dd>{formatTime(selectedAgent.lastActivityAt, locale)}</dd>
                  </dl>
                ) : (
                  <p className="team-home-empty-note">{t("teamHome.selectContact")}</p>
                )}
              </section>

              {selectedRoom && roomMembers.length > 0 ? (
                <section className="team-home-status-section">
                  <h3 className="team-home-group-title">{t("teamHome.roomMembers")}</h3>
                  <ul className="team-home-status-list">
                    {roomMembers.map(member => {
                      const token = teamAgentColorToken(member.agentId, selectedOwnerId);
                      return (
                        <li key={member.nodeId}>
                          <button
                            type="button"
                            className="team-home-status-row"
                            onClick={() => setSelectedKey(teamHomeContactKey(member))}
                          >
                            <StatusDot token={token} status={member.status} />
                            <span className="team-home-contact-main">
                              <span className="team-home-contact-name">{member.displayName}</span>
                              <span className="team-home-contact-sub">
                                {member.kind === "agent"
                                  ? t("team.agentRole.owner")
                                  : member.worker?.role ?? t("team.agentRole.worker")}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
