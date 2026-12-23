/**
 * Session-tier approval grants are per conversation and die with the session:
 * disposing one session evicts only its own tier, and resuming the same session
 * id starts with no stale session-tier grants while global grants persist.
 */
import { afterEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { createMockModel } from "@linxiraos/pi-ai/providers/mock";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import type { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { approvalGrantKey, getApprovalGrants } from "@linxiraos/zeta/tools/approval-cache";
import { TempDir } from "@linxiraos/pi-utils";
import { createInMemoryAuthStorage } from "../helpers/agent-session-setup";

describe("approval-cache session tier lifecycle", () => {
	let tempDir: TempDir | undefined;
	let authStorage: AuthStorage | undefined;
	const sessions: AgentSession[] = [];

	function createSession(manager: SessionManager, agentDir: string): AgentSession {
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("expected bundled model");
		const mock = createMockModel({ handler: () => ({ content: ["ok"] }) });
		const agent = new Agent({
			getApiKey: () => "test-key",
			initialState: { model, systemPrompt: ["test"], tools: [] },
			streamFn: mock.stream,
		});
		const session = new AgentSession({
			agent,
			sessionManager: manager,
			settings: Settings.isolated(),
			modelRegistry: new ModelRegistry(authStorage!, path.join(tempDir!.path(), "models.yml")),
			approvalCacheDir: agentDir,
			agentId: "Main",
		});
		sessions.push(session);
		return session;
	}

	afterEach(async () => {
		for (const session of sessions.splice(0)) {
			try {
				await session.dispose();
			} catch {
				// Already disposed in the test body.
			}
		}
		authStorage?.close();
		authStorage = undefined;
		tempDir?.removeSync();
		tempDir = undefined;
	});

	test("evicts only the disposed session's tier and starts a same-id resume clean", async () => {
		tempDir = TempDir.createSync("@omp-approval-session-dispose-");
		authStorage = createInMemoryAuthStorage();
		authStorage.keys.setRuntime("anthropic", "test-key");
		const agentDir = path.join(tempDir.path(), "agent");

		const managerA = SessionManager.create(tempDir.path(), tempDir.path());
		await managerA.ensureOnDisk();
		const sessionFile = managerA.getSessionFile();
		if (!sessionFile) throw new Error("expected a persisted session path");
		const idA = managerA.getSessionId();
		const sessionA = createSession(managerA, agentDir);

		const managerB = SessionManager.inMemory(tempDir.path());
		const idB = managerB.getSessionId();
		expect(idB).not.toBe(idA);
		const sessionB = createSession(managerB, agentDir);

		const sessionKeyA = approvalGrantKey("read", "/session-a");
		const sessionKeyB = approvalGrantKey("read", "/session-b");
		const globalKey = approvalGrantKey("read", "/global");
		getApprovalGrants(agentDir, idA).record(sessionKeyA, "read", "session");
		getApprovalGrants(agentDir, idB).record(sessionKeyB, "read", "session");
		getApprovalGrants(agentDir, idA).record(globalKey, "read", "global");

		expect([...sessionA.getApprovalGrants().present([sessionKeyA, sessionKeyB, globalKey])].sort()).toEqual(
			[sessionKeyA, globalKey].sort(),
		);
		expect([...sessionB.getApprovalGrants().present([sessionKeyA, sessionKeyB, globalKey])].sort()).toEqual(
			[sessionKeyB, globalKey].sort(),
		);

		await sessionA.dispose();

		// Disposed session's in-memory tier is gone; the other session and global tier survive.
		expect(getApprovalGrants(agentDir, idA).present([sessionKeyA, globalKey]).has(sessionKeyA)).toBe(false);
		expect(getApprovalGrants(agentDir, idB).present([sessionKeyB]).has(sessionKeyB)).toBe(true);
		expect(sessionB.getApprovalGrants().present([sessionKeyB, globalKey]).size).toBe(2);

		// Same-id resume: session-tier approvals are explicitly not restored; global grants still apply.
		const reopenedManager = await SessionManager.open(sessionFile);
		expect(reopenedManager.getSessionId()).toBe(idA);
		const resumed = createSession(reopenedManager, agentDir);
		const resumedGrants = resumed.getApprovalGrants();
		expect(resumedGrants.present([sessionKeyA]).size).toBe(0);
		expect(resumedGrants.present([globalKey]).size).toBe(1);

		await resumed.dispose();
		await sessionB.dispose();
	});
});
