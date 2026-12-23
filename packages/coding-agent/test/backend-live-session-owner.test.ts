import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { TempDir, VERSION } from "@linxiraos/pi-utils";
import type { BackendTarget } from "../src/backend/client";
import {
	formatAmbiguousLiveOwnerMessage,
	liveSessionMatchesQuery,
	resolveStartupSessionOwner,
} from "../src/backend/live-session-owner";

function target(pid: number, gatewayPort = 52000 + pid, version = VERSION): BackendTarget {
	return {
		baseUrl: `http://127.0.0.1:${gatewayPort}`,
		identity: {
			app: "zeta",
			version,
			pid,
			startedAt: new Date().toISOString(),
			webUrl: `http://127.0.0.1:${50000 + pid}`,
			statsUrl: `http://127.0.0.1:${51000 + pid}`,
			gatewayUrl: `http://127.0.0.1:${gatewayPort}`,
		},
	};
}

function fixture() {
	const temp = TempDir.createSync("@pi-live-owner-");
	const repo = temp.join("repo");
	fs.mkdirSync(repo, { recursive: true });
	const file = temp.join("session.jsonl");
	const now = new Date().toISOString();
	fs.writeFileSync(
		file,
		`${JSON.stringify({
			type: "session",
			version: 4,
			id: "seg-1",
			segmentId: "seg-1",
			conversationId: "conv-1",
			createdAt: now,
			timestamp: now,
			identityHash: "",
			cwd: repo,
		})}\n`,
		"utf8",
	);
	return { temp, repo, file };
}

function liveFetch(byPort: Record<number, Array<Record<string, unknown>>>, calls: string[] = []): typeof fetch {
	return (async (input: string | URL | Request) => {
		const url = new URL(String(input));
		calls.push(url.pathname);
		const port = Number(url.port);
		if (url.pathname === "/api/sessions/live") {
			return Response.json({ sessions: byPort[port] ?? [], draining: false });
		}
		return new Response("not found", { status: 404 });
	}) as unknown as typeof fetch;
}

describe("live session owner matching", () => {
	it("matches by canonical id, segment id, or normalized file path — never cwd alone", () => {
		expect(liveSessionMatchesQuery({ id: "conv-1", activity: "idle" }, { sessionId: "conv-1" })).toBe(true);
		expect(
			liveSessionMatchesQuery({ id: "other", segmentId: "seg-1", activity: "idle" }, { segmentId: "seg-1" }),
		).toBe(true);
		expect(
			liveSessionMatchesQuery(
				{ id: "other", sessionFile: "C:\\repo\\A.jsonl", activity: "idle" },
				{ sessionFile: "c:/repo/a.jsonl" },
			),
		).toBe(process.platform === "win32");
		expect(liveSessionMatchesQuery({ id: "other", cwd: "/repo", activity: "idle" }, { sessionId: "conv-1" })).toBe(
			false,
		);
	});

	it("attaches standalone startup to the unique same-version host that owns the session", async () => {
		const { file, repo } = fixture();
		const calls: string[] = [];
		const host = target(101);
		const result = await resolveStartupSessionOwner({
			sessionFile: file,
			sessionId: "conv-1",
			leaseProbe: () => true,
			discoverAll: async () => [host],
			fetchImpl: liveFetch(
				{ 52101: [{ id: "conv-1", sessionFile: file, segmentId: "seg-1", activity: "idle" }] },
				calls,
			),
		});
		expect(result.kind).toBe("attach");
		if (result.kind === "attach") {
			expect(result.match.target.identity.pid).toBe(101);
			expect(result.match.live.id).toBe("conv-1");
			expect(result.file).toBe(path.resolve(file));
			expect(result.conversationId).toBe("conv-1");
			expect(result.segmentId).toBe("seg-1");
		}
		expect(calls).toEqual(["/api/sessions/live"]);
		void repo;
	});

	it("matches a backend that reports only the segment id or the normalized path", async () => {
		const { file } = fixture();
		const host = target(102);
		for (const live of [
			{ id: "other", segmentId: "seg-1", activity: "idle" },
			{ id: "other", sessionFile: file.replace(/\\/g, "/"), activity: "idle" },
		]) {
			const result = await resolveStartupSessionOwner({
				sessionFile: file,
				leaseProbe: () => true,
				discoverAll: async () => [host],
				fetchImpl: liveFetch({ 52102: [live] }),
			});
			expect(result.kind).toBe("attach");
		}
	});

	it("does not probe hosts at all when the lease is free (never auto-starts)", async () => {
		const { file } = fixture();
		let discovered = 0;
		const calls: string[] = [];
		const result = await resolveStartupSessionOwner({
			sessionFile: file,
			leaseProbe: () => false,
			discoverAll: async () => {
				discovered += 1;
				return [target(103)];
			},
			fetchImpl: liveFetch({ 52103: [{ id: "conv-1", activity: "idle" }] }, calls),
		});
		expect(result.kind).toBe("local");
		expect(discovered).toBe(0);
		expect(calls).toEqual([]);
	});

	it("fails closed with owned-elsewhere when the lease is held but no owner reports live", async () => {
		const { file, repo } = fixture();
		const host = target(104);
		const held = await resolveStartupSessionOwner({
			sessionFile: file,
			leaseProbe: () => true,
			discoverAll: async () => [host],
			fetchImpl: liveFetch({
				52104: [{ id: "other", cwd: repo, sessionFile: "/tmp/other.jsonl", activity: "idle" }],
			}),
		});
		expect(held.kind).toBe("owned-elsewhere");
		if (held.kind === "owned-elsewhere") expect(held.lease).toBe(true);

		const unprobeable = await resolveStartupSessionOwner({
			sessionFile: file,
			leaseProbe: () => null,
			discoverAll: async () => [host],
			fetchImpl: liveFetch({ 52104: [] }),
		});
		expect(unprobeable.kind).toBe("owned-elsewhere");
		if (unprobeable.kind === "owned-elsewhere") expect(unprobeable.lease).toBeNull();
	});

	it("reports ambiguity listing every owning same-version host", async () => {
		const { file } = fixture();
		const first = target(105);
		const second = target(106);
		const result = await resolveStartupSessionOwner({
			sessionFile: file,
			leaseProbe: () => true,
			discoverAll: async () => [first, second, target(107, 52107, "0.0.1")],
			fetchImpl: liveFetch({
				52105: [{ id: "conv-1", activity: "idle" }],
				52106: [{ id: "conv-1", activity: "idle" }],
				52107: [{ id: "conv-1", activity: "idle" }],
			}),
		});
		expect(result.kind).toBe("ambiguous");
		if (result.kind === "ambiguous") {
			expect(result.matches.map(match => match.target.identity.pid).sort()).toEqual([105, 106]);
			const message = formatAmbiguousLiveOwnerMessage("Session conv-1", result.matches);
			expect(message).toContain("pid 105");
			expect(message).toContain("pid 106");
			expect(message).not.toContain("pid 107");
		}
	});

	it("ignores different-version hosts", async () => {
		const { file } = fixture();
		const old = target(108, 52108, "0.0.1");
		const result = await resolveStartupSessionOwner({
			sessionFile: file,
			leaseProbe: () => true,
			discoverAll: async () => [old],
			fetchImpl: liveFetch({ 52108: [{ id: "conv-1", activity: "idle" }] }),
		});
		expect(result.kind).toBe("owned-elsewhere");
	});
});
