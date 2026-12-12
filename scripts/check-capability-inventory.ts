#!/usr/bin/env bun
/**
 * Validate the capability inventory's structure and guard references.
 *
 * Default mode catches broken/duplicate rows and missing test files. `--release`
 * additionally rejects `partial`/`missing` TUI parity unless the row carries a
 * `deferred=<ADR>` note, so a release cannot silently ship an unpaired surface.
 */
import * as fs from "node:fs";
import * as path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const inventoryPath = path.join(root, "document", "capability-inventory.md");
const release = process.argv.includes("--release");
const rows: Array<{ id: string; cells: string[]; line: number }> = [];

const lines = fs.readFileSync(inventoryPath, "utf8").split(/\r?\n/);
let headerSeen = false;
for (const [index, line] of lines.entries()) {
	if (!line.startsWith("|")) continue;
	const cells = line
		.slice(1, -1)
		.split("|")
		.map(cell => cell.trim());
	if (!headerSeen) {
		headerSeen = cells[0] === "ID";
		continue;
	}
	if (cells.every(cell => /^:?-+:?$/.test(cell))) continue;
	if (!/^[A-Z]\d{2}$/.test(cells[0] ?? "")) continue;
	rows.push({ id: cells[0]!, cells, line: index + 1 });
}

const problems: string[] = [];
const seen = new Set<string>();
for (const row of rows) {
	if (seen.has(row.id)) problems.push(`line ${row.line}: duplicate ${row.id}`);
	seen.add(row.id);
	if (row.cells.length !== 7) problems.push(`line ${row.line}: ${row.id} has ${row.cells.length} cells, expected 7`);
	const parity = row.cells[4];
	if (parity !== undefined && !["full", "partial", "missing", "n/a"].includes(parity)) {
		problems.push(`line ${row.line}: ${row.id} has invalid TUI parity ${JSON.stringify(parity)}`);
	}
	const deferred = /deferred=ADR-\d+/.test(row.cells.join(" "));
	const tests = (row.cells[5] ?? "")
		.split("<br>")
		.map(test => test.trim())
		.filter(test => test !== "" && test !== "-");
	if (tests.length === 0 && !deferred) problems.push(`line ${row.line}: ${row.id} has no guard test`);
	for (const test of tests) {
		if (!fs.existsSync(path.join(root, test))) {
			problems.push(`line ${row.line}: ${row.id} guard does not exist: ${test}`);
		}
	}
	if (release && (parity === "partial" || parity === "missing") && !deferred) {
		problems.push(`line ${row.line}: ${row.id} TUI parity is ${parity} without a deferred ADR`);
	}
}

if (rows.length === 0) problems.push("no capability rows found");
if (problems.length > 0) {
	console.error("capability inventory FAILED:");
	for (const problem of problems) console.error(`- ${problem}`);
	process.exit(1);
}
console.log(
	`capability inventory OK: ${rows.length} row(s), ${seen.size} unique ID(s), ${release ? "release" : "structural"} mode`,
);
