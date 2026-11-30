#!/usr/bin/env bun
/**
 * Zeta-owned surface guard.
 *
 * A full upstream merge can replace the repository front door and legal
 * attribution with upstream copies even while every source test still passes.
 * The merge gate cannot see that after the fact: the upstream files are valid,
 * they are simply not ours. Keep a small, named contract here so the next
 * sync fails at the lint job instead of at release review.
 */
import * as fs from "node:fs";
import * as path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const failures: string[] = [];

function read(file: string): string {
	const full = path.join(root, file);
	try {
		return fs.readFileSync(full, "utf8");
	} catch {
		failures.push(`${file}: missing`);
		return "";
	}
}

function requireText(file: string, needles: readonly string[]): void {
	const text = read(file);
	for (const needle of needles) {
		if (!text.includes(needle)) failures.push(`${file}: missing ${JSON.stringify(needle)}`);
	}
}

function forbidText(file: string, needles: readonly string[]): void {
	const text = read(file);
	for (const needle of needles) {
		if (text.includes(needle)) failures.push(`${file}: contains upstream marker ${JSON.stringify(needle)}`);
	}
}

requireText("README.md", ["Zeta is a **terminal-first**", "Zeta Terminal", "OMP **v"]);
forbidText("README.md", [
	'<strong><a href="https://omp" + ".sh">omp.sh</a></strong>',
	"https://github.com/can1357/oh-my-pi/blob/main/assets/hero.png",
	"curl -fsSL https://omp" + ".sh/install",
]);
requireText("README.zh-CN.md", ["Zeta 是**终端优先**", "Zeta Terminal"]);
requireText("AGENTS.md", ["Zeta Development Rules"]);
requireText("NOTICE", ["https://github.com/can1357/oh-my-pi", "Zeta modifications", "MIT"]);
requireText("LICENSE", ["retired/zetawork/", "MIT License", "Zeta"]);
requireText("docs/zeta-features.md", ["Zeta"]);
requireText("rep-docs/product.md", ["terminal-first", "Zeta Terminal"]);
requireText("rep-docs/development.md", ["Repository and development"]);
requireText("rep-docs/ownership.md", ["Zeta", "OMP"]);

if (failures.length > 0) {
	for (const failure of failures) console.error(`owned-surface: ${failure}`);
	console.error(`owned-surface: ${failures.length} violation(s)`);
	process.exit(1);
}
console.log("owned-surface: Zeta README, legal attribution, and product docs intact");
