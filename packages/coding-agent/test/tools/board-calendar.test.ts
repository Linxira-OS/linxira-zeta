/**
 * The project-scoped `board` and `calendar` built-ins: construction through the
 * registry, the file-backed stores under `.zeta/`, board moves through both the
 * tool and the `/api/board/<id>/move` gateway handler.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Settings } from "@linxiraos/zeta/config/settings";
import { __resetDirsFromEnvForTests, TempDir } from "@linxiraos/pi-utils";
import { webGatewayFetch } from "../../src/server/web-gateway";
import { handleBoardMove } from "../../src/server/web-gateway/board";
import { BoardTool, type BoardToolDetails } from "../../src/tools/board";
import { CalendarTool, type CalendarToolDetails } from "../../src/tools/calendar";
import { BUILTIN_TOOLS, resolveBuiltinToolPlan, type ToolSession } from "../../src/tools/registry";

let directory: TempDir;
let session: ToolSession;
let previousAgentDir: string | undefined;

beforeEach(() => {
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	directory = TempDir.createSync("@pi-board-calendar-");
	// `webGatewayFetch` ensures this env var; keep its global dir state inside the temp root.
	process.env.ZETA_CODING_AGENT_DIR = path.join(directory.path(), "agent");
	session = {
		cwd: directory.path(),
		hasUI: true,
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		settings: Settings.isolated(),
		skipPythonPreflight: true,
	};
});

afterEach(() => {
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	directory.removeSync();
});

describe("built-in construction", () => {
	test("constructs both project-scoped tools from the registry", async () => {
		const calendar = await BUILTIN_TOOLS.calendar(session);
		const board = await BUILTIN_TOOLS.board(session);

		expect(calendar).toBeInstanceOf(CalendarTool);
		expect(board).toBeInstanceOf(BoardTool);
		expect(calendar?.name).toBe("calendar");
		expect(board?.name).toBe("board");

		const plan = await resolveBuiltinToolPlan(session);
		expect(plan.names).toContain("calendar");
		// The board is Team-mode/opt-in only; an explicit request still builds it.
		expect(plan.names).not.toContain("board");
		const requested = await resolveBuiltinToolPlan(session, ["board"]);
		expect(requested.names).toContain("board");
	});
});

describe("calendar store", () => {
	test("creates an event file under the session project's .zeta/calendar", async () => {
		const calendar = await BUILTIN_TOOLS.calendar(session);
		if (!(calendar instanceof CalendarTool)) throw new Error("calendar was not constructed");

		const result = await calendar.execute("call-1", {
			action: "create",
			title: "Winter standup",
			start: "2026-12-05",
			tags: ["team", "team"],
			notes: "Bring the roadmap.",
		});
		const details = result.details as CalendarToolDetails;
		const expectedDir = path.join(directory.path(), ".zeta", "calendar", "events");

		expect(details.action).toBe("create");
		expect(details.path).toBe(expectedDir);
		expect(details.event?.title).toBe("Winter standup");
		expect(details.event?.allDay).toBe(true);
		expect(details.event?.tags).toEqual(["team"]);

		const stored = JSON.parse(await fs.readFile(path.join(expectedDir, `${details.event!.id}.json`), "utf8"));
		expect(stored).toMatchObject({
			title: "Winter standup",
			start: "2026-12-05",
			allDay: true,
			notes: "Bring the roadmap.",
			tags: ["team"],
		});
	});
});

describe("board move", () => {
	test("moves a card through the tool and rewrites its file", async () => {
		const board = await BUILTIN_TOOLS.board(session);
		if (!(board instanceof BoardTool)) throw new Error("board was not constructed");

		const created = await board.execute("call-1", {
			action: "create",
			title: "Verify the board",
			column: "todo",
			tags: ["qa"],
		});
		const id = (created.details as BoardToolDetails).card!.id;

		const moved = await board.execute("call-2", { action: "move", id, column: "doing" });
		const card = (moved.details as BoardToolDetails).card!;

		expect(card.column).toBe("doing");
		const file = await fs.readFile(path.join(directory.path(), ".zeta", "board", `${id}.md`), "utf8");
		expect(file).toContain("column: doing");
		expect(file).toContain("title: Verify the board");
	});

	test("the gateway dispatches POST /api/board/<id>/move to the card file", async () => {
		const board = await BUILTIN_TOOLS.board(session);
		if (!(board instanceof BoardTool)) throw new Error("board was not constructed");
		const created = await board.execute("call-1", { action: "create", title: "Route me", column: "todo" });
		const id = (created.details as BoardToolDetails).card!.id;

		const response = await webGatewayFetch(
			new Request(`http://127.0.0.1:43143/api/board/${id}/move`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ cwd: directory.path(), column: "doing" }),
			}),
			"127.0.0.1",
		);

		expect(response.status).toBe(200);
		const body = (await response.json()) as { card: { id: string; column: string } };
		expect(body.card).toMatchObject({ id, column: "doing" });
	});

	test("POST /api/board/<id>/move resolves cwd from the body and rewrites the card", async () => {
		const board = await BUILTIN_TOOLS.board(session);
		if (!(board instanceof BoardTool)) throw new Error("board was not constructed");
		const created = await board.execute("call-1", { action: "create", title: "Move me", column: "todo" });
		const id = (created.details as BoardToolDetails).card!.id;

		const response = await handleBoardMove(
			new Request(`http://127.0.0.1/api/board/${id}/move`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ cwd: directory.path(), column: "done" }),
			}),
			id,
		);

		expect(response.status).toBe(200);
		const body = (await response.json()) as { cwd: string; card: { id: string; column: string } };
		expect(body.cwd).toBe(path.resolve(directory.path()));
		expect(body.card).toMatchObject({ id, column: "done" });
		const file = await fs.readFile(path.join(directory.path(), ".zeta", "board", `${id}.md`), "utf8");
		expect(file).toContain("column: done");
	});
});
