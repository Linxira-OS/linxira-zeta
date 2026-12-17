import { afterAll, describe, expect, it } from "bun:test";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { TempDir } from "@linxiraos/pi-utils";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";

const M4 = {
	name: "MiniMax-M4-remote-test",
	tool_call: true,
	reasoning: true,
	reasoning_options: [{ type: "effort", values: ["low", "medium", "high", "xhigh", "max"] }],
	modalities: { input: ["text", "image"], output: ["text"] },
	limit: { context: 1_000_000, output: 262_144 },
	cost: { input: 0.8, output: 3.1, cache_read: 0.05, cache_write: 0 },
};

const PAYLOAD = { minimax: { models: { "MiniMax-M4-remote-test": M4 } } };

describe("dynamic model catalog", () => {
	const dirs: TempDir[] = [];
	const auths: ReturnType<typeof createInMemoryAuthStorage>[] = [];
	afterAll(() => {
		for (const auth of auths) auth.close();
		for (const dir of dirs) dir.removeSync?.();
	});

	it("adds a provider model from a configured catalog mirror", async () => {
		const dir = TempDir.createSync("@zeta-model-catalog-dynamic-");
		const auth = createInMemoryAuthStorage();
		dirs.push(dir);
		auths.push(auth);
		const requested: string[] = [];
		const fetch = async (input: string | URL | Request) => {
			requested.push(String(input));
			return new Response(JSON.stringify(PAYLOAD), { status: 200, headers: { "content-type": "application/json" } });
		};
		const settings = Settings.isolated({
			"models.catalog.mode": "auto",
			"models.catalog.url": "https://mirror.example/catalog.json",
			"models.catalog.timeoutMs": 1000,
		});
		const registry = new ModelRegistry(auth, dir.join("models.yml"), {
			cacheDbPath: dir.join("models.db"),
			fetch,
			settings,
		});
		await registry.refreshProvider("minimax", "online");
		const m4 = registry.getAll().find(model => model.provider === "minimax" && model.id === "MiniMax-M4-remote-test");
		expect(m4?.cost.input).toBe(0.8);
		expect(m4?.contextWindow).toBe(1_000_000);
		expect(requested.some(url => url === "https://mirror.example/catalog.json")).toBe(true);
	});

	it("does not fetch the remote catalog in bundled mode", async () => {
		const dir = TempDir.createSync("@zeta-model-catalog-bundled-");
		const auth = createInMemoryAuthStorage();
		dirs.push(dir);
		auths.push(auth);
		let calls = 0;
		const fetch = async () => {
			calls++;
			return new Response(JSON.stringify(PAYLOAD), { status: 200 });
		};
		const settings = Settings.isolated({ "models.catalog.mode": "bundled" });
		const registry = new ModelRegistry(auth, dir.join("models.yml"), {
			cacheDbPath: dir.join("models.db"),
			fetch,
			settings,
		});
		await registry.refreshProvider("minimax", "online");
		expect(calls).toBe(0);
		expect(registry.getAll().some(model => model.id === "MiniMax-M4-remote-test")).toBe(false);
	});

	it("bundled mode ignores remote rows cached by auto mode", async () => {
		const dir = TempDir.createSync("@zeta-model-catalog-mode-");
		const auth = createInMemoryAuthStorage();
		dirs.push(dir);
		auths.push(auth);
		let calls = 0;
		const fetch = async () => {
			calls++;
			return new Response(JSON.stringify(PAYLOAD), { status: 200 });
		};
		const auto = new ModelRegistry(auth, dir.join("models.yml"), {
			cacheDbPath: dir.join("models.db"),
			fetch,
			settings: Settings.isolated({ "models.catalog.mode": "auto" }),
		});
		await auto.refreshProvider("minimax", "online");
		expect(auto.getAll().some(model => model.id === "MiniMax-M4-remote-test")).toBe(true);
		const bundled = new ModelRegistry(auth, dir.join("models.yml"), {
			cacheDbPath: dir.join("models.db"),
			fetch,
			settings: Settings.isolated({ "models.catalog.mode": "bundled" }),
		});
		await bundled.refreshProvider("minimax", "online");
		expect(calls).toBe(1);
		expect(bundled.getAll().some(model => model.id === "MiniMax-M4-remote-test")).toBe(false);
	});
});
