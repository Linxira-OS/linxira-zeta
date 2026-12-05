/**
 * `/api/board*` integration through the real gateway dispatcher: create, list,
 * update, move and delete all read and write the card files under the selected
 * project root. The board page calls exactly these routes.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir, __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { webGatewayFetch } from "../../src/server/web-gateway";

let directory: TempDir;
let previousAgentDir: string | undefined;

beforeEach(() => {
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	directory = TempDir.createSync("@pi-board-gateway-");
	process.env.ZETA_CODING_AGENT_DIR = path.join(directory.path(), "agent");
});

afterEach(() => {
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	directory.removeSync();
});

function call(pathname: string, init?: RequestInit): Promise<Response> {
	return webGatewayFetch(new Request(`http://127.0.0.1:43143${pathname}`, init), "127.0.0.1");
}

function json(body: unknown, method = "POST"): RequestInit {
	return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

describe("/api/board", () => {
	test("create, list, update, move and delete round-trip one card", async () => {
		const root = directory.path();
		const created = await call(
			"/api/board",
			json({
				cwd: root,
				title: "Ship the board page",
				body: "Drag and drop plus keyboard moves.",
				tags: ["ui", "board"],
				assignee: "agent",
				due: "2026-12-20",
				column: "todo",
			}),
		);
		expect(created.status).toBe(201);
		const createdBody = (await created.json()) as { cwd: string; card: { id: string; column: string } };
		expect(createdBody.cwd).toBe(path.resolve(root));
		expect(createdBody.card.column).toBe("todo");
		const id = createdBody.card.id;

		const listed = await call(`/api/board?cwd=${encodeURIComponent(root)}`);
		expect(listed.status).toBe(200);
		const listBody = (await listed.json()) as {
			cards: Array<{ id: string; title: string; tags: string[] }>;
			warnings: unknown[];
		};
		expect(listBody.cards).toHaveLength(1);
		expect(listBody.cards[0]).toMatchObject({ id, title: "Ship the board page", tags: ["ui", "board"] });
		expect(listBody.warnings).toEqual([]);

		const updated = await call(
			`/api/board/${id}`,
			json(
				{ cwd: root, title: "Ship the board page", body: "Edited", tags: ["ui"], assignee: "user", due: "" },
				"PATCH",
			),
		);
		expect(updated.status).toBe(200);
		expect(((await updated.json()) as { card: { body: string; due: string | null } }).card).toMatchObject({
			body: "Edited",
			due: null,
		});

		const moved = await call(`/api/board/${id}/move`, json({ cwd: root, column: "done" }));
		expect(moved.status).toBe(200);
		expect(((await moved.json()) as { card: { column: string } }).card.column).toBe("done");

		const deleted = await call(`/api/board/${id}?cwd=${encodeURIComponent(root)}`, { method: "DELETE" });
		expect(deleted.status).toBe(200);
		expect(await deleted.json()).toEqual({ ok: true, id });
		await expect(fs.stat(path.join(root, ".zeta", "board", `${id}.md`))).rejects.toThrow();
	});

	test("list reports unparsable card files as warnings without hiding valid cards", async () => {
		const root = directory.path();
		await call("/api/board", json({ cwd: root, title: "Good card" }));
		await fs.mkdir(path.join(root, ".zeta", "board"), { recursive: true });
		await fs.writeFile(path.join(root, ".zeta", "board", "README.md"), "not front matter\n", "utf8");

		const listed = await call(`/api/board?cwd=${encodeURIComponent(root)}`);
		const body = (await listed.json()) as {
			cards: Array<{ title: string }>;
			warnings: Array<{ file: string; reason: string }>;
		};
		expect(body.cards.map(card => card.title)).toEqual(["Good card"]);
		expect(body.warnings).toHaveLength(1);
		expect(body.warnings[0]?.file).toBe("README.md");
	});

	test("a missing card and an invalid column keep the gateway error contract", async () => {
		const root = directory.path();
		const missing = await call(`/api/board/absent?cwd=${encodeURIComponent(root)}`);
		expect(missing.status).toBe(404);
		expect(await missing.json()).toEqual({ error: "card not found" });

		const created = await call("/api/board", json({ cwd: root, title: "Bad move" }));
		const id = ((await created.json()) as { card: { id: string } }).card.id;
		const bad = await call(`/api/board/${id}/move`, json({ cwd: root, column: "later" }));
		expect(bad.status).toBe(400);
		expect(await bad.json()).toEqual({ error: "column must be one of todo, doing, done" });
	});
});
