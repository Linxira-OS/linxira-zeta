import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { collectBackendDoctor } from "@linxiraos/zeta/backend/doctor";

describe("backend doctor report", () => {
	it("reports hosts, roots, replicas and the models.yml timestamp without starting a backend", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-backend-doctor-"));
		try {
			const config = path.join(root, "config");
			const sessions = path.join(root, "sessions");
			const agent = path.join(root, "agent");
			fs.mkdirSync(path.join(config, "backend"), { recursive: true });
			fs.mkdirSync(sessions);
			fs.mkdirSync(agent);
			fs.writeFileSync(path.join(agent, "models.yml"), "providers: {}\n");
			fs.writeFileSync(path.join(config, "backend", "a-b.jsonl"), "{}\n");

			const report = await collectBackendDoctor({
				pruned: 2,
				configRoot: config,
				sessionsRoot: sessions,
				agentDir: agent,
				daemon: {
					running: false,
					stale: true,
					pid: 9,
					cliVersion: "1.5.28",
					webUrl: null,
					gatewayUrl: null,
				} as never,
				live: [
					{
						identity: {
							app: "zeta",
							version: "1.5.27",
							pid: 41,
							startedAt: "2026-12-13T00:00:00.000Z",
							webUrl: "http://127.0.0.1:43141",
							gatewayUrl: "http://127.0.0.1:43143",
						},
						baseUrl: "http://127.0.0.1:43143",
						own: false,
					},
				],
			});

			expect(report.hostCount).toBe(1);
			expect(report.live[0]).toMatchObject({ pid: 41, version: "1.5.27" });
			expect(report.replicas).toEqual(["a-b.jsonl"]);
			expect(report.roots.modelsMtimeMs).toBeGreaterThan(0);
			expect(report.staleRemoved).toBe(2);
			expect(report.modelsChangedAfterStart).toBe(true);
			expect(report.daemon).toMatchObject({ stale: true, pid: 9 });
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
