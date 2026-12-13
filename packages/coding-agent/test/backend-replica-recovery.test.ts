import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { recoverBackendReplicas } from "@linxiraos/zeta/session/backend-replica-recovery";

const BACKEND_ID = "019b0000-0000-7000-8000-000000000001";
const REPLICA_ID = "019b0000-0000-7000-8000-000000000002";

describe("backend replica recovery", () => {
	it("imports a stopped backend's replica once and keeps the backend session id", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-replica-recovery-"));
		try {
			const replicaDir = path.join(root, "backend");
			const sessionsRoot = path.join(root, "sessions");
			fs.mkdirSync(replicaDir);
			fs.mkdirSync(sessionsRoot);
			const cwd = path.join(root, "repo");
			fs.mkdirSync(cwd);
			fs.writeFileSync(
				path.join(replicaDir, `${BACKEND_ID}-${REPLICA_ID}.jsonl`),
				[
					JSON.stringify({ type: "session", id: REPLICA_ID, cwd, timestamp: "2026-12-13T00:00:00.000Z" }),
					JSON.stringify({
						type: "message",
						id: "message-1",
						timestamp: "2026-12-13T00:00:01.000Z",
						message: { role: "user", content: "hello" },
					}),
					"",
				].join("\n"),
			);

			const first = await recoverBackendReplicas({ replicaDir, sessionsRoot });
			expect(first).toMatchObject({ imported: 1, failed: 0 });
			const files: string[] = [];
			const walk = (dir: string) => {
				for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
					const target = path.join(dir, entry.name);
					if (entry.isDirectory()) walk(target);
					else files.push(target);
				}
			};
			walk(sessionsRoot);
			expect(files).toHaveLength(1);
			expect(path.basename(files[0]!)).toContain(BACKEND_ID);
			const header = JSON.parse(fs.readFileSync(files[0]!, "utf8").split("\n")[0]!);
			expect(header.id).toBe(BACKEND_ID);

			const second = await recoverBackendReplicas({ replicaDir, sessionsRoot });
			expect(second.imported + second.updated).toBe(0);
			expect(second.skipped).toBe(1);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
