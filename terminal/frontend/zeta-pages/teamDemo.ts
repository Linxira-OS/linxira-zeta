/**
 * Local sample data for the Team page's Agent Hive (Hex) demo.
 *
 * `?demo=1` renders this graph without calling `team.graph.get`, room commands
 * or any model. The control buttons only mutate this in-memory copy so the
 * node → action → feedback loop is visible; nothing is persisted or sent.
 */
import type {
	AgentId,
	SessionId,
	TeamAgentNode,
	TeamGraphEdge,
	TeamGraphNode,
	TeamGraphReadModel,
	TeamRoomNode,
	WorkspaceId,
} from "@linxiraos/pages-contract";

export type TeamDemoAction = "spawn" | "pause" | "resume" | "stop" | "message";

const DEMO_CLUSTER = "team:demo-hive";
const DEMO_WORKSPACE = "demo-workspace" as WorkspaceId;
const DEMO_WORKSPACE_NAME = "agent-hive-demo";
const DEMO_TIME = "2026-12-20T12:00:00.000Z";

function demoAgent(
	nodeId: string,
	displayName: string,
	agentId: string,
	overrides: Partial<TeamAgentNode> = {},
): TeamAgentNode {
	return {
		nodeId,
		kind: "subagent",
		displayName,
		clusterId: DEMO_CLUSTER,
		agentId: agentId as AgentId,
		role: "worker",
		status: "running",
		executionMode: "vibe",
		lifetime: "persistent",
		workspaceId: DEMO_WORKSPACE,
		workspaceName: DEMO_WORKSPACE_NAME,
		createdAt: DEMO_TIME,
		lastActivityAt: DEMO_TIME,
		...overrides,
	};
}

function demoRoom(
	nodeId: string,
	displayName: string,
	roomKind: TeamRoomNode["roomKind"],
	events: NonNullable<TeamRoomNode["events"]>,
	memberCount: number,
): TeamRoomNode {
	return {
		nodeId,
		kind: "db-room",
		displayName,
		clusterId: DEMO_CLUSTER,
		objectId: nodeId,
		roomKind,
		memberCount,
		lastSeq: events.at(-1)?.seq ?? 0,
		events,
		workspaceId: DEMO_WORKSPACE,
		workspaceName: DEMO_WORKSPACE_NAME,
		createdAt: DEMO_TIME,
		lastActivityAt: DEMO_TIME,
	};
}

/** True when the page was opened with `?demo=1` (no network, no model calls). */
export function teamDemoRequested(search: string): boolean {
	return new URLSearchParams(search).get("demo") === "1";
}

/** Build the local Agent Hive fixture: owner, workers, nested agent and rooms. */
export function buildTeamDemoGraph(): TeamGraphReadModel {
	const main = demoAgent("agent-main", "Main · 总控", "main", {
		kind: "agent",
		role: "owner",
		executionMode: "team",
		sessionId: "demo-session-main" as SessionId,
		assignment: "协调示例团队与节点控制",
		activity: "doing · 分配节点画布 / 模型策略 / 验证",
	});
	const researcher = demoAgent("worker-researcher", "Researcher", "researcher", {
		parentNodeId: "agent-main",
		assignment: "调研 DSH Go Agent Hive 蓝图节点",
		activity: "doing · 读取行为参考与三态模型",
		worker: {
			role: "researcher",
			generation: 1,
			lifecycle: "resident",
			cli: "good",
			model: "acme/reasoner (示例)",
			queued: 0,
		},
	});
	const builder = demoAgent("worker-builder", "Builder", "builder", {
		parentNodeId: "agent-main",
		executionMode: "team",
		assignment: "实现六边形节点与消息弧",
		activity: "doing · 更新 Team 节点画布",
		worker: {
			role: "builder",
			generation: 1,
			lifecycle: "resident",
			cli: "fast",
			model: "acme/coder (示例)",
			queued: 1,
		},
	});
	const reviewer = demoAgent("worker-reviewer", "Reviewer", "reviewer", {
		parentNodeId: "agent-main",
		executionMode: "team",
		lifetime: "ephemeral",
		status: "idle",
		assignment: "审查交互与无模型调用约束",
		activity: "waiting · 等待 Builder 产出",
		worker: {
			role: "reviewer",
			generation: 2,
			lifecycle: "ephemeral",
			cli: "good",
			model: "acme/reviewer (示例)",
		},
	});
	const helper = demoAgent("worker-helper", "Notes Helper", "helper", {
		nodeId: "worker-helper",
		parentNodeId: "worker-builder",
		executionMode: "normal",
		lifetime: "ephemeral",
		status: "parked",
		assignment: "整理节点交互说明",
		activity: "asks · 等待主控确认",
		worker: {
			role: "helper",
			generation: 1,
			lifecycle: "ephemeral",
			cli: "fast",
			model: "acme/small (示例)",
			queued: 2,
		},
	});

	const teamRoom = demoRoom(
		"room-team",
		"#team-hive",
		"team",
		[
			{
				seq: 1,
				sentAt: DEMO_TIME,
				senderId: "main",
				senderName: "Main · 总控",
				body: "示例 #1：Researcher 调研 DSH Go Agent Hive，Builder 实现节点画布。",
				targets: ["researcher"],
			},
			{
				seq: 2,
				sentAt: DEMO_TIME,
				senderId: "researcher",
				senderName: "Researcher",
				body: "示例 #2：Hive 用 doing / waiting / asks 三态与消息弧表达协作。",
				targets: ["main"],
			},
			{
				seq: 3,
				sentAt: DEMO_TIME,
				senderId: "main",
				senderName: "Main · 总控",
				body: "示例 #3：Builder 开始实现节点与弧线。",
				targets: ["builder"],
			},
			{
				seq: 4,
				sentAt: DEMO_TIME,
				senderId: "builder",
				senderName: "Builder",
				body: "示例 #4：请 Reviewer 检查示例模式不调用模型。",
				targets: ["reviewer"],
			},
		],
		6,
	);
	const mainsRoom = demoRoom(
		"room-mains",
		"#mains",
		"mains",
		[
			{
				seq: 1,
				sentAt: DEMO_TIME,
				senderId: "main",
				senderName: "Main · 总控",
				body: "示例：主控频道保持在线（房间默认接收）。",
			},
		],
		2,
	);

	const nodes: TeamGraphNode[] = [main, researcher, builder, reviewer, helper, teamRoom, mainsRoom];
	const edges: TeamGraphEdge[] = [
		{ edgeId: "spawn-main-researcher", kind: "spawn", from: "agent-main", to: "worker-researcher" },
		{ edgeId: "spawn-main-builder", kind: "spawn", from: "agent-main", to: "worker-builder" },
		{ edgeId: "spawn-main-reviewer", kind: "spawn", from: "agent-main", to: "worker-reviewer" },
		{ edgeId: "spawn-builder-helper", kind: "spawn", from: "worker-builder", to: "worker-helper" },
		{ edgeId: "room-main-team", kind: "room", from: "agent-main", to: "room-team" },
		{ edgeId: "room-researcher-team", kind: "room", from: "worker-researcher", to: "room-team" },
		{ edgeId: "room-builder-team", kind: "room", from: "worker-builder", to: "room-team" },
		{ edgeId: "room-main-mains", kind: "room", from: "agent-main", to: "room-mains" },
	];

	return {
		generatedAt: DEMO_TIME,
		version: "demo-v1",
		nodes,
		edges,
		clusters: [
			{
				clusterId: DEMO_CLUSTER,
				kind: "team",
				teamId: "demo-hive",
				label: "DSH Agent Hive 示例团队",
				memberCount: nodes.length,
			},
		],
		gaps: [],
		truncated: false,
		incompleteMainIds: [],
	};
}

function bumpVersion(graph: TeamGraphReadModel, action: TeamDemoAction, now: string): string {
	return `${graph.version ?? "demo"}:${action}:${now}`;
}

/**
 * Simulate one node control action on the local demo graph. Never calls the
 * Host or a model; returns a new graph for React state (original untouched).
 */
export function simulateDemoControl(
	graph: TeamGraphReadModel,
	nodeId: string,
	action: TeamDemoAction,
	now: string = new Date().toISOString(),
): TeamGraphReadModel {
	const selected = graph.nodes.find(node => node.nodeId === nodeId);
	if (selected === undefined) return graph;

	if (action === "spawn") {
		const parent = selected;
		const count = graph.nodes.filter(node => node.nodeId.startsWith("demo-worker-")).length + 1;
		const id = `demo-worker-${count}`;
		const created: TeamAgentNode = demoAgent(
			id,
			`Demo Worker ${count}`,
			id,
			{
				parentNodeId: parent.nodeId,
				executionMode: "vibe",
				lifetime: "ephemeral",
				assignment: `示例：由 ${parent.displayName} 派生（不调用模型）`,
				activity: "doing · 本地示例派生",
				createdAt: now,
				lastActivityAt: now,
				workspaceId: parent.workspaceId ?? DEMO_WORKSPACE,
				workspaceName: parent.workspaceName ?? DEMO_WORKSPACE_NAME,
				worker: {
					role: "worker",
					generation: 1,
					lifecycle: "ephemeral",
					cli: "fast",
					model: "acme/demo (示例)",
				},
			},
		);
		return {
			...graph,
			generatedAt: now,
			version: bumpVersion(graph, action, now),
			nodes: [...graph.nodes, created],
			edges: [
				...graph.edges,
				{ edgeId: `spawn-${parent.nodeId}-${id}`, kind: "spawn", from: parent.nodeId, to: id },
			],
			clusters: graph.clusters.map(cluster =>
				cluster.clusterId === parent.clusterId
					? { ...cluster, memberCount: cluster.memberCount + 1 }
					: cluster,
			),
		};
	}

	if (selected.kind !== "agent" && selected.kind !== "subagent") return graph;

	if (action === "message") {
		const room =
			graph.nodes.find(
				(node): node is TeamRoomNode => node.kind === "db-room" && node.roomKind === "team",
			) ?? graph.nodes.find((node): node is TeamRoomNode => node.kind === "db-room");
		const owner = graph.nodes.find(
			(node): node is TeamAgentNode =>
				(node.kind === "agent" || node.kind === "subagent") && node.role === "owner",
		);
		const sender = owner ?? selected;
		if (room === undefined) return graph;
		const seq = (room.lastSeq ?? room.events?.length ?? 0) + 1;
		const event = {
			seq,
			sentAt: now,
			senderId: String(sender.agentId),
			senderName: sender.displayName,
			body: `示例消息：@${selected.displayName} 请同步当前进度（本地模拟，不调用模型）`,
			targets: [String(selected.agentId)],
		};
		return {
			...graph,
			generatedAt: now,
			version: bumpVersion(graph, action, now),
			nodes: graph.nodes.map(node => {
				if (node.kind === "db-room" && node.nodeId === room.nodeId) {
					return {
						...node,
						lastSeq: seq,
						lastActivityAt: now,
						events: [...(node.events ?? []), event],
					};
				}
				if (node.nodeId === selected.nodeId && (node.kind === "agent" || node.kind === "subagent")) {
					return {
						...node,
						lastActivityAt: now,
						activity: "asks · 收到示例消息（本地模拟）",
					};
				}
				return node;
			}),
		};
	}

	const status: TeamAgentNode["status"] =
		action === "pause" ? "parked" : action === "resume" ? "running" : "aborted";
	const activity =
		action === "pause"
			? "waiting · 已暂停（示例模拟）"
			: action === "resume"
				? "doing · 已恢复（示例模拟）"
				: "stopped · 已终止（示例模拟）";
	return {
		...graph,
		generatedAt: now,
		version: bumpVersion(graph, action, now),
		nodes: graph.nodes.map(node =>
			node.nodeId === selected.nodeId && (node.kind === "agent" || node.kind === "subagent")
				? { ...node, status, activity, lastActivityAt: now }
				: node,
		),
	};
}
