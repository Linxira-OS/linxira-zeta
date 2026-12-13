import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as fsSync from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { computeMnemopiBankScope, extendRecallWithLegacyBanks } from "@linxiraos/zeta/mnemopi/config";
import { removeWithRetries, TempDir } from "@linxiraos/pi-utils";

// Set up a fixture filesystem we can reuse across the two regression
// suites — same shape as `~/.zeta/memories/mnemopi/` on a real install.
let rootDir: TempDir;
let dbDir: string;
let banksDir: string;
let mainDbPath: string;

beforeAll(async () => {
	rootDir = await TempDir.create("@mnemopi-bank-derivation-");
	dbDir = rootDir.join("mnemopi");
	banksDir = path.join(dbDir, "banks");
	await fs.mkdir(banksDir, { recursive: true });
	mainDbPath = path.join(dbDir, "mnemopi.db");
});

afterAll(async () => {
	await Bun.sleep(0);
	await rootDir.remove();
});

// Schema mirrors the subset of `packages/mnemopi/src/core/beam/schema.ts`
// that this code path needs to probe. We deliberately do not run the
// full schema setup — the cwd-probing query only touches working_memory.
function createBankFixture(bank: string, metadataRows: readonly Record<string, unknown>[]): void {
	const bankDir = path.join(banksDir, bank);
	const dbPath = path.join(bankDir, "mnemopi.db");
	fsSync.mkdirSync(bankDir, { recursive: true });
	const db = new Database(dbPath, { create: true });
	try {
		db.exec(`
			CREATE TABLE IF NOT EXISTS working_memory (
				id TEXT PRIMARY KEY,
				content TEXT,
				metadata_json TEXT
			)
		`);
		using insert = db.prepare("INSERT INTO working_memory (id, content, metadata_json) VALUES (?, ?, ?)");
		for (const [index, meta] of metadataRows.entries()) {
			insert.run(`row-${bank}-${index}`, "content", JSON.stringify(meta));
		}
	} finally {
		db.close();
	}
}

describe("computeMnemopiBankScope (#2412)", () => {
	// Regression: same cwd must hash to the same bank no matter what the
	// ambient git layout looks like. The previous derivation walked
	// `git.repo.resolveSync(cwd)?.repoRoot ?? path.resolve(cwd)`, so a
	// disappearing/appearing ancestor `.git` repointed the same conversation
	// directory to a different bank and stranded its memories.
	it("returns the same per-project bank for one cwd regardless of git state", async () => {
		const baseDir = await TempDir.create("@mnemopi-stable-bank-");
		try {
			const project = baseDir.join("projects", "omp-workstation");
			await fs.mkdir(project, { recursive: true });
			const withoutGit = computeMnemopiBankScope(undefined, project, "per-project").bank;

			// Plant an ancestor `.git` marker — the old code path resolved
			// `project` to `baseDir/projects` via this file, producing a
			// `projects-<hash>` bank id distinct from the cwd-derived one.
			await fs.mkdir(baseDir.join("projects"), { recursive: true });
			await fs.writeFile(baseDir.join("projects", ".git"), "gitdir: /dev/null\n");
			const withAncestorGit = computeMnemopiBankScope(undefined, project, "per-project").bank;
			expect(withAncestorGit).toBe(withoutGit);

			await removeWithRetries(baseDir.join("projects", ".git"));
			const afterGitRemoved = computeMnemopiBankScope(undefined, project, "per-project").bank;
			expect(afterGitRemoved).toBe(withoutGit);
		} finally {
			await Bun.sleep(0);
			await baseDir.remove();
		}
	});

	it("derives different banks for different cwds (sanity)", () => {
		const a = computeMnemopiBankScope(undefined, "/projects/repo-a", "per-project").bank;
		const b = computeMnemopiBankScope(undefined, "/projects/repo-b", "per-project").bank;
		expect(a).not.toBe(b);
	});

	it("per-project-tagged opens both the project bank and the shared default", () => {
		const scope = computeMnemopiBankScope(undefined, "/projects/repo", "per-project-tagged");
		expect(scope.retainBank).toBe(scope.bank);
		expect(scope.recallBanks).toContain(scope.bank);
		expect(scope.recallBanks).toContain("default");
	});

	it("global ignores the cwd entirely", () => {
		const here = computeMnemopiBankScope(undefined, "/projects/here", "global");
		const there = computeMnemopiBankScope(undefined, "/elsewhere", "global");
		expect(here).toEqual(there);
		expect(here.bank).toBe("default");
	});
});

describe("extendRecallWithLegacyBanks (#2412)", () => {
	it("adds a sibling bank only when all working_memory rows tag the active cwd", () => {
		const activeCwd = path.join(rootDir.path(), "projects", "myrepo");
		createBankFixture("legacy-A", [{ session_id: "old", cwd: activeCwd }]);
		createBankFixture("unrelated-B", [{ session_id: "other", cwd: path.join(rootDir.path(), "other", "place") }]);
		const extended = extendRecallWithLegacyBanks(["active-bank"], mainDbPath, activeCwd);
		expect(extended).toContain("active-bank");
		expect(extended).toContain("legacy-A");
		expect(extended).not.toContain("unrelated-B");
	});

	it("skips mixed-cwd legacy banks because recall cannot filter rows by cwd", () => {
		const childCwd = path.join(rootDir.path(), "projects", "safe-child");
		createBankFixture("mixed-cwd-legacy", [
			{ cwd: childCwd },
			{ cwd: path.join(rootDir.path(), "projects", "sibling-child") },
		]);
		const extended = extendRecallWithLegacyBanks(["active-bank"], mainDbPath, childCwd);
		expect(extended).not.toContain("mixed-cwd-legacy");
	});
});

describe("extendRecallWithLegacyBanks edge cases", () => {
	it("ignores banks already in the recall set", () => {
		const cwd = path.join(rootDir.path(), "projects", "already-in-set");
		createBankFixture("already-in-set", [{ cwd }]);
		const extended = extendRecallWithLegacyBanks(["already-in-set"], mainDbPath, cwd);
		expect(extended).toEqual(["already-in-set"]);
	});

	it("returns the input unchanged when banks/ does not exist", () => {
		const missingRoot = rootDir.join("no-such-mnemopi", "mnemopi.db");
		const out = extendRecallWithLegacyBanks(["one"], missingRoot, "/home/user/anywhere");
		expect(out).toEqual(["one"]);
	});

	it("tolerates a corrupt bank database without throwing", async () => {
		const corruptDir = path.join(banksDir, "corrupt-C");
		await fs.mkdir(corruptDir, { recursive: true });
		await fs.writeFile(path.join(corruptDir, "mnemopi.db"), "not a sqlite file");
		const out = extendRecallWithLegacyBanks(["active"], mainDbPath, path.join(rootDir.path(), "some", "cwd"));
		expect(out).toContain("active");
		expect(out).not.toContain("corrupt-C");
	});

	// An unfinalized prepared statement makes close() fail silently (the probe swallows
	// it), leaving the bank database open until GC; on Windows that blocks deleting it.
	const canObserveOpenFiles = process.platform === "win32" || fsSync.existsSync("/proc/self/fd");
	it.skipIf(!canObserveOpenFiles)("closes every legacy bank database it probes", () => {
		const cwd = path.join(rootDir.path(), "projects", "fd-leak");
		createBankFixture("fd-leak-A", [{ cwd }]);
		createBankFixture("fd-leak-B", [{ cwd }]);
		// Legacy banks follow readdir order, which is filesystem-dependent.
		expect([...extendRecallWithLegacyBanks(["active"], mainDbPath, cwd)].sort()).toEqual([
			"active",
			"fd-leak-A",
			"fd-leak-B",
		]);
		const probed = ["fd-leak-A", "fd-leak-B"].map(bank => path.join(banksDir, bank, "mnemopi.db"));
		if (process.platform === "win32") {
			// Windows refuses to delete a file another handle still holds open.
			for (const dbPath of probed) fsSync.rmSync(dbPath);
			return;
		}
		const open = fsSync
			.readdirSync("/proc/self/fd")
			.map(fd => {
				try {
					return fsSync.readlinkSync(`/proc/self/fd/${fd}`);
				} catch {
					return "";
				}
			})
			.filter(target => probed.includes(target));
		expect(open).toEqual([]);
	});
});

describe("extendRecallWithLegacyBanks with missing WAL sidecars (#21986)", () => {
	// A bank copied/restored without its `-wal`/`-shm` still carries a WAL-mode header.
	// SQLite cannot read it read-only without creating the sidecars again, so the probe
	// must use an immutable snapshot instead of skipping (or mutating) the bank.
	function createWalBankFixture(bank: string, metadataRows: readonly Record<string, unknown>[]): string {
		const bankDir = path.join(banksDir, bank);
		const dbPath = path.join(bankDir, "mnemopi.db");
		fsSync.mkdirSync(bankDir, { recursive: true });
		const db = new Database(dbPath, { create: true });
		try {
			db.exec("PRAGMA journal_mode = WAL");
			db.exec(`
				CREATE TABLE IF NOT EXISTS working_memory (
					id TEXT PRIMARY KEY,
					content TEXT,
					metadata_json TEXT
				)
			`);
			{
				using insert = db.prepare("INSERT INTO working_memory (id, content, metadata_json) VALUES (?, ?, ?)");
				for (const [index, meta] of metadataRows.entries()) {
					insert.run(`row-${bank}-${index}`, "content", JSON.stringify(meta));
				}
			}
			db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
		} finally {
			db.close();
		}
		for (const suffix of ["-wal", "-shm"]) {
			Bun.gc(true);
			fsSync.rmSync(`${dbPath}${suffix}`, { force: true });
		}
		return dbPath;
	}

	it("recalls a WAL-mode bank with matching rows without recreating its sidecars", () => {
		const cwd = path.join(rootDir.path(), "projects", "wal-matching");
		const dbPath = createWalBankFixture("wal-matching-A", [{ cwd }]);
		const extended = extendRecallWithLegacyBanks(["active-bank"], mainDbPath, cwd);
		expect(extended).toContain("wal-matching-A");
		// Reading the bank must not write lock files into the user's bank directory.
		expect(fsSync.existsSync(`${dbPath}-wal`)).toBe(false);
		expect(fsSync.existsSync(`${dbPath}-shm`)).toBe(false);
	});

	it("still excludes a WAL-mode bank that holds another cwd", () => {
		const cwd = path.join(rootDir.path(), "projects", "wal-other");
		createWalBankFixture("wal-other-B", [{ cwd: path.join(rootDir.path(), "projects", "elsewhere") }]);
		const extended = extendRecallWithLegacyBanks(["active-bank"], mainDbPath, cwd);
		expect(extended).not.toContain("wal-other-B");
	});

	it("still excludes an empty WAL-mode bank", () => {
		const cwd = path.join(rootDir.path(), "projects", "wal-empty");
		createWalBankFixture("wal-empty-C", []);
		const extended = extendRecallWithLegacyBanks(["active-bank"], mainDbPath, cwd);
		expect(extended).not.toContain("wal-empty-C");
	});

	it("recalls a matching bank when SQLite cannot create the missing sidecars", () => {
		const cwd = path.join(rootDir.path(), "projects", "wal-blocked");
		const dbPath = createWalBankFixture("wal-blocked-D", [{ cwd }]);
		// Stands in for a read-only bank directory on every platform: the plain read-only
		// open needs to create these files and fails with SQLITE_CANTOPEN instead.
		fsSync.mkdirSync(`${dbPath}-wal`);
		fsSync.mkdirSync(`${dbPath}-shm`);
		const extended = extendRecallWithLegacyBanks(["active-bank"], mainDbPath, cwd);
		expect(extended).toContain("wal-blocked-D");
	});
});
