/**
 * Active Team topology, projected by the Host from source-scoped rooms and Vibe workers.
 *
 * The graph cluster id is derived from the live source scope, not from the
 * Team DB slug, so the page deliberately takes no Team id filter.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type {
  PagesClient,
  TeamEdgeKind,
  TeamGraphGap,
  TeamExecutionMode,
  TeamGraphNode,
  TeamGraphReadModel,
  TeamNodeKind,
  TeamNodeLifetime,
  TeamRoomNode,
  SessionId,
  WorkspaceId,
} from "@linxiraos/pages-contract";
import { hostErrorMessage, waitReceipt } from "./hostError";
import { useHostInvalidation } from "./hostEvents";
import { isRecord } from "./typeGuards";
import { Icon } from "./icons";
import { useI18n } from "./i18n";
import "./styles/team.css";
import {
  applyTeamMention,
  filterTeamMentionMembers,
  teamMentionTrigger,
  teamRoomMentionMembers,
  teamRoomPostInput,
  type TeamMentionMember,
  type TeamMentionTrigger,
} from "./teamMentions";
import {
  TEAM_HEX_CELL_SIZE,
  TEAM_HEX_MAX_EDGES,
  buildTeamHexLayout,
  deriveTeamMessageArcs,
  teamHexArcPath,
  type TeamHexLayout,
  type TeamHexMessageArc,
  type TeamHexNodeLayout,
} from "./teamHex";
import {
  buildTeamLanes,
  filterTeamGraph,
  isAgentNode,
  nodeLifecycle,
  nodeRole,
  teamEdgeCounts,
  teamFilterOptions,
  teamKindCounts,
  teamLifetimeCounts,
  teamProjectOptions,
  teamWorkerIsTeacher,
} from "./teamGraph";
import {
  buildTeamDemoGraph,
  simulateDemoControl,
  teamDemoRequested,
  type TeamDemoAction,
} from "./teamDemo";

type Phase = "loading" | "ready" | "error";
type LifetimeFilter = "all" | TeamNodeLifetime;

function readTeamDemoLocation(): boolean {
  return typeof window !== "undefined" && teamDemoRequested(window.location.search);
}

function updateTeamDemoLocation(enabled: boolean): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (enabled) url.searchParams.set("demo", "1");
  else url.searchParams.delete("demo");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

const LIFETIME_FILTERS: ReadonlyArray<{ id: LifetimeFilter; key: string }> = [
  { id: "all", key: "team.filters.allLifetimes" },
  { id: "persistent", key: "team.lifetime.persistent" },
  { id: "ephemeral", key: "team.lifetime.ephemeral" },
];

const EDGE_KINDS: ReadonlyArray<TeamEdgeKind> = [
  "spawn",
  "room",
];

/** Ownership objects, in the order the model note lists them. */
const NODE_KINDS: ReadonlyArray<TeamNodeKind> = [
  "db-room",
  "agent",
  "subagent",
];

const MODE_KEY: Record<TeamExecutionMode, string> = {
  team: "team.mode.team",
  vibe: "team.mode.vibe",
  normal: "team.mode.normal",
  unknown: "team.mode.unknown",
};

const STATUS_KEY: Record<"running" | "idle" | "parked" | "aborted" | "offline", string> = {
  running: "team.status.running",
  idle: "team.status.idle",
  parked: "team.status.parked",
  aborted: "team.status.aborted",
  offline: "team.status.offline",
};

const GAP_KEY: Record<TeamGraphGap["id"], string> = {
  "team-root": "teamRoot",
  "db-rooms": "dbRooms",
  roles: "roles",
};

function formatTime(value: string, locale: string): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale);
}

function nodeKindLabel(t: (key: string) => string, kind: TeamNodeKind): string {
  return t(`team.nodeKind.${kind}`);
}

function NodeCard({
  node,
  edgeKind,
  parentLabel,
  selected,
  onSelect,
}: {
  node: TeamGraphNode;
  edgeKind?: TeamEdgeKind;
  parentLabel?: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  const agent = isAgentNode(node);
  const lifecycle = nodeLifecycle(node);
  const role = nodeRole(node);
  return (
    <button
      type="button"
      className={`team-node${selected ? " is-selected" : ""}`}
      data-kind={node.kind}
      data-mode={lifecycle?.executionMode}
      data-lifetime={lifecycle?.lifetime}
      data-status={lifecycle?.status}
      onClick={onSelect}
    >
      {lifecycle ? <span className={`team-status-dot status-${lifecycle.status}`} aria-hidden="true" /> : <span className="team-object-glyph" aria-hidden="true" />}
      <span className="team-node-main">
        <span className="team-node-name">{node.displayName}</span>
        <span className="team-node-chips">
          <span className={`team-chip kind-${node.kind}`}>{nodeKindLabel(t, node.kind)}</span>
          {role ? <span className={`team-chip role-${role}`}>{t(`team.agentRole.${role}`)}</span> : null}
          {lifecycle ? (
            <>
              <span className={`team-chip mode-${lifecycle.executionMode}`}>{t(MODE_KEY[lifecycle.executionMode])}</span>
              <span className={`team-chip lifetime-${lifecycle.lifetime}`}>{t(`team.lifetime.${lifecycle.lifetime}`)}</span>
              <span className={`team-chip status-${lifecycle.status}`}>{t(STATUS_KEY[lifecycle.status])}</span>
            </>
          ) : null}
          {agent && node.worker && teamWorkerIsTeacher(node) ? (
            <span className="team-chip teacher">{t("teamHome.badge.teacher")}</span>
          ) : null}
        </span>
        {agent && node.worker ? (
          <span className="team-node-activity">
            {[
              node.worker.role,
              node.worker.personaId
                ? t("teamHome.badge.persona", { persona: node.worker.personaId })
                : undefined,
              node.worker.generation === undefined ? undefined : `g${node.worker.generation}`,
              node.worker.lifecycle,
              node.worker.cli,
              node.worker.model,
              node.worker.thinking
                ? t("teamHome.badge.thinking", { thinking: node.worker.thinking })
                : undefined,
            ].filter(Boolean).join(" · ")}
          </span>
        ) : null}
        {!agent && node.kind === "db-room" ? <span className="team-node-activity">{node.memberCount ?? 0} members · #{node.lastSeq ?? 0}</span> : null}
        {agent && node.assignment ? <span className="team-node-assignment">{node.assignment}</span> : null}
        {agent && node.activity && node.activity !== node.assignment ? (
          <span className="team-node-activity">{node.activity}</span>
        ) : null}
        {parentLabel ? <span className="team-node-parent">{t("team.node.spawnedBy", { name: parentLabel })}</span> : null}
        {edgeKind ? <span className={`team-edge-note edge-${edgeKind}`}>{t(`team.edge.${edgeKind}`)}</span> : null}
      </span>
    </button>
  );
}

const HEX_NODE_RADIUS = 30;
const HEX_ZOOM_MIN = 0.6;
const HEX_ZOOM_MAX = 1.8;

function hexPolygonPoints(radius: number): string {
  const points: string[] = [];
  for (let index = 0; index < 6; index += 1) {
    const angle = Math.PI / 6 + (Math.PI / 3) * index;
    points.push(`${(radius * Math.cos(angle)).toFixed(1)},${(radius * Math.sin(angle)).toFixed(1)}`);
  }
  return points.join(" ");
}

function HexNodeList({
  layout,
  selected,
  onSelect,
}: {
  layout: TeamHexLayout;
  selected: string | undefined;
  onSelect: (nodeId: string) => void;
}) {
  const { t } = useI18n();
  return (
    <ul className="team-hex-list-items">
      {layout.nodes.map(item => {
        const lifecycle = nodeLifecycle(item.node);
        const isSelected = selected === item.nodeId;
        return (
          <li key={item.nodeId}>
            <button
              type="button"
              className={`team-hex-list-item${isSelected ? " is-selected" : ""}`}
              aria-pressed={isSelected}
              onClick={() => onSelect(item.nodeId)}
            >
              {lifecycle ? (
                <span className={`team-status-dot status-${lifecycle.status}`} aria-hidden="true" />
              ) : (
                <span className="team-object-glyph" aria-hidden="true" />
              )}
              <span className="team-hex-list-name">{item.node.displayName}</span>
              <span className="muted small">
                {nodeKindLabel(t, item.node.kind)}
                {item.node.kind === "subagent" && teamWorkerIsTeacher(item.node)
                  ? ` · ${t("teamHome.badge.teacher")}`
                  : ""}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function TeamHexView({
  graph,
  layout,
  arcs,
  showArcs,
  selected,
  onSelect,
}: {
  graph: TeamGraphReadModel;
  layout: TeamHexLayout;
  arcs: readonly TeamHexMessageArc[];
  showArcs: boolean;
  selected: string | undefined;
  onSelect: (nodeId: string) => void;
}) {
  const { t, resolvedLanguage } = useI18n();
  const [zoom, setZoom] = useState(1);
  const bounds = layout.bounds;
  const baseWidth = Math.max(bounds.width, 160);
  const baseHeight = Math.max(bounds.height, 160);
  const centerX = bounds.minX + bounds.width / 2;
  const centerY = bounds.minY + bounds.height / 2;
  const viewWidth = baseWidth / zoom;
  const viewHeight = baseHeight / zoom;
  const viewBox = `${(centerX - viewWidth / 2).toFixed(1)} ${(centerY - viewHeight / 2).toFixed(1)} ${viewWidth.toFixed(1)} ${viewHeight.toFixed(1)}`;
  const setBoundZoom = (next: number) => {
    setZoom(Math.max(HEX_ZOOM_MIN, Math.min(HEX_ZOOM_MAX, Math.round(next * 100) / 100)));
  };

  const topologyEdges = useMemo(() => {
    const edges: Array<{
      readonly edgeId: string;
      readonly kind: TeamEdgeKind;
      readonly from: TeamHexNodeLayout;
      readonly to: TeamHexNodeLayout;
    }> = [];
    const rawEdges: unknown = graph.edges;
    if (!Array.isArray(rawEdges)) return edges;
    let scanned = 0;
    for (const raw of rawEdges) {
      if (edges.length >= TEAM_HEX_MAX_EDGES || scanned >= TEAM_HEX_MAX_EDGES * 4) break;
      scanned += 1;
      if (!isRecord(raw) || (raw.kind !== "spawn" && raw.kind !== "room")) continue;
      if (typeof raw.from !== "string" || typeof raw.to !== "string") continue;
      const from = layout.nodeById.get(raw.from);
      const to = layout.nodeById.get(raw.to);
      if (from === undefined || to === undefined) continue;
      const edgeId = typeof raw.edgeId === "string" && raw.edgeId ? raw.edgeId : `${raw.from}->${raw.to}`;
      edges.push({ edgeId, kind: raw.kind, from, to });
    }
    return edges;
  }, [graph, layout]);

  const renderedArcs = useMemo(() => {
    if (!showArcs) return [];
    return arcs.filter(arc => layout.nodeById.has(arc.sourceNodeId) && layout.nodeById.has(arc.targetNodeId));
  }, [arcs, layout, showArcs]);

  return (
    <section className="team-hex-panel" aria-label={t("team.hex.panel")}>
      <div className="team-hex-toolbar">
        <span className="muted small">{t("team.hex.hint")}</span>
        <div className="team-hex-zoom" role="group" aria-label={t("team.hex.zoom")}>
          <button
            type="button"
            className="btn small outline"
            aria-label={t("team.hex.zoomOut")}
            disabled={zoom <= HEX_ZOOM_MIN}
            onClick={() => setBoundZoom(zoom - 0.2)}
          >
            −
          </button>
          <span className="muted small team-hex-zoom-value">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="btn small outline"
            aria-label={t("team.hex.zoomIn")}
            disabled={zoom >= HEX_ZOOM_MAX}
            onClick={() => setBoundZoom(zoom + 0.2)}
          >
            +
          </button>
          <button
            type="button"
            className="btn small outline"
            aria-label={t("team.hex.zoomReset")}
            onClick={() => setZoom(1)}
          >
            {t("team.hex.zoomResetShort")}
          </button>
        </div>
      </div>
      <div className="team-hex-canvas">
        <svg className="team-hex-svg" viewBox={viewBox} role="group" aria-label={t("team.hex.canvas")}>
          <g className="team-hex-clusters">
            {layout.clusters.map(cluster => {
              const radius = Math.max(
                HEX_NODE_RADIUS * 1.4,
                (cluster.radius + 0.75) * TEAM_HEX_CELL_SIZE * Math.sqrt(3),
              );
              const label =
                cluster.kind === "team"
                  ? cluster.label ?? t("team.nodeKind.team")
                  : t("team.container.unassigned");
              return (
                <g
                  key={cluster.clusterId}
                  className={`team-hex-cluster kind-${cluster.kind}`}
                  transform={`translate(${cluster.x.toFixed(1)} ${cluster.y.toFixed(1)})`}
                >
                  <polygon points={hexPolygonPoints(radius)} />
                  <text className="team-hex-cluster-label" textAnchor="middle" y={-radius + 16}>
                    {label.length > 24 ? `${label.slice(0, 23)}…` : label}
                  </text>
                </g>
              );
            })}
          </g>
          <g className="team-hex-edges" aria-hidden="true">
            {topologyEdges.map(edge => (
              <path
                key={edge.edgeId}
                className={`team-hex-edge edge-${edge.kind}`}
                d={teamHexArcPath(edge.from, edge.to)}
              />
            ))}
          </g>
          {showArcs ? (
            <g className="team-hex-arcs">
              {renderedArcs.map(arc => {
                const source = layout.nodeById.get(arc.sourceNodeId);
                const target = layout.nodeById.get(arc.targetNodeId);
                const room = layout.nodeById.get(arc.roomNodeId);
                if (source === undefined || target === undefined) return null;
                const roomName = room?.node.displayName ?? target.node.displayName;
                const time = formatTime(arc.latestSentAt, resolvedLanguage);
                const summary =
                  arc.kind === "room-default"
                    ? t("team.hex.arcDefault", {
                        sender: source.node.displayName,
                        room: roomName,
                        seq: arc.latestSeq,
                        count: arc.count,
                        time,
                      })
                    : t("team.hex.arcDirect", {
                        sender: source.node.displayName,
                        recipient: target.node.displayName,
                        room: roomName,
                        seq: arc.latestSeq,
                        count: arc.count,
                        time,
                      });
                return (
                  <g
                    key={arc.arcId}
                    className={`team-hex-arc kind-${arc.kind}`}
                    data-kind={arc.kind}
                    role="img"
                    aria-label={summary}
                  >
                    <title>{summary}</title>
                    <path d={teamHexArcPath(source, target)} />
                  </g>
                );
              })}
            </g>
          ) : null}
          <g className="team-hex-nodes">
            {layout.nodes.map(item => {
              const lifecycle = nodeLifecycle(item.node);
              const isSelected = selected === item.nodeId;
              const statusLabel = lifecycle ? t(STATUS_KEY[lifecycle.status]) : nodeKindLabel(t, item.node.kind);
              const teacherSuffix =
                item.node.kind === "subagent" && teamWorkerIsTeacher(item.node)
                  ? ` · ${t("teamHome.badge.teacher")}`
                  : "";
              const ariaLabel = t("team.hex.nodeLabel", {
                name: item.node.displayName,
                kind: `${nodeKindLabel(t, item.node.kind)}${teacherSuffix}`,
                status: statusLabel,
              });
              return (
                <g
                  key={item.nodeId}
                  className={`team-hex-node${isSelected ? " is-selected" : ""}`}
                  transform={`translate(${item.x.toFixed(1)} ${item.y.toFixed(1)})`}
                  role="button"
                  tabIndex={0}
                  aria-label={ariaLabel}
                  aria-pressed={isSelected}
                  data-kind={item.node.kind}
                  data-status={lifecycle?.status}
                  data-lifetime={lifecycle?.lifetime}
                  onClick={() => onSelect(item.nodeId)}
                  onKeyDown={event => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    onSelect(item.nodeId);
                  }}
                >
                  <polygon className="team-hex-node-shape" points={hexPolygonPoints(HEX_NODE_RADIUS)} />
                  {lifecycle ? (
                    <circle className={`team-hex-node-status status-${lifecycle.status}`} cx={19} cy={-18} r={4.5} />
                  ) : (
                    <rect className="team-hex-node-object" x={15} y={-22} width={8} height={8} rx={1.5} />
                  )}
                  <text className="team-hex-node-name" textAnchor="middle" y={1}>
                    {item.node.displayName.length > 13 ? `${item.node.displayName.slice(0, 12)}…` : item.node.displayName}
                  </text>
                  <text className="team-hex-node-kind" textAnchor="middle" y={15}>
                    {nodeKindLabel(t, item.node.kind)}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <details className="team-hex-list">
        <summary>{t("team.hex.list")}</summary>
        <p className="muted small">{t("team.hex.listHint")}</p>
        <HexNodeList layout={layout} selected={selected} onSelect={onSelect} />
      </details>
    </section>
  );
}

export function TeamRoomComposer({
  client,
  room,
  members,
  ownerSessionId,
  onPosted,
}: {
  client: PagesClient;
  room: TeamRoomNode;
  members: readonly TeamMentionMember[];
  ownerSessionId?: SessionId;
  onPosted: () => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  const [caret, setCaret] = useState(0);
  const [targetIds, setTargetIds] = useState<readonly string[]>([]);
  const [trigger, setTrigger] = useState<TeamMentionTrigger | undefined>();
  const [highlight, setHighlight] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLTextAreaElement | null>(null);
  const selected = members.filter(member => targetIds.includes(member.agentId));
  const filtered = trigger ? filterTeamMentionMembers(members, trigger.query) : [];
  const main = members.find(member => member.role === "main");

  useEffect(() => {
    setTargetIds(current => current.filter(id => members.some(member => member.agentId === id)));
  }, [members]);

  const syncMention = (value: string, nextCaret: number) => {
    const next = teamMentionTrigger(value, nextCaret);
    setTrigger(next && filterTeamMentionMembers(members, next.query).length > 0 ? next : undefined);
    setHighlight(0);
  };

  const accept = (member: TeamMentionMember) => {
    const next = applyTeamMention(draft, caret, member);
    setDraft(next.value);
    setCaret(next.caret);
    setTargetIds(current => (current.includes(member.agentId) ? current : [...current, member.agentId]));
    setTrigger(undefined);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(next.caret, next.caret);
    });
  };

  const send = async () => {
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true);
    setError("");
    try {
      const handle = await client.command(
        "team.room.post",
        teamRoomPostInput(room, body, selected.map(member => member.agentId), {
          ...(ownerSessionId !== undefined ? { sessionId: ownerSessionId } : {}),
        }),
      );
      await waitReceipt(client, handle.requestId);
      setDraft("");
      setCaret(0);
      setTargetIds([]);
      setTrigger(undefined);
      onPosted();
    } catch (cause) {
      setError(hostErrorMessage(cause, t("team.room.postError")));
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (trigger && filtered.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        setHighlight(current => (((current + delta) % filtered.length) + filtered.length) % filtered.length);
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        const member = filtered[Math.min(highlight, filtered.length - 1)];
        if (member) accept(member);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setTrigger(undefined);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <section className="team-room-composer" aria-label={t("team.room.composer")}>
      <div className="team-room-targets">
        <span>{t("team.room.targets")}</span>
        {selected.length > 0 ? (
          selected.map(member => (
            <button
              key={member.agentId}
              type="button"
              className="team-room-chip"
              aria-label={t("team.room.removeTarget", { name: member.label })}
              onClick={() => setTargetIds(current => current.filter(id => id !== member.agentId))}
            >
              @{member.label} ×
            </button>
          ))
        ) : (
          <span className="muted small">
            {main ? t("team.room.defaultTarget", { name: main.label }) : t("team.room.defaultRoom")}
          </span>
        )}
      </div>
      {selected.length > 0 ? (
        <div className="team-room-target-hint muted small">
          {t("team.room.selectedTargets", { count: selected.length })}
        </div>
      ) : null}
      <textarea
        ref={input}
        className="zp-input team-room-input"
        value={draft}
        placeholder={t("team.room.placeholder")}
        rows={2}
        role="combobox"
        aria-expanded={trigger !== undefined}
        aria-controls="team-room-mentions"
        aria-autocomplete="list"
        aria-activedescendant={trigger && filtered[highlight] ? `team-room-mention-${filtered[highlight]!.agentId}` : undefined}
        disabled={busy}
        onChange={event => {
          const value = event.target.value;
          const nextCaret = event.target.selectionStart ?? value.length;
          setDraft(value);
          setCaret(nextCaret);
          syncMention(value, nextCaret);
        }}
        onKeyDown={onKeyDown}
        onKeyUp={event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") {
            return;
          }
          const nextCaret = event.currentTarget.selectionStart ?? draft.length;
          setCaret(nextCaret);
          if (trigger) syncMention(draft, nextCaret);
        }}
        onClick={event => setCaret(event.currentTarget.selectionStart ?? draft.length)}
      />
      {trigger && filtered.length > 0 ? (
        <div className="team-room-mentions" id="team-room-mentions" role="listbox" aria-label={t("team.room.members")}>
          <span className="muted small">{t("team.room.mentionHint")}</span>
          {filtered.map((member, index) => (
            <button
              key={member.agentId}
              id={`team-room-mention-${member.agentId}`}
              type="button"
              role="option"
              aria-selected={index === highlight}
              className={`team-room-mention${index === highlight ? " active" : ""}`}
              onMouseDown={event => event.preventDefault()}
              onClick={() => accept(member)}
            >
              <strong>@{member.label}</strong>
              <span className="muted small">
                {member.role === "main" ? t("team.agentRole.owner") : t("team.agentRole.worker")}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {error ? (
        <div className="team-room-error" role="alert">
          {error}
        </div>
      ) : null}
      <div className="team-room-actions">
        <button
          type="button"
          className="btn small primary"
          disabled={busy || draft.trim() === ""}
          onClick={() => void send()}
        >
          {busy ? t("team.room.posting") : t("team.room.post")}
        </button>
      </div>
    </section>
  );
}

export function TeamPage({ client }: { client: PagesClient }) {
  const { t, resolvedLanguage } = useI18n();
  const initialDemoRef = useRef<{ mode: boolean; graph?: TeamGraphReadModel } | null>(null);
  if (initialDemoRef.current === null) {
    const mode = readTeamDemoLocation();
    initialDemoRef.current = { mode, ...(mode ? { graph: buildTeamDemoGraph() } : {}) };
  }
  const initialDemo = initialDemoRef.current;
  const [phase, setPhase] = useState<Phase>(initialDemo.mode ? "ready" : "loading");
  const [demoMode, setDemoMode] = useState(initialDemo.mode);
  const [demoGraph, setDemoGraph] = useState<TeamGraphReadModel | undefined>(initialDemo.graph);
  const [graph, setGraph] = useState<TeamGraphReadModel | undefined>(initialDemo.graph);
  const [error, setError] = useState("");
  const [project, setProject] = useState("all");
  const [room, setRoom] = useState("all");
  const [lifetime, setLifetime] = useState<LifetimeFilter>("all");
  const [selected, setSelected] = useState<string | undefined>(initialDemo.mode ? "agent-main" : undefined);
  const [viewMode, setViewMode] = useState<"lanes" | "hex">(initialDemo.mode ? "hex" : "lanes");
  const [showArcs, setShowArcs] = useState(true);
  const [nonce, setNonce] = useState(0);

  const graphVersionRef = useRef<string | undefined>(undefined);
  const loadGraphRef = useRef<(showLoading: boolean) => void>(() => {});

  const refresh = useCallback(() => {
    // An explicit refresh must rebuild, not match the previous poll token.
    graphVersionRef.current = undefined;
    if (demoMode) {
      setDemoGraph(buildTeamDemoGraph());
      setSelected("agent-main");
      return;
    }
    setNonce(value => value + 1);
  }, [demoMode]);

  const toggleDemoMode = () => {
    const next = !demoMode;
    graphVersionRef.current = undefined;
    if (next) {
      const sample = buildTeamDemoGraph();
      setDemoGraph(sample);
      setGraph(sample);
      setPhase("ready");
      setError("");
      setProject("all");
      setRoom("all");
      setLifetime("all");
      setSelected("agent-main");
      setViewMode("hex");
      setShowArcs(true);
    } else {
      setDemoGraph(undefined);
      setGraph(undefined);
      setPhase("loading");
      setSelected(undefined);
      setViewMode("lanes");
      setNonce(value => value + 1);
    }
    setDemoMode(next);
    updateTeamDemoLocation(next);
  };

  const runDemoAction = (action: TeamDemoAction) => {
    if (!demoMode || selected === undefined) return;
    setDemoGraph(current => (current === undefined ? current : simulateDemoControl(current, selected, action)));
  };

  useEffect(() => {
    if (demoMode) {
      loadGraphRef.current = () => {};
      if (demoGraph === undefined) {
        const sample = buildTeamDemoGraph();
        setDemoGraph(sample);
        setGraph(sample);
      } else {
        setGraph(demoGraph);
      }
      setError("");
      setPhase("ready");
      return;
    }
    let active = true;
    let inFlight = false;
    const load = async (showLoading: boolean) => {
      if (inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      if (showLoading) setPhase("loading");
      try {
        const sinceVersion = graphVersionRef.current;
        const result = await client.query("team.graph.get", {
          ...(project === "all" ? {} : { workspaceId: project as WorkspaceId }),
          ...(lifetime === "all" ? {} : { lifetime }),
          ...(sinceVersion === undefined ? {} : { sinceVersion }),
        });
        if (!active) return;
        graphVersionRef.current = result.version;
        // A matching version means the Host skipped projection and sent a
        // stub; keep the rendered graph instead of replacing it with empties.
        if (result.unchanged === true) {
          setPhase("ready");
          return;
        }
        setGraph(result);
        setError("");
        setPhase("ready");
      } catch (cause) {
        if (!active) return;
        setError(hostErrorMessage(cause, t("team.error")));
        setPhase("error");
      } finally {
        inFlight = false;
      }
    };
    loadGraphRef.current = showLoading => {
      void load(showLoading);
    };
    void load(true);
    const timer = setInterval(() => void load(false), 2000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void load(false);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      loadGraphRef.current = () => {};
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [client, demoGraph, demoMode, project, lifetime, nonce, t]);

  useHostInvalidation(client, () => {
    loadGraphRef.current(false);
  });

  const filterOptions = useMemo(
    () => (graph ? teamFilterOptions(graph) : { rooms: [] }),
    [graph],
  );
  const viewGraph = useMemo(
    () =>
      graph
        ? filterTeamGraph(graph, room === "all" ? {} : { roomId: room })
        : undefined,
    [graph, room],
  );
  const lanes = useMemo(() => (viewGraph ? buildTeamLanes(viewGraph) : []), [viewGraph]);
  const hex = useMemo(() => {
    if (!viewGraph) return { layout: undefined as TeamHexLayout | undefined, arcs: [] as TeamHexMessageArc[] };
    try {
      const layout = buildTeamHexLayout(viewGraph);
      if (layout.truncated) return { layout, arcs: [] };
      return { layout, arcs: deriveTeamMessageArcs(viewGraph, layout) };
    } catch {
      // Malformed graph input falls back to lanes instead of taking down the page.
      return { layout: undefined as TeamHexLayout | undefined, arcs: [] as TeamHexMessageArc[] };
    }
  }, [viewGraph]);
  const hexLayout = hex.layout;
  const hexArcs = hex.arcs;
  const showLanes = viewMode === "lanes" || (viewMode === "hex" && hexLayout === undefined);
  const projects = useMemo(() => (graph ? teamProjectOptions(graph) : []), [graph]);
  const edgeCounts = useMemo(() => teamEdgeCounts(viewGraph?.edges ?? []), [viewGraph]);
  const lifetimeCounts = useMemo(() => teamLifetimeCounts(viewGraph?.nodes ?? []), [viewGraph]);
  const kindCounts = useMemo(() => teamKindCounts(viewGraph?.nodes ?? []), [viewGraph]);
  const nodeById = useMemo(() => new Map((viewGraph?.nodes ?? []).map(node => [node.nodeId, node])), [viewGraph]);
  const selectedNode = selected === undefined ? undefined : nodeById.get(selected);
  const selectedAgentNode = selectedNode !== undefined && isAgentNode(selectedNode) ? selectedNode : undefined;
  const filtered = project !== "all" || room !== "all" || lifetime !== "all";
  const selectedParentLabel =
    selectedNode?.parentNodeId === undefined ? undefined : nodeById.get(selectedNode.parentNodeId)?.displayName;
  const selectedRole = selectedNode === undefined ? undefined : nodeRole(selectedNode);
  const selectedLifecycle = selectedNode === undefined ? undefined : nodeLifecycle(selectedNode);
  const selectedAgentId =
    selectedNode !== undefined && "agentId" in selectedNode ? selectedNode.agentId : undefined;
  const selectedRoomMembers = useMemo(
    () =>
      graph && selectedNode?.kind === "db-room" ? teamRoomMentionMembers(graph, selectedNode) : [],
    [graph, selectedNode],
  );
  const selectedRoomOwnerSessionId = useMemo(() => {
    if (!graph || selectedNode?.kind !== "db-room") return undefined;
    const owner = graph.nodes.find(
      node => node.kind === "agent" && node.role === "owner" && node.clusterId === selectedNode.clusterId,
    );
    return owner && isAgentNode(owner) ? owner.sessionId : undefined;
  }, [graph, selectedNode]);

  return (
    <div className="team-page page-wide">
      <header className="team-head">
        <div>
          <h2 className="team-title">
            {t("team.title")}
            {demoMode ? <span className="team-badge demo">{t("team.demo.badge")}</span> : null}
            {graph && graph.gaps.length > 0 ? (
              <span className="team-badge partial" title={t("team.partialHint")}>
                {t("team.partial")}
              </span>
            ) : null}
          </h2>
          <p className="team-subtitle">{t("team.subtitle")}</p>
        </div>
        <div className="team-head-meta">
          {graph ? <span className="muted small">{t("team.generatedAt", { time: formatTime(graph.generatedAt, resolvedLanguage) })}</span> : null}
          <button type="button" className="icon-btn" onClick={refresh} aria-label={t("team.refresh")} data-tip={t("team.refresh")}>
            <Icon name="refresh" />
          </button>
        </div>
      </header>

      <div className="team-filters">
        <div className="team-filter">
          <span>{t("team.filters.project")}</span>
          <select
            className="team-select"
            value={project}
            disabled={demoMode}
            title={demoMode ? t("team.demo.notice") : undefined}
            onChange={event => setProject(event.target.value)}
          >
            <option value="all">{t("team.filters.allProjects")}</option>
            {projects.map(option => (
              <option key={option.workspaceId} value={option.workspaceId}>
                {option.name ?? t("team.filters.unnamedProject")}
              </option>
            ))}
          </select>
        </div>
        <div className="team-filter">
          <span>{t("team.filters.room")}</span>
          <select className="team-select" value={room} onChange={event => setRoom(event.target.value)}>
            <option value="all">{t("team.filters.allRooms")}</option>
            {filterOptions.rooms.map(option => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </div>
        <div className="team-filter" role="group" aria-label={t("team.filters.lifetime")}>
          <span>{t("team.filters.lifetime")}</span>
          <div className="team-segment">
            {LIFETIME_FILTERS.map(option => (
              <button
                key={option.id}
                type="button"
                className={lifetime === option.id ? "active" : undefined}
                aria-pressed={lifetime === option.id}
                disabled={demoMode}
                onClick={() => setLifetime(option.id)}
              >
                {t(option.key)}
                {option.id === "persistent" ? <span className="cnt">{lifetimeCounts.persistent}</span> : null}
                {option.id === "ephemeral" ? <span className="cnt">{lifetimeCounts.ephemeral}</span> : null}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="team-view-controls">
        <div className="team-segment" role="group" aria-label={t("team.hex.view")}>
          <button
            type="button"
            className={viewMode === "lanes" ? "active" : undefined}
            aria-pressed={viewMode === "lanes"}
            onClick={() => setViewMode("lanes")}
          >
            {t("team.hex.viewLanes")}
          </button>
          <button
            type="button"
            className={viewMode === "hex" ? "active" : undefined}
            aria-pressed={viewMode === "hex"}
            onClick={() => setViewMode("hex")}
          >
            {t("team.hex.viewHex")}
          </button>
        </div>
        {viewMode === "hex" ? (
          <button
            type="button"
            className={`btn small outline team-hex-arc-toggle${showArcs ? " active" : ""}`}
            aria-pressed={showArcs}
            onClick={() => setShowArcs(value => !value)}
          >
            {t("team.hex.arcs")}
          </button>
        ) : null}
        <button
          type="button"
          className={`btn small outline team-demo-toggle${demoMode ? " active" : ""}`}
          aria-pressed={demoMode}
          onClick={toggleDemoMode}
        >
          {demoMode ? t("team.demo.exit") : t("team.demo.enter")}
        </button>
        <span className="muted small">{t("team.hex.readOnly")}</span>
      </div>

      {demoMode ? (
        <div className="team-demo-banner" role="status">
          <Icon name="network" />
          <span>
            <b>{t("team.demo.badge")}</b> · {t("team.demo.notice")}
          </span>
        </div>
      ) : null}

      {phase === "error" ? (
        <div className="banner amber" role="alert">
          <Icon name="alert" />
          <span>
            <b>{t("team.error")}</b> · <span className="banner-detail">{error}</span>
          </span>
          <button type="button" className="btn small outline" onClick={refresh}>
            {t("team.retry")}
          </button>
        </div>
      ) : null}

      {phase === "loading" && graph === undefined ? <p className="muted">{t("team.loading")}</p> : null}

      <section className="team-legend" aria-label={t("team.legend.title")}>
        <div className="team-legend-group">
          <span className="team-legend-title">{t("team.legend.ownership")}</span>
          <span className="team-legend-item team-boundary-item" title={t("team.legend.teamHint")}>
            <span className="team-legend-boundary" />
            {t("team.nodeKind.team")}
            <span className="cnt">{lanes.filter(lane => lane.kind === "team").length}</span>
          </span>
          {NODE_KINDS.map(kind => (
            <span
              key={kind}
              className={`team-legend-item${kindCounts[kind] === 0 ? " is-unavailable" : ""}`}
              title={kindCounts[kind] === 0 ? t("team.legend.unavailable") : undefined}
            >
              <span className={`team-legend-swatch kind-${kind}`} />
              {t(`team.nodeKind.${kind}`)}
              <span className="cnt">{kindCounts[kind]}</span>
            </span>
          ))}
        </div>
        <div className="team-legend-group">
          <span className="team-legend-title">{t("team.legend.roles")}</span>
          {(["owner", "worker", "unknown"] as const).map(role => (
            <span key={role} className="team-legend-item">
              <span className={`team-chip role-${role}`}>{t(`team.agentRole.${role}`)}</span>
            </span>
          ))}
        </div>
        <div className="team-legend-group">
          <span className="team-legend-title">{t("team.legend.modes")}</span>
          {(["team", "vibe", "normal", "unknown"] as const).map(mode => (
            <span key={mode} className="team-legend-item">
              <span className={`team-chip mode-${mode}`}>{t(MODE_KEY[mode])}</span>
            </span>
          ))}
        </div>
        <div className="team-legend-group">
          <span className="team-legend-title">{t("team.legend.lifetime")}</span>
          {(["persistent", "ephemeral"] as const).map(kind => (
            <span key={kind} className="team-legend-item">
              <span className={`team-legend-ring lifetime-${kind}`} />
              {t(`team.lifetime.${kind}`)}
            </span>
          ))}
        </div>
        <div className="team-legend-group">
          <span className="team-legend-title">{t("team.legend.edges")}</span>
          {EDGE_KINDS.map(kind => (
            <span
              key={kind}
              className={`team-legend-item edge-${kind}${edgeCounts[kind] === 0 ? " is-unavailable" : ""}`}
              title={edgeCounts[kind] === 0 ? t("team.legend.unavailable") : undefined}
            >
              <span className={`team-legend-line edge-${kind}`} />
              {t(`team.edge.${kind}`)}
              <span className="cnt">{edgeCounts[kind]}</span>
            </span>
          ))}
        </div>
      </section>

      {graph && graph.truncated ? (
        <div className="banner amber" role="status">
          <Icon name="alert" />
          <span>{t("team.warn.truncated")}</span>
        </div>
      ) : null}
      {graph && graph.incompleteMainIds && graph.incompleteMainIds.length > 0 ? (
        <div className="banner amber" role="status">
          <Icon name="alert" />
          <span>{t("team.warn.incomplete", { count: graph.incompleteMainIds.length })}</span>
        </div>
      ) : null}

      {graph && graph.nodes.length === 0 && phase === "ready" ? (
        <div className="team-empty">
          <Icon name="network" />
          <h3>{filtered ? t("team.empty.filteredTitle") : t("team.empty.title")}</h3>
          <p>{filtered ? t("team.empty.filteredDetail") : t("team.empty.detail")}</p>
          {filtered ? (
            <button
              type="button"
              className="btn small outline"
              onClick={() => {
                setProject("all");
                setRoom("all");
                setLifetime("all");
              }}
            >
              {t("team.empty.clearFilters")}
            </button>
          ) : null}
        </div>
      ) : null}

      {viewMode === "hex" && viewGraph && hexLayout === undefined ? (
        <div className="banner amber" role="status">
          <Icon name="alert" />
          <span>{t("team.hex.unavailable")}</span>
        </div>
      ) : null}
      {viewMode === "hex" && hexLayout && hexLayout.truncated ? (
        <section className="team-hex-fallback" role="status" aria-label={t("team.hex.fallbackTitle")}>
          <div className="team-hex-fallback-head">
            <Icon name="alert" />
            <span>{t("team.hex.fallback", { count: hexLayout.nodes.length })}</span>
          </div>
          {hexLayout.nodes.length > 0 ? (
            <HexNodeList layout={hexLayout} selected={selected} onSelect={setSelected} />
          ) : (
            <p className="muted small">{t("team.hex.noNodes")}</p>
          )}
        </section>
      ) : null}
      {viewMode === "hex" && viewGraph && hexLayout && !hexLayout.truncated && hexLayout.nodes.length > 0 ? (
        <TeamHexView
          graph={viewGraph}
          layout={hexLayout}
          arcs={hexArcs}
          showArcs={showArcs}
          selected={selected}
          onSelect={setSelected}
        />
      ) : null}

      {showLanes && lanes.length > 0 ? (
        <div className="team-container">
          <span className="team-container-label">
            {t("team.nodeKind.team")}
            <span className="team-container-hint">{t("team.container.noAgent")}</span>
          </span>
        <div className="team-lanes">
          {lanes.map(lane => {
            const unassigned = lane.kind === "unassigned";
            const anchor = unassigned ? undefined : lane.nodes.find(node => isAgentNode(node) && node.kind === "agent");
            const rest = anchor === undefined ? lane.nodes : lane.nodes.filter(node => node.nodeId !== anchor.nodeId);
            return (
              <section key={lane.clusterId} className={`team-lane kind-${lane.kind}`} aria-label={lane.label ?? t("team.container.unassigned")}>
                <header className="team-lane-head">
                  <span className="team-lane-title">
                    {lane.kind === "team" ? lane.label : t("team.container.unassigned")}
                  </span>
                  {unassigned ? <span className="team-badge">{t("team.container.noTeamRecord")}</span> : null}
                  {anchor && isAgentNode(anchor) ? (
                    <span className={`team-chip mode-${anchor.executionMode}`}>{t(MODE_KEY[anchor.executionMode])}</span>
                  ) : null}
                  <span className="muted small">{t("team.lane.members", { count: lane.nodes.length })}</span>
                </header>
                <div className="team-lane-body">
                  {anchor ? (
                    <div className="team-main-anchor">
                      <NodeCard
                        node={anchor}
                        selected={selected === anchor.nodeId}
                        onSelect={() => setSelected(anchor.nodeId)}
                      />
                    </div>
                  ) : null}
                  {rest.length > 0 ? (
                    <div className={`team-children${anchor === undefined ? " is-flat" : ""}`}>
                      {rest.map(node => {
                        const edge = lane.edges.find(candidate => candidate.to === node.nodeId);
                        const nestedParent =
                          node.parentNodeId === undefined || node.parentNodeId === anchor?.nodeId
                            ? undefined
                            : nodeById.get(node.parentNodeId)?.displayName;
                        return (
                          <NodeCard
                            key={node.nodeId}
                            node={node}
                            {...(edge ? { edgeKind: edge.kind } : {})}
                            {...(nestedParent ? { parentLabel: nestedParent } : {})}
                            selected={selected === node.nodeId}
                            onSelect={() => setSelected(node.nodeId)}
                          />
                        );
                      })}
                    </div>
                  ) : (
                    <p className="team-lane-empty muted small">{t("team.lane.noObjects")}</p>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>
      ) : null}

      {selectedNode ? (
        <aside className="team-detail" aria-label={t("team.detail.title")}>
          <div className="team-detail-head">
            <strong>{selectedNode.displayName}</strong>
            <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={() => setSelected(undefined)}>
              <Icon name="x" />
            </button>
          </div>
          <dl>
            <dt>{t("team.detail.kind")}</dt><dd>{nodeKindLabel(t, selectedNode.kind)}</dd>
            {selectedRole ? (
              <><dt>{t("team.detail.role")}</dt><dd>{t(`team.agentRole.${selectedRole}`)}</dd></>
            ) : null}
            {selectedAgentId ? (
              <><dt>{t("team.detail.agent")}</dt><dd>{selectedAgentId}</dd></>
            ) : null}
            {selectedNode !== undefined && isAgentNode(selectedNode) && selectedNode.worker ? (
              <>
                {selectedNode.worker.role ? (
                  <><dt>{t("team.detail.workerRole")}</dt><dd>{selectedNode.worker.role}</dd></>
                ) : null}
                {selectedNode.worker.lifecycle ? (
                  <><dt>{t("team.detail.lifecycle")}</dt><dd>{t(`teamHome.workerLifecycle.${selectedNode.worker.lifecycle}`)}</dd></>
                ) : null}
                {selectedNode.worker.personaId ? (
                  <><dt>{t("team.detail.persona")}</dt><dd>{selectedNode.worker.personaId}</dd></>
                ) : null}
                {selectedNode.worker.model ? (
                  <><dt>{t("team.detail.model")}</dt><dd>{selectedNode.worker.model}</dd></>
                ) : null}
                {selectedNode.worker.thinking ? (
                  <><dt>{t("team.detail.thinking")}</dt><dd>{selectedNode.worker.thinking}</dd></>
                ) : null}
                {selectedNode.worker.cli ? (
                  <><dt>{t("team.detail.cli")}</dt><dd>{selectedNode.worker.cli}</dd></>
                ) : null}
                {teamWorkerIsTeacher(selectedNode) ? (
                  <><dt>{t("team.detail.teacher")}</dt><dd>{t("teamHome.badge.teacher")}</dd></>
                ) : null}
              </>
            ) : null}
            {selectedLifecycle ? (
              <>
                <dt>{t("team.detail.mode")}</dt><dd>{t(MODE_KEY[selectedLifecycle.executionMode])}</dd>
                <dt>{t("team.detail.lifetime")}</dt><dd>{t(`team.lifetime.${selectedLifecycle.lifetime}`)}</dd>
                <dt>{t("team.detail.status")}</dt><dd>{t(STATUS_KEY[selectedLifecycle.status])}</dd>
              </>
            ) : null}
            {selectedNode.parentNodeId ? (<><dt>{t("team.detail.parent")}</dt><dd>{selectedParentLabel ?? selectedNode.parentNodeId}</dd></>) : null}
            {isAgentNode(selectedNode) && selectedNode.assignment ? (<><dt>{t("team.detail.assignment")}</dt><dd>{selectedNode.assignment}</dd></>) : null}
            {"sessionId" in selectedNode && selectedNode.sessionId ? (<><dt>{t("team.detail.session")}</dt><dd>{selectedNode.sessionId}</dd></>) : null}
            {"objectId" in selectedNode && selectedNode.objectId ? (<><dt>{t("team.detail.object")}</dt><dd>{selectedNode.objectId}</dd></>) : null}
            <dt>{t("team.detail.workspace")}</dt>
            <dd>{selectedNode.workspaceName ?? selectedNode.workspaceId ?? t("team.node.noWorkspace")}</dd>
            <dt>{t("team.detail.created")}</dt><dd>{formatTime(selectedNode.createdAt, resolvedLanguage)}</dd>
            <dt>{t("team.detail.lastActivity")}</dt><dd>{formatTime(selectedNode.lastActivityAt, resolvedLanguage)}</dd>
          </dl>
          {demoMode && selectedAgentNode ? (
            <section className="team-demo-controls" aria-label={t("team.demo.controls")}>
              <h3>{t("team.demo.controlsTitle")}</h3>
              <p className="muted small">{t("team.demo.controlsHint")}</p>
              <div className="team-demo-actions">
                <button type="button" className="btn small outline" onClick={() => runDemoAction("spawn")}>
                  {t("team.demo.action.spawn")}
                </button>
                <button
                  type="button"
                  className="btn small outline"
                  disabled={selectedAgentNode.status === "parked" || selectedAgentNode.status === "aborted"}
                  onClick={() => runDemoAction("pause")}
                >
                  {t("team.demo.action.pause")}
                </button>
                <button
                  type="button"
                  className="btn small outline"
                  disabled={selectedAgentNode.status === "running"}
                  onClick={() => runDemoAction("resume")}
                >
                  {t("team.demo.action.resume")}
                </button>
                <button
                  type="button"
                  className="btn small outline"
                  disabled={selectedAgentNode.status === "aborted"}
                  onClick={() => runDemoAction("stop")}
                >
                  {t("team.demo.action.stop")}
                </button>
                <button type="button" className="btn small outline" onClick={() => runDemoAction("message")}>
                  {t("team.demo.action.message")}
                </button>
              </div>
            </section>
          ) : null}
          {selectedNode.kind === "db-room" ? <section aria-label={selectedNode.displayName}>
            <h3>{selectedNode.displayName} · #{selectedNode.lastSeq ?? 0}</h3>
            <ol className="team-room-history">
              {(Array.isArray(selectedNode.events) ? selectedNode.events : []).map(event => <li key={event.seq}><b>{event.senderName}</b> <time dateTime={event.sentAt}>{formatTime(event.sentAt, resolvedLanguage)}</time><p>{event.body}</p></li>)}
            </ol>
            {demoMode ? (
              <p className="team-demo-room-note muted small">{t("team.demo.roomDisabled")}</p>
            ) : (
              <TeamRoomComposer
                key={selectedNode.nodeId}
                client={client}
                room={selectedNode}
                members={selectedRoomMembers}
                {...(selectedRoomOwnerSessionId !== undefined ? { ownerSessionId: selectedRoomOwnerSessionId } : {})}
                onPosted={refresh}
              />
            )}
          </section> : null}
        </aside>
      ) : null}

      {graph && graph.gaps.length > 0 ? (
        <section className="team-gaps" aria-label={t("team.gaps.title")}>
          <h3>{t("team.gaps.title")}</h3>
          <p className="muted small">{t("team.gaps.detail")}</p>
          <ul>
            {graph.gaps.map(gap => (
              <li key={gap.id}>
                <b>{t(`team.gaps.${GAP_KEY[gap.id]}`)}</b> · {t(`team.gapDetails.${GAP_KEY[gap.id]}`)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
