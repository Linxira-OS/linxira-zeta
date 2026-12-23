/**
 * Durable append-only audit ledger for Team catalog, lease and generation
 * changes. One JSON object per line under `<teamRoot>/.zeta/team/audit.jsonl`,
 * appended with an explicit fsync. Audit is best-effort: a ledger write
 * failure is logged and never turns a successful or failed operation into a
 * different outcome.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { logger } from "@linxiraos/pi-utils";

export const TEAM_AUDIT_SCHEMA_VERSION = 1;
export const TEAM_AUDIT_RELATIVE = path.join(".zeta", "team", "audit.jsonl");

export type TeamAuditOutcome = "ok" | "error";

export interface TeamAuditRecord {
	readonly schemaVersion: typeof TEAM_AUDIT_SCHEMA_VERSION;
	readonly timestamp: string;
	readonly action: string;
	readonly outcome: TeamAuditOutcome;
	readonly [key: string]: unknown;
}

export interface TeamAuditInput {
	readonly action: string;
	readonly outcome: TeamAuditOutcome;
	readonly [key: string]: unknown;
}

export function teamAuditPath(teamRoot: string): string {
	return path.join(path.resolve(teamRoot), TEAM_AUDIT_RELATIVE);
}

/**
 * Append one audit record and fsync it. Returns false (and logs) when the
 * ledger cannot be written; callers treat audit as observability, not a gate.
 */
export function appendTeamAudit(teamRoot: string, event: TeamAuditInput): boolean {
	try {
		const file = teamAuditPath(teamRoot);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		const record: TeamAuditRecord = {
			schemaVersion: TEAM_AUDIT_SCHEMA_VERSION,
			timestamp: new Date().toISOString(),
			...event,
		};
		const line = `${JSON.stringify(record)}\n`;
		const fd = fs.openSync(file, "a");
		try {
			fs.writeSync(fd, line);
			fs.fsyncSync(fd);
		} finally {
			fs.closeSync(fd);
		}
		return true;
	} catch (error) {
		logger.warn("team: failed to append audit record", {
			teamRoot,
			action: event.action,
			error: error instanceof Error ? error.message : String(error),
		});
		return false;
	}
}

/** Read every valid audit record; malformed lines are skipped. */
export function readTeamAudit(teamRoot: string): TeamAuditRecord[] {
	let raw: string;
	try {
		raw = fs.readFileSync(teamAuditPath(teamRoot), "utf8");
	} catch {
		return [];
	}
	const records: TeamAuditRecord[] = [];
	for (const line of raw.split("\n")) {
		const text = line.trim();
		if (!text) continue;
		try {
			const value = JSON.parse(text) as unknown;
			if (typeof value !== "object" || value === null || Array.isArray(value)) continue;
			const record = value as Record<string, unknown>;
			if (typeof record.action !== "string") continue;
			if (record.outcome !== "ok" && record.outcome !== "error") continue;
			records.push(record as TeamAuditRecord);
		} catch {
			// Keep later readable records available despite a torn/corrupt line.
		}
	}
	return records;
}
