/**
 * Static guard for the Rust side of the no-console-window invariant.
 *
 * `crates/vcs` shells out to git for network/reftable/status plumbing and
 * `crates/natives` spawns a few helper processes. Production spawn sites must
 * apply the hidden/no-console policy (`detach_from_terminal` in `git/cli.rs`
 * on Windows maps to `CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP`) instead of
 * spawning a console program bare.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..", "..");

function productionSource(file: string): string {
	const source = fs.readFileSync(path.join(REPO_ROOT, file), "utf8");
	const testModule = /(?:^|\n)#\[cfg(?:\(test\)|\(all\(test[^\]]*\)\))\]\s*\n\s*(?:pub\s+)?mod\s+tests\s*\{/u.exec(
		source,
	);
	return testModule ? source.slice(0, testModule.index) : source;
}

function filesUnder(directory: string): string[] {
	const full = path.join(REPO_ROOT, directory);
	return fs.readdirSync(full, { withFileTypes: true }).flatMap(entry => {
		const child = path.join(directory, entry.name);
		if (entry.isDirectory()) return filesUnder(child);
		return entry.isFile() && child.endsWith(".rs") ? [child.replaceAll("\\", "/")] : [];
	});
}

function lineAt(source: string, index: number): number {
	return source.slice(0, index).split("\n").length;
}

/** Every production `Command::new` in `file` must detach before it spawns. */
function assertHiddenGitSpawns(file: string): void {
	const source = productionSource(file);
	const sites = [...source.matchAll(/Command::new\s*\(/gu)];
	expect(sites.length, `${file} has no production Command::new`).toBeGreaterThan(0);
	for (const site of sites) {
		const after = source.slice(site.index);
		const spawn = /\.(?:spawn|status|output)\s*\(/u.exec(after);
		expect(spawn, `${file}:${lineAt(source, site.index)} Command::new never spawns`).not.toBeNull();
		const segment = after.slice(0, spawn!.index);
		expect(
			/\bdetach_from_terminal\s*\(/u.test(segment),
			`${file}:${lineAt(source, site.index)} Command::new bypasses detach_from_terminal`,
		).toBe(true);
	}
}

describe("Rust console spawns use the hidden Windows policy", () => {
	it("detaches git CLI and hook spawns with CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP", () => {
		const cli = productionSource("crates/vcs/src/git/cli.rs");
		expect(cli).toMatch(/const\s+CREATE_NO_WINDOW\s*:\s*u32\s*=\s*0x0800_0000\s*;/u);
		expect(cli).toMatch(/const\s+CREATE_NEW_PROCESS_GROUP\s*:\s*u32\s*=\s*0x0000_0200\s*;/u);
		const windowsDetach =
			/#\[cfg\(windows\)\]\s*(?:pub\(crate\)\s*)?fn\s+detach_from_terminal\s*\([^)]*\)\s*\{[\s\S]*?\n\}/u.exec(cli);
		expect(windowsDetach, "cli.rs has no Windows detach_from_terminal implementation").not.toBeNull();
		expect(windowsDetach![0]).toContain("creation_flags");
		expect(windowsDetach![0]).toContain("CREATE_NO_WINDOW");
		expect(windowsDetach![0]).toContain("CREATE_NEW_PROCESS_GROUP");
		// Unix still gets its own session; only other platforms fall back to a no-op.
		expect(cli).toMatch(/#\[cfg\(unix\)\]\s*(?:pub\(crate\)\s*)?fn\s+detach_from_terminal[\s\S]*?setsid/u);
		expect(cli).toContain("#[cfg(not(any(unix, windows)))]");

		assertHiddenGitSpawns("crates/vcs/src/git/cli.rs");
		assertHiddenGitSpawns("crates/vcs/src/git/mutate.rs");
		const mutate = productionSource("crates/vcs/src/git/mutate.rs");
		expect(mutate, "mutate.rs hook spawn no longer calls detach_from_terminal").toContain("detach_from_terminal");
	});

	it("has no other production Command::new in crates/vcs/src", () => {
		const allowed: Record<string, true> = {
			"crates/vcs/src/git/cli.rs": true,
			"crates/vcs/src/git/mutate.rs": true,
		};
		const offenders = filesUnder("crates/vcs/src").filter(
			file => !Object.hasOwn(allowed, file) && /Command::new\s*\(/u.test(productionSource(file)),
		);
		expect(offenders, "production Command::new outside the hidden git CLI spawner").toEqual([]);
	});

	it("hides native helper spawns in rawproc and oauth_callback context", () => {
		for (const file of ["crates/natives/src/rawproc.rs", "crates/natives/src/oauth_callback/context.rs"]) {
			const source = productionSource(file);
			expect(source, `${file} no longer applies the hidden Windows creation flags`).toMatch(
				/creation_flags\s*\(\s*CREATE_NEW_PROCESS_GROUP\s*\|\s*CREATE_NO_WINDOW\s*\)/u,
			);
			expect(source, `${file} is missing CREATE_NO_WINDOW`).toContain("CREATE_NO_WINDOW");
			expect(source, `${file} is missing CREATE_NEW_PROCESS_GROUP`).toContain("CREATE_NEW_PROCESS_GROUP");
		}
	});

	it("gives Windows breakaway daemons a hidden console instead of DETACHED_PROCESS", () => {
		const source = productionSource("crates/natives/src/rawproc.rs");
		const code = source.replace(/^\s*\/\/.*$/gmu, "");
		expect(code).not.toContain("DETACHED_PROCESS");
		expect(code).toMatch(/let hidden = CREATE_NO_WINDOW \| CREATE_NEW_PROCESS_GROUP;/u);
		expect(code).toContain("hidden | CREATE_BREAKAWAY_FROM_JOB");
	});

	it("keeps hosted layout explicit and env-independent in native shell crates", () => {
		const shell = productionSource("crates/shell/src/shell.rs");
		expect(shell).toContain("pub enum ShellLayout");
		expect(shell).toMatch(/Self::Hosted => Sessions::Hosted/u);
		expect(shell).toContain("let sessions = layout.sessions();");
		const natives = productionSource("crates/natives/src/shell.rs");
		expect(natives).not.toContain("ZETA_HOSTED_SHELL");
		expect(natives).toContain("fn parse_shell_layout");
		expect(natives).toContain("CoreShellLayout::Hosted");
		const unix = productionSource("crates/shell/src/sys/spawn/unix.rs");
		expect(unix).toMatch(/Sessions::Detach \| Sessions::Hosted, _\) => Place::Session/u);
		const windows = productionSource("crates/shell/src/sys/spawn/windows.rs");
		expect(windows).toMatch(/\(Sessions::Hosted, _\) => Self::Hidden/u);
		expect(windows).toContain("CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP");
		expect(windows).toMatch(/JobConsole::Own \| JobConsole::Hidden => hidden_console_flags\(\)/u);
	});
});
