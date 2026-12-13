/**
 * Attach-mode Agent Hub lifecycle: mirrored backend rows must appear, remain
 * inspectable after they turn idle, and disappear only when the backend
 * removes them. The hub scopes by the backend's canonical transcript, not the
 * local replica path.
 */
import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Settings } from "@linxiraos/zeta/config/settings";
import { IrcBus } from "@linxiraos/zeta/irc/bus";
import { createAgentHubRuntime } from "@linxiraos/zeta/modes/agent-hub-runtime";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";
import { mountAgentHub, type MountedHub } from "./helpers/agent-hub";

async function waitForText(hub: MountedHub, text: string): Promise<void> {
	for (let attempt = 0; attempt < 100; attempt++) {
		if (hub.text().includes(text)) return;
		await Bun.sleep(5);
	}
	throw new Error(`Agent Hub never showed ${text}`);
}

async function waitForMissingText(hub: MountedHub, text: string): Promise<void> {
	for (let attempt = 0; attempt < 100; attempt++) {
		if (!hub.text().includes(text)) return;
		await Bun.sleep(5);
	}
	throw new Error(`Agent Hub never dropped ${text}`);
}

describe("attached Agent Hub lifecycle", () => {
	let dir: string | undefined;
	const hubs: MountedHub[] = [];

	afterEach(async () => {
		for (const hub of hubs.splice(0)) hub.dispose();
		AgentRegistry.resetGlobalForTests();
		if (dir) await fs.rm(dir, { recursive: true, force: true });
		dir = undefined;
	});

	it("shows a mirrored running row, keeps it after it turns idle, and drops it on removal", async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-attach-hub-"));
		const root = path.join(dir, "backend.jsonl");
		await Bun.write(root, "");
		const registry = new AgentRegistry();
		registry.register({
			id: "Worker",
			displayName: "Worker",
			kind: "sub",
			session: null,
			status: "running",
			sessionFile: path.join(dir, "backend", "Worker.jsonl"),
		});
		const hub = mountAgentHub({
			...createAgentHubRuntime({ registry, settings: Settings.isolated(), sessionFile: root }),
			irc: new IrcBus(registry),
			sessionFile: root,
		});
		hubs.push(hub);
		await hub.handle.persistedReady;
		expect(hub.text()).toContain("Worker");

		registry.setStatus("Worker", "idle");
		await waitForText(hub, "idle");
		expect(hub.text()).toContain("Worker");

		registry.unregister("Worker");
		await waitForMissingText(hub, "Worker");
	});
});
