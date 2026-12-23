/**
 * Pages operations — backend-owned session tabs (ADR-0183).
 *
 * The Pages host keeps no tab store of its own: every read/mutation goes
 * through the existing `web-gateway/tabs.ts` registry (`SessionTabsRegistry`)
 * that TUI/attach clients share. Mutations validate the Pages conversation
 * context (workspace/session scope), move the Pages selection where applicable,
 * and publish the existing state invalidation so other clients refresh.
 *
 * Owned operations:
 * - `tabs.list` → `buildSessionTabsView(loadSessionTabsRegistry())`;
 * - `tabs.open` → `openSessionTab` (attaches/resumes the session; default activates);
 * - `tabs.activate` → `activateSessionTab` (optional optimistic revision);
 * - `tabs.close` → `closeSessionTab` (view-only; never stops a backend session).
 */
import { isRecord, logger } from "@linxiraos/pi-utils";
import type { CommandInput, QueryInput, SessionTabsView } from "../contract/index.js";
import { PagesOpError, invalid, unavailable } from "../gateway.js";
import type { PagesFamily, PagesHostContext } from "../registry.js";
import { clearPagesSession, currentPagesSelection, selectPagesSession, type PagesSelection } from "../selection.js";
import { publishStateInvalidation } from "../../state-invalidation.js";
import { SessionDeletedError, SessionOwnedElsewhereError } from "../../web-gateway/agents.js";
import {
	activateSessionTab,
	buildSessionTabsView,
	closeSessionTab,
	InvalidSessionTabsRequestError,
	loadSessionTabsRegistry,
	openSessionTab,
	SessionTabNotFoundError,
	SessionTabsRevisionConflictError,
	type SessionTabMutationResult,
	type SessionTabOpenResult,
	type SessionTabRecord,
} from "../../web-gateway/tabs.js";
import { sessionWorkspaceId } from "./session.js";
import { workspaceIdFor } from "./workspace-id.js";

function isRecordInput(value: unknown): value is Readonly<Record<string, unknown>> {
	return isRecord(value);
}

function requiredText(input: Readonly<Record<string, unknown>>, field: string): string {
	const value = input[field];
	if (typeof value !== "string" || value.trim() === "" || value.length > 512 || value.includes("\0")) {
		throw invalid(`${field} must be a non-empty string`);
	}
	return value;
}

function optionalText(input: Readonly<Record<string, unknown>>, field: string, max = 4096): string | undefined {
	const value = input[field];
	if (value === undefined) return undefined;
	if (typeof value !== "string" || value.length > max || value.includes("\0")) {
		throw invalid(`${field} must be a string`);
	}
	return value;
}

function optionalNonEmptyText(input: Readonly<Record<string, unknown>>, field: string, max = 512): string | undefined {
	const value = optionalText(input, field, max);
	if (value !== undefined && value.trim() === "") throw invalid(`${field} must be a non-empty string`);
	return value;
}

function parseRevision(input: Readonly<Record<string, unknown>>): number | undefined {
	const value = input.revision;
	if (value === undefined) return undefined;
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
		throw invalid("revision must be a nonnegative number");
	}
	return Math.floor(value);
}

function activeSelection(context?: PagesHostContext): PagesSelection | undefined {
	const selection = context?.selection ?? currentPagesSelection();
	if (selection?.closed) throw unavailable("conversation context is closed");
	return selection;
}

function selectTabSession(selection: PagesSelection | undefined, sessionId: string): void {
	if (selectPagesSession(sessionId)) return;
	if (selection !== undefined && !selection.closed) selection.sessionId = sessionId;
}

function clearTabSession(selection: PagesSelection | undefined, sessionId: string): void {
	if (clearPagesSession(sessionId)) return;
	if (selection !== undefined && selection.sessionId === sessionId) delete selection.sessionId;
}

/** Canonical workspace id for one persisted tab record (live/session first, then cwd). */
async function tabWorkspaceIdFor(tab: SessionTabRecord): Promise<string | undefined> {
	const fromSession = await sessionWorkspaceId(tab.sessionId).catch(() => undefined);
	if (fromSession !== undefined) return fromSession;
	const cwd = tab.cwd || tab.projectRoot || tab.workspace;
	return cwd !== "" ? workspaceIdFor(cwd) : undefined;
}

/** Fail a mutation whose tab lies outside the selected workspace. */
async function verifyTabScope(tab: SessionTabRecord | undefined, selection: PagesSelection | undefined): Promise<void> {
	if (selection === undefined || tab === undefined) return;
	const tabWorkspace = await tabWorkspaceIdFor(tab);
	if (tabWorkspace !== selection.workspaceId) {
		throw invalid("tab does not belong to the selected workspace");
	}
}

function toTabError(error: unknown, op: "open" | "activate" | "close"): PagesOpError {
	if (error instanceof PagesOpError) return error;
	if (error instanceof SessionTabsRevisionConflictError) {
		return new PagesOpError("STATE_VERSION_CONFLICT", error.message);
	}
	if (error instanceof InvalidSessionTabsRequestError) return invalid(error.message);
	if (error instanceof SessionTabNotFoundError) {
		return unavailable(op === "close" ? "Tab not found" : error.message);
	}
	if (error instanceof SessionOwnedElsewhereError) return unavailable(error.message);
	if (error instanceof SessionDeletedError) return unavailable("Session not found");
	logger.warn("pages tabs operation failed", { op, error: String(error) });
	return unavailable(`tabs.${op} failed`);
}

/** `tabs.list` → the shared backend strip (global; availability and liveness enriched). */
async function listTabs(context?: PagesHostContext): Promise<SessionTabsView> {
	activeSelection(context);
	const registry = await loadSessionTabsRegistry();
	return await buildSessionTabsView(registry);
}

interface ParsedOpen {
	readonly sessionId: string;
	readonly cwd?: string;
	readonly title?: string;
	readonly activate?: boolean;
	readonly workspaceId?: string;
}

function parseOpenInput(input: unknown): ParsedOpen {
	if (!isRecordInput(input)) throw invalid("tabs.open input must be an object");
	const sessionId = requiredText(input, "sessionId");
	const cwd = optionalNonEmptyText(input, "cwd");
	const title = optionalText(input, "title");
	const workspaceId = optionalNonEmptyText(input, "workspaceId");
	const activate = input.activate;
	if (activate !== undefined && typeof activate !== "boolean") throw invalid("activate must be a boolean");
	return {
		sessionId,
		...(cwd === undefined ? {} : { cwd }),
		...(title === undefined ? {} : { title }),
		...(activate === undefined ? {} : { activate }),
		...(workspaceId === undefined ? {} : { workspaceId }),
	};
}

async function openTab(input: unknown, context?: PagesHostContext): Promise<SessionTabsView> {
	const parsed = parseOpenInput(input);
	const selection = activeSelection(context);
	if (selection !== undefined) {
		if (parsed.workspaceId !== undefined && parsed.workspaceId !== selection.workspaceId) {
			throw invalid("workspaceId does not belong to this conversation context");
		}
		if (selection.sessionId !== undefined && parsed.sessionId !== selection.sessionId) {
			throw invalid("sessionId does not belong to this conversation context");
		}
	}
	const targetWorkspaceId = selection?.workspaceId ?? parsed.workspaceId;
	if (targetWorkspaceId !== undefined) {
		if (parsed.cwd !== undefined && workspaceIdFor(parsed.cwd) !== targetWorkspaceId) {
			throw invalid("cwd does not belong to the selected workspace");
		}
		const ownerWorkspace = await sessionWorkspaceId(parsed.sessionId).catch(() => undefined);
		if (ownerWorkspace !== undefined && ownerWorkspace !== targetWorkspaceId) {
			throw invalid("session does not belong to the selected workspace");
		}
	}
	let result: SessionTabOpenResult;
	try {
		result = await openSessionTab({
			sessionId: parsed.sessionId,
			...(parsed.title === undefined ? {} : { title: parsed.title }),
			...(parsed.activate === undefined ? {} : { activate: parsed.activate }),
		});
	} catch (error) {
		throw toTabError(error, "open");
	}
	const opened = result.view.tabs.find(tab => tab.id === result.tabId);
	if (selection !== undefined && (opened?.active === true || (parsed.activate !== false && opened === undefined))) {
		selectTabSession(selection, opened?.sessionId ?? result.sessionId);
	}
	publishStateInvalidation({
		domain: "tabs",
		...(result.cwd === "" ? {} : { cwd: result.cwd }),
		detail: `tabs.open:${result.sessionId}`,
	});
	return result.view;
}

async function activateTab(input: unknown, context?: PagesHostContext): Promise<SessionTabsView> {
	if (!isRecordInput(input)) throw invalid("tabs.activate input must be an object");
	const tabId = requiredText(input, "tabId");
	const revision = parseRevision(input);
	const selection = activeSelection(context);
	const before = await loadSessionTabsRegistry();
	const tab = before.tabs.find(entry => entry.id === tabId);
	await verifyTabScope(tab, selection);
	let result: SessionTabMutationResult;
	try {
		result = await activateSessionTab(tabId, revision);
	} catch (error) {
		throw toTabError(error, "activate");
	}
	if (selection !== undefined && result.view.activeSessionId !== null) {
		selectTabSession(selection, result.view.activeSessionId);
	}
	publishStateInvalidation({
		domain: "tabs",
		...(result.cwd === "" ? {} : { cwd: result.cwd }),
		detail: `tabs.activate:${tabId}`,
	});
	return result.view;
}

async function closeTab(input: unknown, context?: PagesHostContext): Promise<SessionTabsView> {
	if (!isRecordInput(input)) throw invalid("tabs.close input must be an object");
	const tabId = requiredText(input, "tabId");
	const revision = parseRevision(input);
	const selection = activeSelection(context);
	const before = await loadSessionTabsRegistry();
	const tab = before.tabs.find(entry => entry.id === tabId);
	await verifyTabScope(tab, selection);
	let result: SessionTabMutationResult;
	try {
		result = await closeSessionTab(tabId, revision);
	} catch (error) {
		throw toTabError(error, "close");
	}
	if (selection !== undefined) clearTabSession(selection, result.sessionId);
	publishStateInvalidation({
		domain: "tabs",
		...(result.cwd === "" ? {} : { cwd: result.cwd }),
		detail: `tabs.close:${tabId}`,
	});
	return result.view;
}

/** Pages family for the backend-owned session tab strip. */
export const tabsOps: PagesFamily = {
	id: "tabs",
	queries: {
		"tabs.list": (_input: QueryInput<"tabs.list">, context: PagesHostContext) => listTabs(context),
	},
	commands: {
		"tabs.open": (input: CommandInput<"tabs.open">, context: PagesHostContext) => openTab(input, context),
		"tabs.activate": (input: CommandInput<"tabs.activate">, context: PagesHostContext) => activateTab(input, context),
		"tabs.close": (input: CommandInput<"tabs.close">, context: PagesHostContext) => closeTab(input, context),
	},
};
