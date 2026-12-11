/**
 * Append-only audit trail for backend lifecycle actions.
 *
 * Handoff/restart/self-retire decide whether a long-lived process may stop, so
 * every decision is recorded with its reasons. The file is
 * `<config root>/run/backend-audit.jsonl` (0600 in a user-private directory);
 * writes never throw into the action they describe.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { getBaseConfigRoot } from "@linxiraos/pi-utils";

export const BACKEND_AUDIT_FILE = "backend-audit.jsonl";

export interface BackendAuditEntry {
	action: "handoff" | "restart" | "self-retire" | "own-start" | "own-stop";
	result: string;
	/** Client-generated handoff nonce, when the action came from one. */
	nonce?: string;
	from?: { pid: number | null; version: string };
	to?: { pid: number | null; version?: string };
	ports?: { gateway?: number | null };
	flushed?: number;
	flushFailed?: string[];
	reasons?: string[];
	error?: string;
	force?: boolean;
	instanceRoot?: string;
}

/** Audit file path (tests override the config root through the environment). */
export function backendAuditPath(env: NodeJS.ProcessEnv = process.env): string {
	const override = env.ZETA_BACKEND_AUDIT_FILE?.trim();
	return override ? path.resolve(override) : path.join(getBaseConfigRoot(), "run", BACKEND_AUDIT_FILE);
}

/** Append one JSON line; returns false when the write was not possible. */
export function appendBackendAudit(entry: BackendAuditEntry, env: NodeJS.ProcessEnv = process.env): boolean {
	const file = backendAuditPath(env);
	const line = `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`;
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		fs.appendFileSync(file, line, { mode: 0o600 });
		return true;
	} catch {
		return false;
	}
}

/** Test helper: read every audit record (empty when the file is absent). */
export function readBackendAudit(env: NodeJS.ProcessEnv = process.env): BackendAuditEntry[] {
	try {
		return fs
			.readFileSync(backendAuditPath(env), "utf8")
			.split(/\r?\n/)
			.filter(Boolean)
			.map(line => JSON.parse(line) as BackendAuditEntry);
	} catch {
		return [];
	}
}
