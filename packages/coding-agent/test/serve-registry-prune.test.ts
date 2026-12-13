import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	pruneStaleServeRegistrations,
	serveInstancePath,
	writeServeRegistration,
	type ServeRegistration,
} from "@linxiraos/zeta/server/serve-registry";

function record(pid: number): ServeRegistration {
	return {
		pid,
		version: "1.5.27",
		webUrl: "http://127.0.0.1:43141",
		statsUrl: "http://127.0.0.1:43147",
		gatewayUrl: "http://127.0.0.1:43143",
		startedAt: new Date().toISOString(),
		cwd: "/repo",
	};
}

describe("stale serve registration GC", () => {
	it("removes dead pid records and keeps live and unparsable ones", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-serve-prune-"));
		try {
			const file = path.join(root, "serve.json");
			const dir = path.join(root, "serve");
			fs.mkdirSync(dir);
			writeServeRegistration(record(9001), file, dir);
			writeServeRegistration(record(9002), file, dir);
			const malformed = serveInstancePath(9003, dir);
			fs.writeFileSync(malformed, "{not json");

			const removed = pruneStaleServeRegistrations({
				file,
				dir,
				isAlive: pid => pid === 9002,
			});

			expect(removed).toBe(1);
			expect(fs.existsSync(serveInstancePath(9001, dir))).toBe(false);
			expect(fs.existsSync(serveInstancePath(9002, dir))).toBe(true);
			expect(fs.existsSync(malformed)).toBe(true);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
