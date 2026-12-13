import { AsyncLocalStorage } from "node:async_hooks";
import { invalid, unavailable } from "./errors.js";

/** Mutable selection owned by one authenticated conversation context. */
export interface PagesSelection {
	readonly workspaceId: string;
	sessionId?: string;
	closed: boolean;
}

const selections = new AsyncLocalStorage<PagesSelection>();

export function currentPagesSelection(): PagesSelection | undefined {
	const selection = selections.getStore();
	if (selection?.closed) throw unavailable("conversation context is closed");
	return selection;
}

export function runWithPagesSelection<T>(selection: PagesSelection | undefined, action: () => T): T {
	return selection === undefined ? action() : selections.run(selection, action);
}

export function selectPagesSession(sessionId: string): boolean {
	const selection = currentPagesSelection();
	if (selection === undefined) return false;
	selection.sessionId = sessionId;
	return true;
}

export function clearPagesSession(sessionId: string): boolean {
	const selection = currentPagesSelection();
	if (selection === undefined) return false;
	if (selection.sessionId === sessionId) delete selection.sessionId;
	return true;
}

export function requirePagesWorkspace(workspaceId: string): void {
	const selection = currentPagesSelection();
	if (selection !== undefined && selection.workspaceId !== workspaceId) {
		throw invalid("workspace does not belong to this conversation context");
	}
}
