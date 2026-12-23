/**
 * Gateway session ownership contracts:
 * - canonical id + historical segment alias coalesce onto one live wrapper,
 *   one manager, and one file (never an `open-elsewhere` sibling);
 * - externally-owned rename/archive return 409 and leave the file untouched;
 * - alias requests resolve to the same canonical session;
 * - lease probe permission errors fail closed on server mutation paths.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { resetMemoryForTests } from "@linxiraos/pi-mnemopi";
import { WebConfig } from "@linxiraos/zeta/config/web-config";
import { AgentStorage } from "@linxiraos/zeta/session/agent-storage";
import { closeSessionIndex } from "@linxiraos/zeta/session/session-index";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { SessionOwnedElsewhereError, sessions, startRpcSession } from "../src/server/web-gateway/agents";
import { handleArchiveSession } from "../src/server/web-gateway/archive";
import {
	handleDeleteSession,
	handleGetSession,
	handleRenameSession,
	invalidateSessionListCache,
	listAllSessionsWeb,
} from "../src/server/web-gateway/sessions";
import { isSessionLeaseHeld } from "@linxiraos/zeta/session/session-storage";
import { __resetSessionDeletionTombstonesForTests } from "../src/server/web-gateway/session-tombstones";
import { userMsg } from "./utilities";

const SESSION_STORAGE_MODULE = path.join(import.meta.dir, "../src/session/session-storage.ts");

let tempDir: TempDir;
let cwd: string;
let previousAgentDir: string | undefined;
let previousTrashDir: string | undefined;
let previousApiKey: string | undefined;
const cleanups: Array<() => Promise<void> | void> = [];

function disposeOf(fn: () => Promise<void> | void): void {
	cleanups.push(fn);
}

function writeSessionFixture(
	file: string,
	options: {
		segmentId: string;
		conversationId?: string;
		cwd: string;
		title?: string;
		messages?: boolean;
	},
): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const now = new Date().toISOString();
	const header = {
		type: "session" as const,
		version: 4,
		id: options.segmentId,
		segmentId: options.segmentId,
		...(options.conversationId ? { conversationId: options.conversationId } : {}),
		createdAt: now,
		timestamp: now,
		cwd: options.cwd,
		...(options.title ? { title: options.title } : {}),
	};
	const lines = [JSON.stringify(header)];
	if (options.messages) {
		lines.push(
			JSON.stringify({
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: now,
				message: userMsg("hello"),
			}),
		);
	}
	fs.writeFileSync(file, `${lines.join("\n")}\n`, "utf8");
}

function jsonlFilesUnder(dir: string): string[] {
	if (!fs.existsSync(dir)) return [];
	return fs
		.readdirSync(dir)
		.filter(name => name.endsWith(".jsonl"))
		.map(name => path.join(dir, name))
		.sort();
}

function responseCode(value: unknown): string | undefined {
	if (value && typeof value === "object" && "code" in value && typeof value.code === "string") {
		return value.code;
	}
	return undefined;
}

async function spawnLeaseOwner(sessionId: string, sessionFile: string) {
	const script = path.join(tempDir.path(), "lease-owner.ts");
	await Bun.write(
		script,
		[
			`import { FileSessionStorage } from ${JSON.stringify(SESSION_STORAGE_MODULE)};`,
			"const release = new FileSessionStorage().claimSession(process.argv[2], process.argv[3], { failClosed: true });",
			'process.stdout.write(release ? "claimed\\n" : "refused\\n");',
			"for await (const _ of console) {}",
		].join("\n"),
	);
	const child = Bun.spawn([process.execPath, script, sessionId, sessionFile], {
		stdin: "pipe",
		stdout: "pipe",
		stderr: "pipe",
		env: process.env,
	});
	const reader = child.stdout.getReader();
	const { value } = await reader.read();
	reader.releaseLock();
	expect(new TextDecoder().decode(value).trim()).toBe("claimed");
	return child;
}

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-gw-ownership-");
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	previousTrashDir = process.env.ZETA_TRASH_DIR;
	previousApiKey = process.env.ANTHROPIC_API_KEY;
	setAgentDir(tempDir.join("agent"));
	process.env.ZETA_TRASH_DIR = tempDir.join("trash");
	process.env.ANTHROPIC_API_KEY = "test-key";
	cwd = tempDir.join("repo");
	fs.mkdirSync(cwd, { recursive: true });
	invalidateSessionListCache();
	__resetSessionDeletionTombstonesForTests();
	WebConfig.resetShared();
});

afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) {
		await cleanup();
	}
	const registered = Array.from(sessions.entries());
	for (const [key, wrapper] of registered) {
		sessions.delete(key);
		if (wrapper?.isAlive()) await wrapper.destroy().catch(() => undefined);
	}
	invalidateSessionListCache();
	__resetSessionDeletionTombstonesForTests();
	WebConfig.resetShared();
	closeSessionIndex();
	AgentStorage.close();
	resetMemoryForTests();
	if (previousApiKey === undefined) delete process.env.ANTHROPIC_API_KEY;
	else process.env.ANTHROPIC_API_KEY = previousApiKey;
	if (previousTrashDir === undefined) delete process.env.ZETA_TRASH_DIR;
	else process.env.ZETA_TRASH_DIR = previousTrashDir;
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	if (process.platform === "win32") {
		try {
			fs.rmSync(tempDir.path(), { recursive: true, force: true });
		} catch {
			// A background session/runtime handle can outlive dispose briefly on Windows.
		}
	} else {
		tempDir.removeSync();
	}
});

describe("gateway canonical/alias session start", () => {
	it("coalesces canonical id + segment alias starts into one wrapper, manager and file", async () => {
		const segmentId = `seg-dup-${process.pid}-${Bun.nanoseconds()}`;
		const conversationId = `conv-dup-${process.pid}-${Bun.nanoseconds()}`;
		const dir = SessionManager.getDefaultSessionDir(cwd);
		const file = path.join(dir, `2026-12-12T00-00-00-000Z_${segmentId}.jsonl`);
		writeSessionFixture(file, { segmentId, conversationId, cwd, title: "Duplicate start", messages: true });

		const [first, second] = await Promise.all([
			startRpcSession(conversationId, file, cwd, undefined, undefined, "cli"),
			startRpcSession(segmentId, file, cwd, undefined, undefined, "cli"),
		]);
		expect(first.session).toBe(second.session);
		expect(first.realSessionId).toBe(conversationId);
		expect(second.realSessionId).toBe(conversationId);
		expect(sessions.get(conversationId)).toBe(first.session);
		expect([...sessions.values()].filter(wrapper => wrapper.realSessionId === conversationId)).toHaveLength(1);
		const manager = first.session.getSession().sessionManager;
		expect(manager.getSessionFile()).toBe(file);
		expect(manager.getSegmentId()).toBe(segmentId);
		expect(isSessionLeaseHeld(segmentId)).toBe(true);
		let destroyed = false;
		disposeOf(async () => {
			if (destroyed) return;
			sessions.delete(conversationId);
			sessions.delete(segmentId);
			await first.session.destroy().catch(() => undefined);
		});

		const sequential = await startRpcSession(segmentId, file, cwd, undefined, undefined, "cli");
		expect(sequential.session).toBe(first.session);

		const notices: unknown[] = [];
		manager.onPersistenceNotice(notice => notices.push(notice));
		manager.appendMessage({ role: "user", content: "after duplicate start", timestamp: Date.now() });
		await manager.flush();
		expect(notices).toEqual([]);
		expect(jsonlFilesUnder(dir)).toEqual([file]);
		expect(fs.readFileSync(file, "utf8")).toContain("after duplicate start");
		await first.session.destroy();
		destroyed = true;
		expect(isSessionLeaseHeld(segmentId)).toBe(false);
	}, 30_000);
});

describe("gateway foreign-owned mutations", () => {
	it("returns 409 for an externally-owned rename/archive via alias and creates no sibling", async () => {
		const segmentId = `seg-owned-${process.pid}-${Bun.nanoseconds()}`;
		const conversationId = `conv-owned-${process.pid}-${Bun.nanoseconds()}`;
		const dir = SessionManager.getDefaultSessionDir(cwd);
		const file = path.join(dir, `2026-12-12T00-00-00-000Z_${segmentId}.jsonl`);
		writeSessionFixture(file, { segmentId, conversationId, cwd, title: "Owned elsewhere", messages: true });
		const before = fs.readFileSync(file, "utf8");
		await listAllSessionsWeb();

		const owner = await spawnLeaseOwner(segmentId, file);
		try {
			const renameCanonical = await handleRenameSession(
				new Request(`http://local/api/sessions/${conversationId}`, {
					method: "PATCH",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ name: "Should Not Rename" }),
				}),
				conversationId,
			);
			expect(renameCanonical.status).toBe(409);
			expect(responseCode(await renameCanonical.json())).toBe("session-owned-elsewhere");

			const renameAlias = await handleRenameSession(
				new Request(`http://local/api/sessions/${segmentId}`, {
					method: "PATCH",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ name: "Should Not Rename" }),
				}),
				segmentId,
			);
			expect(renameAlias.status).toBe(409);

			const archive = await handleArchiveSession(segmentId);
			expect(archive.status).toBe(409);
			const deleted = await handleDeleteSession(segmentId);
			expect(deleted.status).toBe(409);
			expect(fs.readFileSync(file, "utf8")).toBe(before);
			expect(jsonlFilesUnder(dir)).toEqual([file]);
		} finally {
			owner.stdin.end();
			await owner.exited;
		}

		const renamed = await handleRenameSession(
			new Request(`http://local/api/sessions/${segmentId}`, {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name: "Renamed After Release" }),
			}),
			segmentId,
		);
		expect(renamed.status).toBe(200);
		expect(jsonlFilesUnder(dir)).toEqual([file]);
		const reopened = await SessionManager.open(file, dir, undefined, { suppressBreadcrumb: true });
		try {
			expect(reopened.getSessionName()).toBe("Renamed After Release");
			expect(
				reopened.getEntries().some(entry => entry.type === "custom" && entry.customType === "session_exit"),
			).toBe(false);
		} finally {
			await reopened.close();
		}
	}, 30_000);

	it("fails closed on a lease probe permission error for server mutations", async () => {
		const segmentId = `seg-perm-${process.pid}-${Bun.nanoseconds()}`;
		const conversationId = `conv-perm-${process.pid}-${Bun.nanoseconds()}`;
		const dir = SessionManager.getDefaultSessionDir(cwd);
		const file = path.join(dir, `2026-12-12T00-00-00-000Z_${segmentId}.jsonl`);
		writeSessionFixture(file, { segmentId, conversationId, cwd, title: "Permission denied", messages: true });
		const before = fs.readFileSync(file, "utf8");
		await listAllSessionsWeb();

		const blocker = path.join(tempDir.path(), "owners-unavailable");
		fs.writeFileSync(blocker, "not a directory");
		const previousOwnersDir = process.env.PI_TEST_SESSION_OWNERS_DIR;
		process.env.PI_TEST_SESSION_OWNERS_DIR = blocker;
		try {
			const rename = await handleRenameSession(
				new Request(`http://local/api/sessions/${conversationId}`, {
					method: "PATCH",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ name: "Nope" }),
				}),
				conversationId,
			);
			expect(rename.status).toBe(409);
			expect(responseCode(await rename.json())).toBe("session-owned-elsewhere");
			expect(fs.readFileSync(file, "utf8")).toBe(before);
			expect(jsonlFilesUnder(dir)).toEqual([file]);

			await expect(startRpcSession(conversationId, file, cwd, undefined, undefined, "cli")).rejects.toBeInstanceOf(
				SessionOwnedElsewhereError,
			);
			expect(jsonlFilesUnder(dir)).toEqual([file]);
		} finally {
			if (previousOwnersDir === undefined) delete process.env.PI_TEST_SESSION_OWNERS_DIR;
			else process.env.PI_TEST_SESSION_OWNERS_DIR = previousOwnersDir;
		}

		const get = await handleGetSession(new Request(`http://local/api/sessions/${conversationId}`), conversationId);
		expect(get.status).toBe(200);
	}, 30_000);
});
