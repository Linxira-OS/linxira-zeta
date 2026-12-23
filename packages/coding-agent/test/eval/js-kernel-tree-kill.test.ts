import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { shouldDetachKernel } from "../../src/eval/py/spawn-options";
import { createWorkerHandle, createWorkerSubprocess } from "@linxiraos/zeta/subprocess/worker-client";

const cleanupPids: number[] = [];
const cleanupDirs: string[] = [];

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function waitForDead(pid: number, what: string): Promise<void> {
	const deadline = Date.now() + 5_000;
	while (Date.now() < deadline) {
		if (!alive(pid)) return;
		await Bun.sleep(10);
	}
	throw new Error(`Timed out waiting for ${what} (pid ${pid}) to exit`);
}

afterEach(async () => {
	for (const pid of cleanupPids.splice(0)) {
		try {
			process.kill(pid, "SIGKILL");
		} catch {}
	}
	for (const dir of cleanupDirs.splice(0)) {
		await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
	}
});

describe("eval worker tree termination", () => {
	it("kills a detached browser-like child when the worker is terminated", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-js-tree-kill-"));
		cleanupDirs.push(dir);
		const childPidFile = path.join(dir, "child.pid");
		const childScript = [
			'process.on("SIGTERM", () => {});',
			'process.on("SIGHUP", () => {});',
			"setInterval(() => {}, 1_000_000);",
		].join("");
		const workerScript = [
			"const fs = require('node:fs');",
			'process.on("SIGTERM", () => {});',
			"const child = Bun.spawn([process.execPath, '-e', " + JSON.stringify(childScript) + "], {",
			"  stdin: 'ignore', stdout: 'ignore', stderr: 'ignore',",
			"  detached: process.platform !== 'win32',",
			"});",
			"child.unref();",
			"fs.writeFileSync(process.env.CHILD_PID_FILE, String(child.pid));",
			"setInterval(() => {}, 1_000_000);",
		].join("\n");
		const spawned = createWorkerSubprocess<{ type: "pong"; id: string }>({
			spawnCommand: { cmd: [process.execPath, "-e", workerScript] },
			env: { ...process.env, CHILD_PID_FILE: childPidFile } as Record<string, string>,
			exitLabel: "eval tree test worker",
			detached: shouldDetachKernel(process.platform),
			unref: false,
		});
		cleanupPids.push(spawned.proc.pid);
		const handle = createWorkerHandle<{ type: "ping"; id: string }, { type: "pong"; id: string }>(spawned, () => {});

		let childPid = 0;
		for (let i = 0; i < 300; i++) {
			try {
				childPid = Number((await Bun.file(childPidFile).text()).trim());
				if (Number.isSafeInteger(childPid) && childPid > 1) break;
			} catch {}
			await Bun.sleep(10);
		}
		if (!childPid) throw new Error("worker did not report its child pid");
		cleanupPids.push(childPid);
		expect(alive(childPid)).toBe(true);

		await handle.terminate();

		await waitForDead(spawned.proc.pid, "eval worker");
		await waitForDead(childPid, "detached browser-like child");
	});
});
