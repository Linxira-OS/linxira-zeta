import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { HistoryStorage } from "@linxiraos/zeta/session/history-storage";
import { logger, TempDir } from "@linxiraos/pi-utils";
import { readTableSql } from "./helpers/sqlite-inspect";

const LEGACY_TIMESTAMP = 1_700_000_000;

let tempDir: TempDir | null = null;

beforeEach(() => {
	HistoryStorage.close();
});

afterEach(async () => {
	HistoryStorage.close();
	vi.restoreAllMocks();
	if (tempDir) {
		await Bun.sleep(0);
		await tempDir.remove().catch(() => {});
		tempDir = null;
	}
});

it("migrates legacy history schema away from unixepoch defaults", async () => {
	tempDir = TempDir.createSync("@omp-history-storage-legacy-");
	const dbPath = tempDir.join("history.db");
	const legacyDb = new Database(dbPath);
	legacyDb.exec(`
		CREATE TABLE history (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			prompt TEXT NOT NULL,
			created_at INTEGER NOT NULL DEFAULT (unixepoch()),
			cwd TEXT
		);
	`);
	legacyDb
		.prepare("INSERT INTO history (prompt, created_at, cwd) VALUES (?, ?, ?)")
		.run("legacy prompt", LEGACY_TIMESTAMP, "/tmp/legacy");
	legacyDb.close();

	const storage = HistoryStorage.open(dbPath);
	await storage.add("new prompt", "/tmp/new");

	const db = new Database(dbPath, { readonly: true });
	try {
		const prompts = db.prepare("SELECT prompt FROM history ORDER BY id ASC").all() as Array<{ prompt: string }>;
		expect(prompts).toEqual([{ prompt: "legacy prompt" }, { prompt: "new prompt" }]);
		expect(readTableSql(dbPath, "history")).not.toContain("unixepoch(");
		expect(readTableSql(dbPath, "history")).toContain("strftime('%s','now')");
		const indexRow = db
			.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'index' AND name = 'idx_history_created_at'")
			.get() as { present?: number } | undefined;
		expect(indexRow?.present).toBe(1);
		const ftsRow = db
			.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'history_fts'")
			.get() as { present?: number } | undefined;
		expect(ftsRow?.present).toBe(1);
	} finally {
		db.close();
	}
});
it("classifies legacy slash commands separately from free-form prompts", async () => {
	tempDir = TempDir.createSync("@omp-history-storage-kinds-");
	const dbPath = tempDir.join("history.db");
	const legacyDb = new Database(dbPath);
	legacyDb.exec(`
		CREATE TABLE history (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			prompt TEXT NOT NULL UNIQUE,
			created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)),
			cwd TEXT,
			session_id TEXT,
			use_count INTEGER NOT NULL DEFAULT 1
		);
		PRAGMA user_version = 1;
	`);
	const insert = legacyDb.prepare("INSERT INTO history (prompt, created_at) VALUES (?, ?)");
	insert.run("real prompt", LEGACY_TIMESTAMP - 1);
	insert.run("/resume", LEGACY_TIMESTAMP);
	insert.run("!git status", LEGACY_TIMESTAMP + 1);
	legacyDb.close();

	const storage = HistoryStorage.open(dbPath);
	expect(storage.getRecent(10).map(entry => [entry.prompt, entry.kind])).toEqual([
		["!git status", "command"],
		["/resume", "command"],
		["real prompt", "prompt"],
	]);
	expect(storage.getRecent(10, { kind: "prompt" }).map(entry => entry.prompt)).toEqual(["real prompt"]);
	expect(storage.getRecent(10, { kind: "command" }).map(entry => entry.prompt)).toEqual(["!git status", "/resume"]);
});

it("collapses duplicate prompts and keeps the latest project metadata", async () => {
	tempDir = TempDir.createSync("@omp-history-storage-deduplicate-");
	const dbPath = tempDir.join("history.db");
	const legacyDb = new Database(dbPath);
	legacyDb.exec(`
		CREATE TABLE history (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			prompt TEXT NOT NULL,
			created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)),
			cwd TEXT,
			session_id TEXT
		);
	`);
	const insert = legacyDb.prepare("INSERT INTO history (prompt, created_at, cwd, session_id) VALUES (?, ?, ?, ?)");
	insert.run("shared prompt", 1, "/projects/first", "first-session");
	insert.run("shared prompt", 2, "/projects/second", "second-session");
	legacyDb.close();

	const storage = HistoryStorage.open(dbPath);
	expect(storage.getRecent(10)).toEqual([
		{
			id: 2,
			prompt: "shared prompt",
			created_at: 2,
			cwd: "/projects/second",
			sessionId: "second-session",
			useCount: 2,
			kind: "prompt",
		},
	]);

	await storage.add("shared prompt", "/projects/latest", "latest-session");

	const [latest] = storage.getRecent(10);
	expect(storage.getRecent(10)).toHaveLength(1);
	expect(latest?.cwd).toBe("/projects/latest");
	expect(latest?.sessionId).toBe("latest-session");
	expect(latest?.created_at).toBeGreaterThan(2);
	expect(latest?.useCount).toBe(3);
	expect(storage.search("shared", 10).map(entry => entry.sessionId)).toEqual(["latest-session"]);

	const verify = new Database(dbPath);
	try {
		expect(() => verify.prepare("INSERT INTO history (prompt) VALUES (?)").run("shared prompt")).toThrow();
	} finally {
		verify.close();
	}
});
it("adds use_count to a rebuilt store in place, without another rebuild", async () => {
	tempDir = TempDir.createSync("@omp-history-storage-use-count-");
	const dbPath = tempDir.join("history.db");
	const v1Db = new Database(dbPath);
	v1Db.exec(`
		CREATE TABLE history (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			prompt TEXT NOT NULL UNIQUE,
			created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER)),
			cwd TEXT,
			session_id TEXT
		);
		PRAGMA user_version = 1;
	`);
	v1Db
		.prepare("INSERT INTO history (id, prompt, created_at, cwd, session_id) VALUES (?, ?, ?, ?, ?)")
		.run(7, "counted prompt", LEGACY_TIMESTAMP, "/tmp/v1", "v1-session");
	v1Db.close();

	const storage = HistoryStorage.open(dbPath);
	expect(storage.getRecent(10)).toEqual([
		{
			id: 7,
			prompt: "counted prompt",
			created_at: LEGACY_TIMESTAMP,
			cwd: "/tmp/v1",
			sessionId: "v1-session",
			useCount: 1,
			kind: "prompt",
		},
	]);
	await storage.add("counted prompt", "/tmp/again", "again-session");
	expect(storage.getRecent(10).map(entry => [entry.id, entry.useCount])).toEqual([[7, 2]]);
	HistoryStorage.close();

	const verify = new Database(dbPath);
	try {
		expect(verify.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version).toBe(1);
	} finally {
		verify.close();
	}
});

it("normalizes per-line trailing whitespace so padded resubmissions upsert instead of duplicating", async () => {
	tempDir = TempDir.createSync("@omp-history-storage-normalize-");
	const storage = HistoryStorage.open(tempDir.join("history.db"));

	await storage.add("line one   \t\r\nline two  ", "/projects/first", "first-session");
	await storage.add("line one\nline two", "/projects/second", "second-session");

	const entries = storage.getRecent(10);
	expect(entries).toHaveLength(1);
	expect(entries[0]?.prompt).toBe("line one\nline two");
	expect(entries[0]?.sessionId).toBe("second-session");
});

it("collapses preexisting whitespace-padded duplicates on open, keeping the latest provenance", async () => {
	tempDir = TempDir.createSync("@omp-history-storage-padded-");
	const dbPath = tempDir.join("history.db");
	HistoryStorage.open(dbPath);
	HistoryStorage.close();

	const raw = new Database(dbPath);
	const insert = raw.prepare(
		"INSERT INTO history (prompt, created_at, cwd, session_id, use_count) VALUES (?, ?, ?, ?, ?)",
	);
	insert.run("keep me tidy\nplease", 1, "/projects/old", "old-session", 4);
	insert.run("keep me tidy   \nplease", 2, "/projects/new", "new-session", 1);
	raw.run("PRAGMA user_version = 0");
	raw.close();

	const storage = HistoryStorage.open(dbPath);
	const entries = storage.getRecent(10);
	expect(entries).toHaveLength(1);
	expect(entries[0]).toMatchObject({
		prompt: "keep me tidy\nplease",
		created_at: 2,
		cwd: "/projects/new",
		sessionId: "new-session",
		useCount: 5,
	});
	// FTS was rebuilt after the delete+update, so no stale index rows remain.
	expect(storage.search("tidy", 10).map(entry => entry.sessionId)).toEqual(["new-session"]);
});

// #13926: report failed persistence once per outage without changing the log-only promise contract.
it("reports failed writes once per outage and permits persistence after recovery", async () => {
	tempDir = TempDir.createSync("@omp-history-storage-write-failure-");
	const dbPath = tempDir.join("history.db");
	const storage = HistoryStorage.open(dbPath);
	const peer = new Database(dbPath);
	const reportFailure = vi.fn();
	const reportSuccess = vi.fn();
	storage.setErrorListener(reportFailure);
	storage.setAddListener(reportSuccess);
	try {
		peer.run(
			"CREATE TRIGGER reject_prompt BEFORE INSERT ON history BEGIN SELECT RAISE(ABORT, 'write rejected'); END",
		);
		await storage.add("lost while locked", "/project", "session");
		await storage.add("lost again while locked", "/project", "session");
		expect(reportFailure).toHaveBeenCalledTimes(1);
		expect(reportFailure).toHaveBeenCalledWith(expect.any(Error));
		expect(reportSuccess).not.toHaveBeenCalled();
		peer.run("DROP TRIGGER reject_prompt");
		expect(storage.getRecent(10)).toEqual([]);

		await storage.add("lost while locked", "/project", "session");
		expect(reportSuccess).toHaveBeenCalledTimes(1);
		peer.run("CREATE TRIGGER reject_again BEFORE INSERT ON history BEGIN SELECT RAISE(ABORT, 'write rejected'); END");
		await storage.add("lost after recovery", "/project", "session");
		expect(reportFailure).toHaveBeenCalledTimes(2);
		expect(reportSuccess).toHaveBeenCalledTimes(1);
		peer.run("DROP TRIGGER reject_again");
		HistoryStorage.close();
		const reopened = HistoryStorage.open(dbPath);
		expect(reopened.search("locked", 10)).toMatchObject([
			{ prompt: "lost while locked", cwd: "/project", sessionId: "session", useCount: 1 },
		]);
	} finally {
		if (peer.inTransaction) peer.run("ROLLBACK");
		peer.close();
	}
});

// A damaged page cross-linked into `history` decoded BLOBs as prompts, and the
// first Up arrow crashed the editor with `text.replace is not a function`.
it("recalls and searches only text prompts when a row decodes as a BLOB", async () => {
	tempDir = TempDir.createSync("@omp-history-storage-blob-");
	const dbPath = tempDir.join("history.db");
	await HistoryStorage.open(dbPath).add("readable prompt", "/project", "session");
	HistoryStorage.close();
	const raw = new Database(dbPath);
	raw.run("INSERT INTO history (prompt, created_at) VALUES (x'72656164', 4102444800)");
	raw.run("INSERT INTO history (prompt, created_at, use_count) VALUES ('readable counter', 4102444800, x'01')");
	raw.close();

	const storage = HistoryStorage.open(dbPath);
	expect(storage.getRecent(10).map(entry => entry.prompt)).toEqual(["readable prompt"]);
	expect(storage.search("read", 10).map(entry => entry.prompt)).toEqual(["readable prompt"]);
	// An intact store with odd values is filtered, not quarantined.
	expect(fs.readdirSync(tempDir.path()).filter(name => name.includes(".corrupt-"))).toEqual([]);
});

it("quarantines a store whose newest rows are unreadable and keeps every readable prompt, title, and recap", async () => {
	tempDir = TempDir.createSync("@omp-history-storage-salvage-");
	const dbPath = tempDir.join("history.db");
	HistoryStorage.open(dbPath);
	HistoryStorage.close();
	const prompt = (id: number) => `prompt-${String(id).padStart(4, "0")}-${"x".repeat(180)}`;
	const seed = new Database(dbPath);
	// Zero freed space so each prompt's marker appears only on the leaf that holds it.
	seed.run("PRAGMA secure_delete = ON");
	seed.run(`
CREATE TABLE session_titles (session_id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE session_recaps (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, cwd TEXT NOT NULL, recap TEXT NOT NULL, created_at INTEGER NOT NULL);
INSERT INTO session_titles VALUES ('session-a', 'Title A', 1700000000);
INSERT INTO session_recaps (session_id, cwd, recap, created_at) VALUES ('session-a', '/project', 'Recap A', 1700000000);
	`);
	const insert = seed.prepare("INSERT INTO history (id, prompt, created_at, cwd, session_id) VALUES (?, ?, ?, ?, ?)");
	seed.transaction(() => {
		for (let id = 1; id <= 200; id++) insert.run(id, prompt(id), 1_700_000_000 + id, "/project", "session-a");
	})();
	insert.finalize();
	seed.run("PRAGMA wal_checkpoint(TRUNCATE)");
	const pageSize = seed.query<{ page_size: number }, []>("PRAGMA page_size").get()!.page_size;
	seed.close();

	// Destroy the table leaf holding the newest prompts, which recall reads first.
	// The UNIQUE index stores prompts too; table leaves carry b-tree page type 0x0d.
	const bytes = fs.readFileSync(dbPath);
	const pageOf = (id: number) => {
		for (
			let at = bytes.indexOf(prompt(id).slice(0, 12));
			at !== -1;
			at = bytes.indexOf(prompt(id).slice(0, 12), at + 1)
		) {
			const page = Math.floor(at / pageSize);
			if (bytes[page * pageSize] === 0x0d) return page;
		}
		throw new Error(`no table leaf holds prompt ${id}`);
	};
	const damagedPage = pageOf(200);
	const lost = new Set(Array.from({ length: 200 }, (_, index) => index + 1).filter(id => pageOf(id) === damagedPage));
	expect(lost.size).toBeLessThan(50);
	const fd = fs.openSync(dbPath, "r+");
	fs.writeSync(fd, Buffer.alloc(pageSize, 0xff), 0, pageSize, damagedPage * pageSize);
	fs.closeSync(fd);

	const storage = HistoryStorage.open(dbPath);
	const expected = Array.from({ length: 200 }, (_, index) => 200 - index)
		.filter(id => !lost.has(id))
		.map(prompt);
	expect(storage.getRecent(1000).map(entry => entry.prompt)).toEqual(expected);
	expect(storage.search("prompt 0001", 10).map(entry => entry.prompt)).toEqual([prompt(1)]);
	await storage.add("after recovery", "/project", "session-b");
	expect(storage.getRecent(1)[0]).toMatchObject({ prompt: "after recovery", id: 201 });
	HistoryStorage.close();

	expect(fs.readdirSync(tempDir.path()).some(name => /^history\.db\.corrupt-[^.]+$/.test(name))).toBe(true);
	const db = new Database(dbPath, { readonly: true });
	try {
		expect(db.query("SELECT session_id, title FROM session_titles").all()).toEqual([
			{ session_id: "session-a", title: "Title A" },
		]);
		expect(db.query("SELECT session_id, cwd, recap FROM session_recaps").all()).toEqual([
			{ session_id: "session-a", cwd: "/project", recap: "Recap A" },
		]);
		expect(db.query<{ quick_check: string }, []>("PRAGMA quick_check").get()?.quick_check).toBe("ok");
	} finally {
		db.close();
	}
});

/** Main-file quarantine copies made for `history.db`; sidecar copies share the prefix. */
function quarantineMainFiles(dir: string): string[] {
	return fs
		.readdirSync(dir)
		.filter(name => /^history\.db\.corrupt-[^/]+$/.test(name) && !/-(?:wal|shm|journal)$/.test(name));
}

/**
 * Corrupts the FTS5 data root page of the live store at `dbPath`. The extra
 * connection folds the WAL into the main file first, which also drops the live
 * connection's cached pages, so its next transaction reads the damaged page
 * and fails with SQLITE_CORRUPT.
 */
function corruptFtsRootPage(dbPath: string): void {
	const reader = new Database(dbPath);
	try {
		reader.run("PRAGMA busy_timeout = 5000");
		reader.run("PRAGMA wal_checkpoint(TRUNCATE)");
		const pageSize = reader.query<{ page_size: number }, []>("PRAGMA page_size").get()!.page_size;
		const root = reader
			.query<{ rootpage: number }, []>("SELECT rootpage FROM sqlite_schema WHERE name = 'history_fts_data'")
			.get();
		if (!root) throw new Error("history_fts_data is missing");
		const file = fs.openSync(dbPath, "r+");
		try {
			// Invalid b-tree page type; the history table's own pages stay readable.
			fs.writeSync(file, Buffer.from([0xff]), 0, 1, (root.rootpage - 1) * pageSize);
		} finally {
			fs.closeSync(file);
		}
	} finally {
		reader.close();
	}
}

it("repairs a store corrupted after open, salvaging prompts and rebuilding search", async () => {
	tempDir = TempDir.createSync("@omp-history-storage-write-repair-");
	const dbPath = tempDir.join("history.db");
	vi.spyOn(logger, "error").mockImplementation(() => {});
	const storage = HistoryStorage.open(dbPath);

	await storage.add("first prompt", "/projects/one", "session-one");
	const seed = new Database(dbPath);
	try {
		seed.run(`
CREATE TABLE session_titles (session_id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE session_recaps (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, cwd TEXT NOT NULL, recap TEXT NOT NULL, created_at INTEGER NOT NULL);
INSERT INTO session_titles VALUES ('session-one', 'First title', 1700000000);
INSERT INTO session_recaps (session_id, cwd, recap, created_at) VALUES ('session-one', '/projects/one', 'First recap', 1700000000);
		`);
	} finally {
		seed.close();
	}
	corruptFtsRootPage(dbPath);
	await storage.add("second prompt", "/projects/two", "session-two");

	expect(storage.getRecent(10).map(entry => entry.prompt)).toEqual(["second prompt", "first prompt"]);
	expect(storage.search("first", 10).map(entry => entry.prompt)).toEqual(["first prompt"]);
	expect(storage.search("second", 10).map(entry => entry.prompt)).toEqual(["second prompt"]);
	expect(quarantineMainFiles(tempDir.path())).toHaveLength(1);

	// The repaired store is durable, not just usable through the reopened handle.
	HistoryStorage.close();
	const reopened = HistoryStorage.open(dbPath);
	expect(reopened.getRecent(10).map(entry => entry.prompt)).toEqual(["second prompt", "first prompt"]);
	expect(reopened.search("first", 10).map(entry => entry.prompt)).toEqual(["first prompt"]);
	const db = new Database(dbPath, { readonly: true });
	try {
		expect(db.query<{ quick_check: string }, []>("PRAGMA quick_check").get()?.quick_check).toBe("ok");
		expect(db.query("SELECT session_id, title FROM session_titles").all()).toEqual([
			{ session_id: "session-one", title: "First title" },
		]);
		expect(db.query("SELECT session_id, cwd, recap FROM session_recaps").all()).toEqual([
			{ session_id: "session-one", cwd: "/projects/one", recap: "First recap" },
		]);
	} finally {
		db.close();
	}
});

it("does not accumulate quarantine copies when the damaged file cannot be unlinked", async () => {
	tempDir = TempDir.createSync("@omp-history-storage-unlink-failure-");
	const dbPath = tempDir.join("history.db");
	vi.spyOn(logger, "error").mockImplementation(() => {});
	const storage = HistoryStorage.open(dbPath);

	await storage.add("first prompt", "/projects/one", "session-one");
	corruptFtsRootPage(dbPath);

	const unlink = fs.unlinkSync.bind(fs);
	const unlinkSpy = vi.spyOn(fs, "unlinkSync").mockImplementation(file => {
		if (path.resolve(String(file)) === path.resolve(dbPath)) {
			throw Object.assign(new Error("file is locked"), { code: "EBUSY" });
		}
		return unlink(file);
	});
	try {
		// Both writes fail to quarantine; each must clean up its own full copy.
		await storage.add("second prompt", "/projects/two", "session-two");
		await storage.add("third prompt", "/projects/three", "session-three");
	} finally {
		unlinkSpy.mockRestore();
	}

	expect(quarantineMainFiles(tempDir.path())).toEqual([]);
	// The instance stayed usable on the existing file instead of dying with the closed handle.
	expect(storage.getRecent(10).map(entry => entry.prompt)).toEqual(["first prompt"]);
});
