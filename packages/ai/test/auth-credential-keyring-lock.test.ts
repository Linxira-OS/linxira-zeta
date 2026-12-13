/**
 * #21953: a keyring prompt must never hold the agent database's write lock.
 * Every Zeta process that opens credentials would otherwise fail with
 * "database is locked" until the user answers the OS dialog.
 */
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { CredentialCipher } from "../src/auth/credential-cipher";
import { type CredentialKeyRing, SqliteAuthCredentialStore } from "../src/auth/sqlite-credential-store";

const dirs: string[] = [];

function tempDb(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-keyring-lock-"));
	dirs.push(dir);
	return path.join(dir, "agent.db");
}

afterEach(() => {
	for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A second connection must be able to take the write lock while the keyring is open. */
function assertDatabaseWritable(dbPath: string): void {
	const probe = new Database(dbPath);
	try {
		probe.run("PRAGMA busy_timeout = 0");
		probe.run("BEGIN IMMEDIATE");
		probe.run("ROLLBACK");
	} finally {
		probe.close();
	}
}

describe("credential keyring locking", () => {
	test("unlock creates the master key without holding the database write lock", async () => {
		const dbPath = tempDb();
		const key = Buffer.alloc(32, 7);
		let creates = 0;
		const keyRing: CredentialKeyRing = {
			async load(create) {
				if (!create) return undefined;
				creates++;
				assertDatabaseWritable(dbPath);
				return new CredentialCipher(key);
			},
			async store(masterKey) {
				return new CredentialCipher(masterKey);
			},
		};
		const store = new SqliteAuthCredentialStore(new Database(dbPath), { keyRing });
		try {
			await store.unlock({ encrypt: true });
			await store.saveApiKey("test", "secret");
		} finally {
			store.close();
		}
		expect(creates).toBe(1);

		const reopened = new SqliteAuthCredentialStore(new Database(dbPath), {
			cipher: new CredentialCipher(key),
		});
		try {
			expect(reopened.getApiKey("test")).toBe("secret");
		} finally {
			reopened.close();
		}
	});

	test("rekey stores the new key before taking the database write lock", async () => {
		const dbPath = tempDb();
		const oldKey = Buffer.alloc(32, 1);
		const newKey = Buffer.alloc(32, 2);
		let promptOpen = false;
		const keyRing: CredentialKeyRing = {
			async load() {
				return new CredentialCipher(oldKey);
			},
			async store(masterKey) {
				promptOpen = true;
				assertDatabaseWritable(dbPath);
				promptOpen = false;
				return new CredentialCipher(masterKey);
			},
		};
		const store = new SqliteAuthCredentialStore(new Database(dbPath), {
			cipher: new CredentialCipher(oldKey),
			encrypt: true,
			keyRing,
		});
		try {
			await store.saveApiKey("test", "secret");
			expect(await store.rekey(newKey)).toBe(1);
			expect(promptOpen).toBe(false);
			expect(store.getApiKey("test")).toBe("secret");
		} finally {
			store.close();
		}

		const reopened = new SqliteAuthCredentialStore(new Database(dbPath), {
			cipher: new CredentialCipher(newKey),
		});
		try {
			expect(reopened.getApiKey("test")).toBe("secret");
		} finally {
			reopened.close();
		}
	});
});
