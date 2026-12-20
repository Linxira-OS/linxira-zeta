/**
 * Pages history/home listing uses the gateway's `empty` flag to hide
 * header-only draft stubs while keeping titled or first-prompt 0-turn rows.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, getSessionsDir, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { WebConfig } from "@linxiraos/zeta/config/web-config";
import { closeSessionIndex } from "@linxiraos/zeta/session/session-index";
import { invalidateSessionListCache } from "../src/server/web-gateway/sessions";
import { usageOps } from "../src/server/pages-host/ops/usage";
import { assistantMsg, userMsg } from "./utilities";

let tempDir: TempDir;
let previousAgentDir: string | undefined;

function writeFixture(dir: string, options: { id: string; title?: string; messages?: "none" | "user" | "turn" }): void {
	const now = "2026-12-12T00:00:00.000Z";
	const header = {
		type: "session",
		version: 4,
		id: options.id,
		segmentId: options.id,
		conversationId: options.id,
		createdAt: now,
		timestamp: now,
		cwd: tempDir.path(),
		...(options.title ? { title: options.title } : {}),
	};
	const lines = [JSON.stringify(header)];
	if (options.messages === "user" || options.messages === "turn") {
		lines.push(
			JSON.stringify({
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: now,
				message: userMsg("first prompt only"),
			}),
		);
	}
	if (options.messages === "turn") {
		lines.push(
			JSON.stringify({
				type: "message",
				id: "a1",
				parentId: "u1",
				timestamp: now,
				message: assistantMsg("answer"),
			}),
		);
	}
	fs.writeFileSync(path.join(dir, `2026-12-12T00-00-00-000Z_${options.id}.jsonl`), `${lines.join("\n")}\n`, "utf8");
}

beforeEach(() => {
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	tempDir = TempDir.createSync("@pi-pages-history-empty-");
	setAgentDir(tempDir.join("agent"));
	WebConfig.resetShared();
	invalidateSessionListCache();
});

afterEach(() => {
	WebConfig.resetShared();
	invalidateSessionListCache();
	closeSessionIndex();
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	tempDir.removeSync();
});

describe("Pages history empty draft filtering", () => {
	it("skips header-only empty stubs but keeps titled and first-prompt 0-turn sessions", async () => {
		const bucket = path.join(getSessionsDir(), "repo");
		fs.mkdirSync(bucket, { recursive: true });
		writeFixture(bucket, { id: "empty-draft", messages: "none" });
		writeFixture(bucket, { id: "titled-zero", title: "Titled 0-turn", messages: "none" });
		writeFixture(bucket, { id: "prompt-zero", messages: "user" });
		writeFixture(bucket, { id: "real-turn", messages: "turn" });

		const handler = usageOps.queries?.["history.list"];
		if (!handler) throw new Error("history.list handler missing");
		const result = await handler({ status: "active" } as never, {} as never);
		const ids = result.entries.map(entry => String(entry.sessionId)).sort();
		expect(ids).toEqual(["prompt-zero", "real-turn", "titled-zero"]);
		expect(result.total).toBe(3);
	});
});
