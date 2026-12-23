import { describe, expect, it } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";
import { registerPersistedSubagents } from "@linxiraos/zeta/registry/persisted-agents";
import { CURRENT_SESSION_VERSION } from "@linxiraos/zeta/session/session-entries";

function sessionHeader(id: string): string {
	return JSON.stringify({
		type: "session",
		version: CURRENT_SESSION_VERSION,
		id,
		timestamp: "2026-08-13T17:14:48.125Z",
		cwd: "/tmp",
	});
}

function sessionInit(id: string): string {
	return JSON.stringify({
		type: "session_init",
		id,
		parentId: null,
		timestamp: "2026-08-13T17:14:49.000Z",
		systemPrompt: "review",
		task: "review the diff",
		tools: ["read"],
	});
}

function completeTranscript(id: string): string {
	return `${sessionHeader(id)}\n${sessionInit(`${id}-init`)}\n`;
}

describe("registerPersistedSubagents orphan trees", () => {
	it("skips descendants when the parent transcript is a mid-spawn stub", async () => {
		using tempDir = TempDir.createSync("@omp-orphan-stub-");
		const dir = tempDir.path();
		await Bun.write(path.join(dir, "main.jsonl"), `${sessionHeader("main")}\n`);
		// Parent only has the SessionManager header (not parkable), but a child
		// directory with a complete transcript exists below it.
		await Bun.write(path.join(dir, "main", "Child.jsonl"), `${sessionHeader("child")}\n`);
		await Bun.write(path.join(dir, "main", "Child", "Grandchild.jsonl"), completeTranscript("grandchild"));

		const registry = new AgentRegistry();
		await registerPersistedSubagents(registry, path.join(dir, "main.jsonl"));

		expect(registry.get("Child")).toBeUndefined();
		expect(registry.get("Grandchild")).toBeUndefined();
	});

	it("skips descendants when the parent transcript is missing", async () => {
		using tempDir = TempDir.createSync("@omp-orphan-missing-");
		const dir = tempDir.path();
		await Bun.write(path.join(dir, "main.jsonl"), `${sessionHeader("main")}\n`);
		await Bun.write(path.join(dir, "main", "Missing", "Grandchild.jsonl"), completeTranscript("grandchild"));

		const registry = new AgentRegistry();
		await registerPersistedSubagents(registry, path.join(dir, "main.jsonl"));

		expect(registry.get("Grandchild")).toBeUndefined();
	});

	it("marks descendants of an aborted (tombstoned) parent aborted", async () => {
		using tempDir = TempDir.createSync("@omp-orphan-aborted-");
		const dir = tempDir.path();
		await Bun.write(path.join(dir, "main.jsonl"), `${sessionHeader("main")}\n`);
		const childFile = path.join(dir, "main", "Child.jsonl");
		await Bun.write(childFile, completeTranscript("child"));
		await Bun.write(`${childFile}.tombstone`, "");
		await Bun.write(path.join(dir, "main", "Child", "Grandchild.jsonl"), completeTranscript("grandchild"));

		const registry = new AgentRegistry();
		await registerPersistedSubagents(registry, path.join(dir, "main.jsonl"));

		expect(registry.get("Child")?.status).toBe("aborted");
		const grandchild = registry.get("Grandchild");
		expect(grandchild?.status).toBe("aborted");
		expect(grandchild?.parentId).toBe("Child");
	});

	it("does not attach descendants to a same-id parent ref from another transcript tree", async () => {
		using tempDir = TempDir.createSync("@omp-orphan-foreign-");
		const dir = tempDir.path();
		await Bun.write(path.join(dir, "main.jsonl"), `${sessionHeader("main")}\n`);
		await Bun.write(path.join(dir, "main", "Child.jsonl"), completeTranscript("child"));
		await Bun.write(path.join(dir, "main", "Child", "Grandchild.jsonl"), completeTranscript("grandchild"));

		const registry = new AgentRegistry();
		const foreign = registry.register({
			id: "Child",
			displayName: "Child",
			kind: "sub",
			parentId: "Main",
			session: null,
			sessionFile: path.join(dir, "other-tree", "Child.jsonl"),
			status: "parked",
		});
		await registerPersistedSubagents(registry, path.join(dir, "main.jsonl"), { replaceForeignParked: false });

		expect(registry.get("Child")).toBe(foreign);
		expect(registry.get("Grandchild")).toBeUndefined();
	});
});
