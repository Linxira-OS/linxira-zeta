/**
 * Board gateway client tests: the URLs and bodies the board page sends to the
 * existing `/api/board*` routes, and the response shapes it accepts.
 */
import { describe, expect, test } from "vitest";
import type { GatewayFetch } from "../gatewayRequest";
import {
	boardCardUrl,
	boardListUrl,
	loadBoardCards,
	loadProjectRoots,
	moveBoardCard,
	deleteBoardCard,
	createBoardCard,
	projectRootsFromPayload,
	shiftColumn,
	updateBoardCard,
} from "../boardGateway";

type Call = { url: string; init?: RequestInit };

function response(payload: unknown, status = 200): Response {
	return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

function fetcher(payloads: unknown[], calls: Call[] = []): GatewayFetch {
	return (input: string, init?: RequestInit) => {
		calls.push({ url: input, ...(init === undefined ? {} : { init }) });
		return Promise.resolve(response(payloads.shift()));
	};
}

const CARD = {
	id: "fix-parser",
	title: "Fix parser",
	column: "doing",
	tags: ["rust", "parser"],
	assignee: "agent",
	due: "2026-12-10",
	body: "Handle the new token.",
	file: ".zeta/board/fix-parser.md",
};

describe("board URLs", () => {
	test("the list carries the selected root as a query parameter", () => {
		expect(boardListUrl("")).toBe("/api/board");
		expect(boardListUrl("/repo with spaces")).toBe("/api/board?cwd=%2Frepo%20with%20spaces");
		expect(boardCardUrl("/repo", "a/b")).toBe("/api/board/a%2Fb?cwd=%2Frepo");
		expect(shiftColumn("todo", 1)).toBe("doing");
		expect(shiftColumn("done", 1)).toBeNull();
	});
});

describe("board list", () => {
	test("reads cards and skipped-file warnings from the gateway", async () => {
		const calls: Call[] = [];
		const snapshot = await loadBoardCards(
			fetcher([{ cwd: "/repo", cards: [CARD, { id: "bad" }], warnings: [{ file: ".zeta/board/README.md", reason: "not a card" }] }], calls),
			"/repo",
		);
		expect(calls[0]?.url).toBe("/api/board?cwd=%2Frepo");
		expect(snapshot.cwd).toBe("/repo");
		expect(snapshot.cards).toEqual([CARD]);
		expect(snapshot.warnings).toEqual([{ file: ".zeta/board/README.md", reason: "not a card" }]);
	});

	test("a malformed list response is an error, not an empty board", async () => {
		await expect(loadBoardCards(fetcher([{ cwd: "/repo", cards: "nope" }]), "/repo")).rejects.toThrow(
			"Board response is malformed",
		);
	});
});

describe("board mutations", () => {
	test("create posts the selected root, fields and initial column", async () => {
		const calls: Call[] = [];
		const created = await createBoardCard(fetcher([{ cwd: "/repo", card: CARD }], calls), "/repo", {
			title: "Fix parser",
			body: "Handle the new token.",
			tags: ["rust"],
			assignee: "agent",
			due: "2026-12-10",
			column: "doing",
		});
		expect(created).toEqual(CARD);
		expect(calls[0]?.url).toBe("/api/board?cwd=%2Frepo");
		expect(calls[0]?.init?.method).toBe("POST");
		expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
			cwd: "/repo",
			title: "Fix parser",
			body: "Handle the new token.",
			tags: ["rust"],
			assignee: "agent",
			due: "2026-12-10",
			column: "doing",
		});
	});

	test("update PATCHes one card and move POSTs the destination column", async () => {
		const calls: Call[] = [];
		const route = fetcher([{ cwd: "/repo", card: CARD }, { cwd: "/repo", card: { ...CARD, column: "done" } }], calls);
		await updateBoardCard(route, "/repo", "fix-parser", {
			title: "Fix parser",
			body: "Handle the new token.",
			tags: ["rust"],
			assignee: "agent",
			due: "2026-12-10",
		});
		const moved = await moveBoardCard(route, "/repo", "fix-parser", "done");
		expect(calls[0]?.url).toBe("/api/board/fix-parser?cwd=%2Frepo");
		expect(calls[0]?.init?.method).toBe("PATCH");
		expect(calls[1]?.url).toBe("/api/board/fix-parser/move?cwd=%2Frepo");
		expect(calls[1]?.init?.method).toBe("POST");
		expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ cwd: "/repo", column: "done" });
		expect(moved.column).toBe("done");
	});

	test("delete uses the card URL with the selected root", async () => {
		const calls: Call[] = [];
		await deleteBoardCard(fetcher([{ ok: true, id: "fix-parser" }], calls), "/repo", "fix-parser");
		expect(calls[0]?.url).toBe("/api/board/fix-parser?cwd=%2Frepo");
		expect(calls[0]?.init?.method).toBe("DELETE");
	});
});

describe("project roots", () => {
	test("flattens project workspaces and preselects the default workspace", async () => {
		const roots = projectRootsFromPayload({
			defaultWorkspaceKey: "/repo",
			projects: [
				{
					displayName: "Repo",
					path: "/repo",
					workspaces: [
						{ key: "/repo", path: "/repo", displayName: "main" },
						{ key: "/repo-wt", path: "/repo-wt", displayName: "worktree" },
					],
				},
			],
		});
		expect(roots.options).toEqual([
			{ path: "/repo", label: "Repo / main" },
			{ path: "/repo-wt", label: "Repo / worktree" },
		]);
		expect(roots.defaultPath).toBe("/repo");
	});

	test("loadProjectRoots reads /api/projects and rejects a malformed response", async () => {
		const roots = await loadProjectRoots(
			fetcher([{ defaultWorkspaceKey: "w", projects: [{ displayName: "P", workspaces: [{ key: "w", path: "/p" }] }] }]),
		);
		expect(roots.options).toEqual([{ path: "/p", label: "P / /p" }]);
		expect(roots.defaultPath).toBe("/p");
		await expect(loadProjectRoots(fetcher([{ projects: "nope" }]))).rejects.toThrow(
			"Projects response is malformed",
		);
	});
});
