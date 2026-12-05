/**
 * Client for the user-board gateway (`/api/board*`).
 *
 * The page owns no board format: every card, id, and skipped-file warning
 * comes from the gateway's `board-store`. This module only shapes the HTTP
 * calls and rejects a malformed response instead of rendering a half board.
 */
import { gatewayJson, type GatewayFetch } from "./gatewayRequest";
import { isRecord } from "./typeGuards";

export type BoardColumn = "todo" | "doing" | "done";
export type BoardAssignee = "user" | "agent";

export const BOARD_COLUMNS: readonly BoardColumn[] = ["todo", "doing", "done"];

export interface BoardCard {
	readonly id: string;
	readonly title: string;
	readonly column: BoardColumn;
	readonly tags: readonly string[];
	readonly assignee: BoardAssignee;
	readonly due: string | null;
	readonly body: string;
	readonly file: string;
}

export interface BoardWarning {
	readonly file: string;
	readonly reason: string;
}

export interface BoardSnapshot {
	readonly cwd: string;
	readonly cards: BoardCard[];
	readonly warnings: BoardWarning[];
}

export interface BoardCardInput {
	readonly title: string;
	readonly body: string;
	readonly tags: readonly string[];
	readonly assignee: BoardAssignee;
	readonly due: string;
}

export interface CreateBoardCardInput extends BoardCardInput {
	readonly column: BoardColumn;
}

export interface ProjectRootOption {
	readonly path: string;
	readonly label: string;
}

export interface ProjectRoots {
	readonly options: ProjectRootOption[];
	readonly defaultPath?: string;
}

function isColumn(value: unknown): value is BoardColumn {
	return value === "todo" || value === "doing" || value === "done";
}

function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function parseCard(value: unknown): BoardCard | null {
	if (!isRecord(value)) return null;
	const id = text(value.id);
	const title = text(value.title);
	if (id === "" || title === "") return null;
	const tags = Array.isArray(value.tags) ? value.tags.filter((tag): tag is string => typeof tag === "string") : [];
	return {
		id,
		title,
		column: isColumn(value.column) ? value.column : "todo",
		tags,
		assignee: value.assignee === "agent" ? "agent" : "user",
		due: typeof value.due === "string" && value.due !== "" ? value.due : null,
		body: text(value.body),
		file: text(value.file),
	};
}

function parseWarning(value: unknown): BoardWarning | null {
	if (!isRecord(value)) return null;
	const file = text(value.file);
	const reason = text(value.reason);
	return file === "" ? null : { file, reason };
}

/** The list URL, with `cwd` only when the page has selected a project root. */
export function boardListUrl(cwd: string): string {
	return cwd === "" ? "/api/board" : `/api/board?cwd=${encodeURIComponent(cwd)}`;
}

/** One card URL; every mutation carries the same selected root. */
export function boardCardUrl(cwd: string, id: string): string {
	const query = cwd === "" ? "" : `?cwd=${encodeURIComponent(cwd)}`;
	return `/api/board/${encodeURIComponent(id)}${query}`;
}

export async function loadBoardCards(
	fetcher: GatewayFetch,
	cwd: string,
	signal?: AbortSignal,
): Promise<BoardSnapshot> {
	const payload = await gatewayJson(fetcher, boardListUrl(cwd), signal ? { signal } : undefined);
	if (!isRecord(payload) || !Array.isArray(payload.cards) || !Array.isArray(payload.warnings)) {
		throw new Error("Board response is malformed");
	}
	return {
		cwd: text(payload.cwd),
		cards: payload.cards.map(parseCard).filter((card): card is BoardCard => card !== null),
		warnings: payload.warnings.map(parseWarning).filter((warning): warning is BoardWarning => warning !== null),
	};
}

function jsonInit(method: string, body: unknown): RequestInit {
	return {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	};
}

function readCardResponse(payload: unknown): BoardCard {
	if (!isRecord(payload)) throw new Error("Board card response is malformed");
	const card = parseCard(payload.card);
	if (card === null) throw new Error("Board card response is malformed");
	return card;
}

export async function createBoardCard(
	fetcher: GatewayFetch,
	cwd: string,
	input: CreateBoardCardInput,
): Promise<BoardCard> {
	const payload = await gatewayJson(fetcher, boardListUrl(cwd), jsonInit("POST", { cwd, ...input }));
	return readCardResponse(payload);
}

export async function updateBoardCard(
	fetcher: GatewayFetch,
	cwd: string,
	id: string,
	input: BoardCardInput,
): Promise<BoardCard> {
	const payload = await gatewayJson(fetcher, boardCardUrl(cwd, id), jsonInit("PATCH", { cwd, ...input }));
	return readCardResponse(payload);
}

export async function moveBoardCard(
	fetcher: GatewayFetch,
	cwd: string,
	id: string,
	column: BoardColumn,
): Promise<BoardCard> {
	const query = cwd === "" ? "" : `?cwd=${encodeURIComponent(cwd)}`;
	const payload = await gatewayJson(
		fetcher,
		`/api/board/${encodeURIComponent(id)}/move${query}`,
		jsonInit("POST", { cwd, column }),
	);
	return readCardResponse(payload);
}

export async function deleteBoardCard(fetcher: GatewayFetch, cwd: string, id: string): Promise<void> {
	await gatewayJson(fetcher, boardCardUrl(cwd, id), { method: "DELETE" });
}

/**
 * The project roots the board can switch to. `/api/projects` groups
 * conversations by project, but the board is per workspace checkout: every
 * workspace path is a valid root and the default workspace is preselected.
 */
export function projectRootsFromPayload(payload: unknown): ProjectRoots {
	if (!isRecord(payload) || !Array.isArray(payload.projects)) {
		throw new Error("Projects response is malformed");
	}
	const options: ProjectRootOption[] = [];
	const seen = new Set<string>();
	let defaultPath: string | undefined;
	for (const project of payload.projects) {
		if (!isRecord(project) || !Array.isArray(project.workspaces)) continue;
		const projectName = text(project.displayName) || text(project.name) || text(project.path);
		for (const workspace of project.workspaces) {
			if (!isRecord(workspace)) continue;
			const workspacePath = text(workspace.path);
			if (workspacePath === "" || seen.has(workspacePath)) continue;
			seen.add(workspacePath);
			const workspaceName = text(workspace.displayName) || text(workspace.name) || workspacePath;
			const label = projectName === "" || projectName === workspaceName ? workspaceName : `${projectName} / ${workspaceName}`;
			options.push({ path: workspacePath, label });
			if (workspace.key === text(payload.defaultWorkspaceKey)) defaultPath = workspacePath;
		}
	}
	return { options, ...(defaultPath === undefined ? {} : { defaultPath }) };
}

export async function loadProjectRoots(fetcher: GatewayFetch): Promise<ProjectRoots> {
	return projectRootsFromPayload(await gatewayJson(fetcher, "/api/projects"));
}

/** Column `column` shifted by `delta`, or null at either end. */
export function shiftColumn(column: BoardColumn, delta: -1 | 1): BoardColumn | null {
	const index = BOARD_COLUMNS.indexOf(column);
	const next = index + delta;
	return next < 0 || next >= BOARD_COLUMNS.length ? null : BOARD_COLUMNS[next]!;
}

/** Split the form's comma-separated tags the way the store expects them. */
export function parseTagText(value: string): string[] {
	return value
		.split(",")
		.map(tag => tag.trim())
		.filter(tag => tag !== "");
}
