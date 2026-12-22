/**
 * A symlink spelling of the same directory (e.g. `/tmp/x` vs `/private/tmp/x`)
 * counts as the same cwd: `sameCwdDirectory` compares through the filesystem,
 * `SessionManager.setSessionFile` keeps the runtime spelling instead of
 * adopting the header's, and `moveTo` treats the alias as a no-op rather than
 * re-pointing the session.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getConfigRootDir, removeSyncWithRetries, setAgentDir } from "@linxiraos/pi-utils";
import { closeSessionIndex } from "@linxiraos/zeta/session/session-index";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { sameCwdDirectory } from "@linxiraos/zeta/session/session-paths";
import { FileSessionStorage } from "@linxiraos/zeta/session/session-storage";

const originalAgentDir = process.env.ZETA_CODING_AGENT_DIR;
let root: string;
let agentDir: string;

function createSymlinkedDirs(): { real: string; link: string; other: string } {
	const real = path.join(root, "real");
	const link = path.join(root, "link");
	const other = path.join(root, "other");
	fs.mkdirSync(real);
	fs.mkdirSync(other);
	fs.symlinkSync(real, link, process.platform === "win32" ? "junction" : "dir");
	return { real, link, other };
}

beforeEach(() => {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "omp-same-cwd-")));
	agentDir = path.join(root, "agent");
	fs.mkdirSync(agentDir, { recursive: true });
	setAgentDir(agentDir);
});

afterEach(() => {
	closeSessionIndex();
	if (originalAgentDir) {
		setAgentDir(originalAgentDir);
	} else {
		setAgentDir(path.join(getConfigRootDir(), "agent"));
		delete process.env.ZETA_CODING_AGENT_DIR;
	}
	removeSyncWithRetries(root);
});

describe("sameCwdDirectory", () => {
	it("treats a symlink spelling and its real target as the same directory", () => {
		const { real, link, other } = createSymlinkedDirs();
		expect(sameCwdDirectory(real, link)).toBe(true);
		expect(sameCwdDirectory(link, real)).toBe(true);
		expect(sameCwdDirectory(real, other)).toBe(false);
		// Missing children canonicalize through their existing (symlinked) parent.
		expect(sameCwdDirectory(path.join(real, "missing"), path.join(link, "missing"))).toBe(true);
	});
});

describe("SessionManager symlinked cwd", () => {
	it("keeps the runtime cwd spelling when setSessionFile loads the same directory", async () => {
		const { real, link } = createSymlinkedDirs();
		const storage = new FileSessionStorage();
		const sessionFile = SessionManager.createEmptySessionFile(link, storage);
		const runtime = SessionManager.create(real, path.join(real, ".sessions"), storage);
		try {
			await runtime.setSessionFile(sessionFile);
			expect(runtime.getCwd()).toBe(real);
			expect(runtime.getRecordedCwd()).toBe(link);
		} finally {
			await runtime.close();
		}
	});

	it("moveTo is a no-op for the other spelling of the same cwd", async () => {
		const { real, link } = createSymlinkedDirs();
		const storage = new FileSessionStorage();
		const sessionDir = SessionManager.getDefaultSessionDir(real, undefined, storage);
		const manager = SessionManager.create(real, sessionDir, storage);
		try {
			await manager.ensureOnDisk();
			const file = manager.getSessionFile();
			if (!file) throw new Error("Expected ensureOnDisk to materialize the session");
			const before = fs.readdirSync(sessionDir).filter(name => name.endsWith(".jsonl"));

			await manager.moveTo(link);

			expect(manager.getCwd()).toBe(real);
			expect(manager.getRecordedCwd()).toBe(real);
			expect(manager.getSessionFile()).toBe(file);
			expect(fs.readdirSync(sessionDir).filter(name => name.endsWith(".jsonl"))).toEqual(before);
		} finally {
			await manager.close();
		}
	});
});
