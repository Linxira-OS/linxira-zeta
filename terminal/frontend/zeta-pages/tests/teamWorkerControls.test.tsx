import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import type {
	ClientError,
	ClientEvent,
	PagesClient,
	TeamAgentNode,
	TeamGraphReadModel,
	TeamRoomNode,
	TeamWorkerConfigureResult,
	TeamWorkerSpawnResult,
} from "@linxiraos/pages-contract";
import { setLocale } from "../../i18n/index";
import { TeamHomePage } from "../TeamHomePage";
import { hostErrorMessage } from "../hostError";
import { buildTeamHomeRoster, teamHomeRoomMembers, teamHomeTeamRoom } from "../teamHome";
import { TeamHomeGraphSource } from "../teamHomeGraph";
import {
	TEAM_TEACHER_PRESET,
	TEAM_THINKING_LEVELS,
	TeamSpawnWorkerPanel,
	TeamWorkerConfigurePanel,
	WorkerBadges,
	configureTeamWorker,
	spawnTeamWorker,
	teamConfigureValidationMessage,
	teamSpawnValidationMessage,
	teamTeacherSpawnInput,
	teamWorkerConfigureInput,
	teamWorkerSpawnInput,
	validateTeamSpawnValues,
	validateTeamWorkerConfigureValues,
} from "../TeamWorkerControls";

const t0 = "2026-12-21T00:00:00.000Z";
const ws = "ws-a" as never;
const session = "root-session" as never;

afterEach(() => setLocale("en"));

function agentNode(overrides: Partial<TeamAgentNode>): TeamAgentNode {
	return {
		nodeId: "main",
		clusterId: "team:a",
		kind: "agent",
		agentId: "Main" as never,
		sessionId: session,
		displayName: "Owner",
		role: "owner",
		status: "running",
		executionMode: "team",
		lifetime: "persistent",
		workspaceId: ws,
		workspaceName: "zeta",
		createdAt: t0,
		lastActivityAt: t0,
		...overrides,
	};
}

function workerNode(overrides: Partial<TeamAgentNode> = {}): TeamAgentNode {
	return agentNode({
		nodeId: "teacher",
		kind: "subagent",
		parentNodeId: "main",
		agentId: "teacher-1" as never,
		displayName: "A-Teacher",
		role: "worker",
		executionMode: "vibe",
		lifetime: "persistent",
		worker: {
			role: "teacher",
			personaId: "teacher",
			generation: 1,
			lifecycle: "resident",
			cli: "good",
			model: "strong-model",
			thinking: "high",
		},
		...overrides,
	});
}

function roomNode(): TeamRoomNode {
	return {
		nodeId: "team-room",
		clusterId: "team:a",
		kind: "db-room",
		objectId: "team_x",
		displayName: "#team",
		roomKind: "team",
		memberCount: 2,
		lastSeq: 0,
		workspaceId: ws,
		createdAt: t0,
		lastActivityAt: t0,
	};
}

function graph(version: string, nodes: readonly TeamAgentNode[]): TeamGraphReadModel {
	const hasTeacher = nodes.some(node => node.agentId === "teacher-1");
	return {
		generatedAt: t0,
		version,
		clusters: [{ clusterId: "team:a", kind: "team", label: "Owner", teamId: "a", memberCount: nodes.length + 1 }],
		gaps: [],
		nodes: [...nodes, roomNode()],
		edges: [
			{ edgeId: "s-worker", kind: "spawn", from: "main", to: "worker" },
			{ edgeId: "r-main", kind: "room", from: "main", to: "team-room" },
			{ edgeId: "r-worker", kind: "room", from: "worker", to: "team-room" },
			...(hasTeacher
				? [
						{ edgeId: "s-teacher", kind: "spawn", from: "main", to: "teacher" },
						{ edgeId: "r-teacher", kind: "room", from: "teacher", to: "team-room" },
					]
				: []),
		],
	};
}

interface MockCommandOptions {
	readonly result?: unknown;
	readonly receiptError?: ClientError;
	readonly commandError?: unknown;
}

function mockCommandClient(options: MockCommandOptions = {}) {
	const calls: Array<{ readonly name: string; readonly input: unknown }> = [];
	const requestId = "cmd-test-1";
	const client = {
		async command(name: string, input: unknown) {
			calls.push({ name, input });
			if (options.commandError !== undefined) throw options.commandError;
			return {
				requestId,
				commandName: name,
				status: "local_pending",
				idempotencyKey: "idem-test",
				issuedAt: t0,
			};
		},
		subscribe(_scope: unknown, _listener: (event: ClientEvent) => void) {
			return () => {};
		},
		getState() {
			if (options.receiptError !== undefined) {
				return {
					commands: {
						[requestId]: {
							requestId,
							commandName: "team.worker.spawn",
							status: "failed",
							error: options.receiptError,
							observedAt: t0,
						},
					},
				};
			}
			if (options.result === undefined) return { commands: {} };
			return {
				commands: {
					[requestId]: {
						requestId,
						commandName: "team.worker.spawn",
						status: "completed",
						result: options.result,
						observedAt: t0,
					},
				},
			};
		},
	};
	return { client: client as unknown as PagesClient, calls };
}

describe("Team worker spawn payload and validation", () => {
	test("builds the exact team.worker.spawn payload including lifecycle, model and thinking", () => {
		expect(
			teamWorkerSpawnInput(
				{
					role: " Teacher ",
					lifecycle: "resident",
					persona: "teacher",
					name: "Prof",
					model: "strong-model",
					thinking: "high",
					prompt: "Answer Team questions.",
				},
				{ workspaceId: ws, sessionId: session },
			),
		).toEqual({
			role: "teacher",
			lifecycle: "resident",
			persona: "teacher",
			name: "Prof",
			model: "strong-model",
			thinking: "high",
			prompt: "Answer Team questions.",
			workspaceId: ws,
			sessionId: session,
		});
	});

	test("omits blank optional fields and default lifecycle", () => {
		expect(
			teamWorkerSpawnInput({
				role: "Reviewer",
				lifecycle: "",
				persona: " ",
				name: "",
				model: " ",
				thinking: "",
				prompt: " ",
			}),
		).toEqual({ role: "reviewer" });
	});

	test("teacher quick action uses role teacher, persona teacher and resident lifecycle", () => {
		expect(TEAM_TEACHER_PRESET).toEqual({
			role: "teacher",
			persona: "teacher",
			lifecycle: "resident",
		});
		expect(teamTeacherSpawnInput({ workspaceId: ws, sessionId: session })).toEqual({
			role: "teacher",
			persona: "teacher",
			lifecycle: "resident",
			workspaceId: ws,
			sessionId: session,
		});
	});

	test("validates role slug, persona, name, model and thinking before sending", () => {
		expect(validateTeamSpawnValues({ role: "teacher" })).toEqual({ ok: true });
		expect(validateTeamSpawnValues({ role: " " })).toMatchObject({
			ok: false,
			errorKey: "teamWorker.error.roleRequired",
		});
		expect(validateTeamSpawnValues({ role: "Bad Role!" })).toMatchObject({
			ok: false,
			errorKey: "teamWorker.error.roleInvalid",
		});
		expect(validateTeamSpawnValues({ role: "teacher", persona: "Bad Persona" })).toMatchObject({
			ok: false,
			errorKey: "teamWorker.error.personaInvalid",
		});
		expect(validateTeamSpawnValues({ role: "teacher", name: "x".repeat(49) })).toMatchObject({
			ok: false,
			errorKey: "teamWorker.error.nameTooLong",
		});
		expect(validateTeamSpawnValues({ role: "teacher", model: "line\nbreak" })).toMatchObject({
			ok: false,
			errorKey: "teamWorker.error.modelInvalid",
		});
		expect(validateTeamSpawnValues({ role: "teacher", thinking: "extreme" })).toMatchObject({
			ok: false,
			errorKey: "teamWorker.error.thinkingInvalid",
		});
		for (const level of TEAM_THINKING_LEVELS) {
			expect(validateTeamSpawnValues({ role: "teacher", thinking: level })).toEqual({ ok: true });
		}
		const invalid = validateTeamSpawnValues({ role: "" });
		expect(invalid.ok).toBe(false);
		if (!invalid.ok) {
			expect(teamSpawnValidationMessage(key => key, invalid)).toBe("teamWorker.error.roleRequired");
		}
	});
});

describe("Team worker configure payload and validation", () => {
	test("builds team.worker.configure with workerId, model, thinking and context", () => {
		expect(
			teamWorkerConfigureInput(
				"teacher-1",
				{ model: "stronger-model", thinking: "xhigh" },
				{ workspaceId: ws, sessionId: session },
			),
		).toEqual({
			workerId: "teacher-1",
			model: "stronger-model",
			thinking: "xhigh",
			workspaceId: ws,
			sessionId: session,
		});
		expect(teamWorkerConfigureInput("teacher-1", { model: " ", thinking: "low" })).toEqual({
			workerId: "teacher-1",
			thinking: "low",
		});
	});

	test("requires model or thinking and rejects unsupported thinking levels", () => {
		expect(validateTeamWorkerConfigureValues({})).toMatchObject({
			ok: false,
			errorKey: "teamWorker.error.configureRequired",
		});
		expect(validateTeamWorkerConfigureValues({ model: " ", thinking: "" })).toMatchObject({
			ok: false,
			errorKey: "teamWorker.error.configureRequired",
		});
		expect(validateTeamWorkerConfigureValues({ model: "bad\nmodel" })).toMatchObject({
			ok: false,
			errorKey: "teamWorker.error.modelInvalid",
		});
		expect(validateTeamWorkerConfigureValues({ thinking: "extreme" })).toMatchObject({
			ok: false,
			errorKey: "teamWorker.error.thinkingInvalid",
		});
		expect(validateTeamWorkerConfigureValues({ model: "strong-model" })).toEqual({ ok: true });
		expect(validateTeamWorkerConfigureValues({ thinking: "high" })).toEqual({ ok: true });
		const invalid = validateTeamWorkerConfigureValues({});
		if (!invalid.ok) {
			expect(teamConfigureValidationMessage(key => key, invalid)).toBe(
				"teamWorker.error.configureRequired",
			);
		}
	});
});

describe("Team worker command execution and errors", () => {
	test("spawnTeamWorker calls team.worker.spawn and resolves the Host receipt result", async () => {
		const result: TeamWorkerSpawnResult = {
			workerId: "teacher-1",
			jobId: "job-1",
			role: "teacher",
			cli: "good",
			lifecycle: "resident",
			personaId: "teacher",
			model: "strong-model",
			thinking: "high",
		};
		const { client, calls } = mockCommandClient({ result });
		const input = teamWorkerSpawnInput(
			{ role: "teacher", lifecycle: "resident", persona: "teacher", model: "strong-model", thinking: "high" },
			{ workspaceId: ws, sessionId: session },
		);
		await expect(spawnTeamWorker(client, input)).resolves.toEqual(result);
		expect(calls).toEqual([{ name: "team.worker.spawn", input }]);
	});

	test("configureTeamWorker calls team.worker.configure and reports persisted/live effect", async () => {
		const result: TeamWorkerConfigureResult = {
			workerId: "teacher-1",
			model: "stronger-model",
			thinking: "xhigh",
			liveUpdated: true,
		};
		const { client, calls } = mockCommandClient({ result });
		const input = teamWorkerConfigureInput(
			"teacher-1",
			{ model: "stronger-model", thinking: "xhigh" },
			{ workspaceId: ws, sessionId: session },
		);
		await expect(configureTeamWorker(client, input)).resolves.toEqual(result);
		expect(calls).toEqual([{ name: "team.worker.configure", input }]);
	});

	test("propagates rejected commands and failed receipts with honest Host messages", async () => {
		const input = teamTeacherSpawnInput({ workspaceId: ws, sessionId: session });
		const rejected = new Error("team.worker.spawn: Team mode is not active on the owner session");
		const rejectedClient = mockCommandClient({ commandError: rejected });
		await expect(spawnTeamWorker(rejectedClient.client, input)).rejects.toThrow(
			"Team mode is not active on the owner session",
		);
		const receiptError: ClientError = {
			code: "INVALID_INPUT",
			message: "team.worker.configure: worker is not a first-level Team worker",
		};
		const failedClient = mockCommandClient({ receiptError });
		let caught: unknown;
		try {
			await configureTeamWorker(
				failedClient.client,
				teamWorkerConfigureInput("nested-1", { thinking: "high" }),
			);
		} catch (cause) {
			caught = cause;
		}
		expect(hostErrorMessage(caught, "fallback")).toBe(
			"team.worker.configure: worker is not a first-level Team worker",
		);
	});
});

describe("Team Home immediate roster refresh", () => {
	test("invalidating the graph source forces a full read and exposes a newly spawned teacher", async () => {
		const main = agentNode({});
		const worker = workerNode({
			nodeId: "worker",
			agentId: "worker-1" as never,
			displayName: "Worker",
			worker: { role: "ui", generation: 1, lifecycle: "resident", cli: "fast", model: "model-a" },
		});
		const teacher = workerNode({});
		let version = "v1";
		let nodes: readonly TeamAgentNode[] = [main, worker];
		const calls: Array<{ readonly sinceVersion?: string }> = [];
		const client = {
			async query(_name: "team.graph.get", input: { readonly sinceVersion?: string }) {
				calls.push(input);
				if (input.sinceVersion === version) {
					return {
						generatedAt: t0,
						version,
						unchanged: true,
						nodes: [],
						edges: [],
						clusters: [],
						gaps: [],
					} satisfies TeamGraphReadModel;
				}
				return graph(version, nodes);
			},
		} as unknown as PagesClient;
		const source = new TeamHomeGraphSource(client);
		const first = await source.load();
		expect(calls[0]).toEqual({});
		expect(buildTeamHomeRoster(first).directWorkers.map(node => node.agentId)).toEqual(["worker-1"]);

		const cached = await source.load();
		expect(calls[1]).toEqual({ sinceVersion: "v1" });
		expect(cached.unchanged).toBe(true);

		// The Host adds a teacher and changes the graph version token.
		version = "v2";
		nodes = [main, worker, teacher];
		const polled = await source.load();
		expect(calls[2]).toEqual({ sinceVersion: "v1" });
		expect(buildTeamHomeRoster(polled).directWorkers.map(node => node.agentId)).toEqual([
			"teacher-1",
			"worker-1",
		]);
		expect(teamHomeRoomMembers(polled, teamHomeTeamRoom(polled)!).map(node => node.agentId)).toContain(
			"teacher-1",
		);

		// Spawn/configure calls refresh(): dropping the cached version must query the full graph immediately.
		source.invalidate();
		const refreshed = await source.load();
		expect(calls[3]).toEqual({});
		expect(buildTeamHomeRoster(refreshed).directWorkers.map(node => node.agentId)).toEqual([
			"teacher-1",
			"worker-1",
		]);
	});
});

describe("Team worker control markup", () => {
	test("renders teacher, resident, model, thinking and persona badges", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(<WorkerBadges agent={workerNode()} />);
		expect(markup).toContain("team-home-badge teacher");
		expect(markup).toContain(">Teacher<");
		expect(markup).toContain(">Resident<");
		expect(markup).toContain("Model strong-model");
		expect(markup).toContain("Thinking high");
		expect(markup).toContain("Persona teacher");
	});

	test("renders an accessible first-level worker creation form with lifecycle/model/thinking fields", () => {
		setLocale("en");
		const { client } = mockCommandClient();
		const markup = renderToStaticMarkup(
			<TeamSpawnWorkerPanel
				client={client}
				context={{ workspaceId: ws, sessionId: session }}
				onSpawned={() => undefined}
				onClose={() => undefined}
			/>,
		);
		expect(markup).toContain("Create a first-level worker");
		expect(markup).toContain("Use teacher preset");
		expect(markup).toContain('value="resident"');
		expect(markup).toContain('value="ephemeral"');
		expect(markup).toContain("model selector");
		expect(markup).toContain(">high<");
		expect(markup).toContain(">xhigh<");
		expect(markup).toContain("Create worker");
		expect(markup).toContain("<form");
	});

	test("renders owner model/thinking controls only on the selected worker panel", () => {
		setLocale("en");
		const { client } = mockCommandClient();
		const markup = renderToStaticMarkup(
			<TeamWorkerConfigurePanel
				client={client}
				worker={workerNode()}
				context={{ workspaceId: ws, sessionId: session }}
				onConfigured={() => undefined}
			/>,
		);
		expect(markup).toContain("Worker model &amp; thinking");
		expect(markup).toContain("strong-model");
		expect(markup).toContain("teacher");
		expect(markup).toContain(">Apply<");
		expect(markup).toContain('value="high" selected=""');
	});

	test("Team Home header exposes New worker and Create teacher actions", () => {
		setLocale("en");
		const { client } = mockCommandClient();
		const markup = renderToStaticMarkup(<TeamHomePage client={client} />);
		expect(markup).toContain("New worker");
		expect(markup).toContain("Create teacher");
		expect(markup).toContain('aria-controls="team-home-worker-creator"');
		expect(markup).toContain('aria-expanded="false"');
	});
});
