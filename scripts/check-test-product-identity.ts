#!/usr/bin/env bun
/**
 * Test-contract identity guard.
 *
 * Post-merge failures kept appearing in tests that still asserted the upstream
 * product identity (`~/.omp`, `omp/` UA, `omp.cmd`, `omp.rename`, old recovery
 * messages). Source/text guards do not read test assertions, so those shipped
 * green until CI caught them. This guard scans the test corpus for the known
 * upstream product spellings; genuinely upstream/legacy fixtures are named in
 * the allowlist below.
 */
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const ALLOWLIST = [
	/\/legacy-/,
	/\/upstream-/,
	/\/compat-/,
	/\/pi-scope-/,
	/\/npm-packages\.test\./,
	/\/update-rename-migration\.integration\.test\./,
	/\/studio-/,
	/\/omp-web/,
	/\/brand-rules\./,
	/\/audit-merge-/,
	/\/merge-/,
];
const FORBIDDEN: Array<{ name: string; pattern: RegExp }> = [
	{ name: "home config", pattern: /~\/\.omp(?:\/|["'`])/ },
	{ name: "XDG product dir", pattern: /XDG_[A-Z_]+_HOME[^\n]*\/omp(?:\/|["'`])/ },
	{ name: "product UA", pattern: /(?:user-?agent|User-Agent)[^\n]{0,80}["'`]omp\//i },
	{ name: "windows shim", pattern: /\bomp\.(?:cmd|ps1|bat)\b/ },
	{ name: "release manifest field", pattern: /\bomp\.(?:rename|dist)\b/ },
	{ name: "recovery message", pattern: /restored previous omp\b/ },
	{ name: "reserved URI message", pattern: /reserved by OMP\b/ },
];

const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 })
	.split("\0")
	.filter(file => /\.(?:test|spec)\.(?:ts|tsx)$/.test(file));

const hits: string[] = [];
for (const file of files) {
	if (ALLOWLIST.some(pattern => pattern.test(file))) continue;
	const text = fs.readFileSync(path.join(root, file), "utf8");
	for (const rule of FORBIDDEN) {
		if (rule.pattern.test(text)) hits.push(`${file}: ${rule.name}`);
	}
}
if (hits.length > 0) {
	for (const hit of hits) console.error(`test-identity: ${hit}`);
	console.error(`test-identity: ${hits.length} upstream product assertion(s)`);
	process.exit(1);
}
console.log(`test-identity: ${files.length} test files use Zeta product identity`);
