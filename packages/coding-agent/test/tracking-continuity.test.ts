import { afterAll, afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Agent, type AgentTool, type AsideBoundary, type AsideMessage } from "@linxiraos/pi-agent-core";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import type { CustomMessage } from "@linxiraos/zeta/session/messages";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { TempDir } from "@linxiraos/pi-utils";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";
import { TrackingTool } from "../src/tools/tracking";
import type { ToolSession } from "../src/tools/registry";

const sharedAuthStorage = createInMemoryAuthStorage();
sharedAuthStorage.keys.setRuntime("anthropic", "test-key");
const sharedModelRegistry = new ModelRegistry(sharedAuthStorage);

afterAll(() => {
	sharedAuthStorage.close();
});

describe("AgentSession tracking continuity", () => {
	let tempDir: TempDir;
	let session: AgentSession;
	let asideProvider: ((boundary: AsideBoundary) => AsideMessage[] | Promise<AsideMessage[]>) | undefined;

	async function drainTracking(boundary: AsideBoundary): Promise<CustomMessage[]> {
		if (!asideProvider) throw new Error("aside provider was never captured");
		const entries = await asideProvider(boundary);
		const out: CustomMessage[] = [];
		for (const entry of entries) {
			const message = typeof entry === "function" ? entry() : entry;
			if (!message) continue;
			if (message.role !== "custom") continue;
			if ((message as CustomMessage).customType !== "tracking-continuity") continue;
			out.push(message as CustomMessage);
		}
		return out;
	}

	beforeEach(() => {
		tempDir = TempDir.createSync("@pi-tracking-continuity-");
		const workspace = tempDir.path();
		const trackingDir = path.join(workspace, ".zeta", "tracking");
		fs.mkdirSync(trackingDir, { recursive: true });
		fs.writeFileSync(
			path.join(trackingDir, "status.json"),
			JSON.stringify({
				phase: "implementation",
				progress: "building the tracker",
				now: "Wiring the temporal ledger",
				next: ["Finish runtime hook", "Verify tests"],
				blockers: [],
				decisions: [],
				lastUpdated: "2026-12-18T00:00:00.000Z",
			}),
		);
		fs.writeFileSync(
			path.join(trackingDir, "actions.2026-12-18.jsonl.log"),
			`${JSON.stringify({
				timestamp: "2026-12-18T00:00:01.000Z",
				action: "read tracking files",
				detail: "confirmed the baseline documents",
			})}\n`,
		);

		const sessionManager = SessionManager.inMemory(workspace);
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected built-in anthropic model to exist");
		const settings = Settings.isolated({
			"compaction.enabled": false,
			"tracking.enabled": true,
		});
		const toolSession = {
			cwd: workspace,
			hasUI: false,
			settings,
			getSessionId: () => "test-session",
		} as unknown as ToolSession;
		const trackingTool = new TrackingTool(toolSession);
		const agent = new Agent({
			initialState: {
				model,
				systemPrompt: ["Test"],
				tools: [trackingTool as unknown as AgentTool],
				messages: [],
			},
		});
		asideProvider = undefined;
		const originalSet = agent.setAsideMessageProvider.bind(agent);
		agent.setAsideMessageProvider = fn => {
			if (fn !== undefined && asideProvider === undefined) asideProvider = fn;
			originalSet(fn);
		};
		session = new AgentSession({
			agent,
			sessionManager,
			settings,
			modelRegistry: sharedModelRegistry,
		});
	});

	afterEach(async () => {
		await session.dispose();
		await tempDir.remove().catch(() => {});
	});

	it("injects the Now/Next/Past snapshot after a mid-run steering amendment", async () => {
		session.agent.state.isStreaming = true;
		await session.steer("Also keep the earlier migration work in scope.");

		const messages = await drainTracking("work");
		expect(messages).toHaveLength(1);
		expect(messages[0]?.display).toBe(false);
		const text = typeof messages[0]?.content === "string" ? messages[0].content : "";
		expect(text).toContain("Todo is the long-term checklist");
		expect(text).toContain("Now: Wiring the temporal ledger");
		expect(text).toContain("1. Finish runtime hook");
		expect(text).toContain("read tracking files");
		expect(text).toContain("Keep earlier unfinished Now/Next items in scope");
		expect(await drainTracking("work")).toEqual([]);
	});

	it("waits for the stop boundary for a queued follow-up", async () => {
		session.agent.state.isStreaming = true;
		await session.followUp("Also preserve the public API.");

		expect(await drainTracking("work")).toEqual([]);
		const messages = await drainTracking("stop");
		expect(messages).toHaveLength(1);
		expect(await drainTracking("stop")).toEqual([]);
	});
});
