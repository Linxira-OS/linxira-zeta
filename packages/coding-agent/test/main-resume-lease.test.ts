import { describe, expect, it } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { resumeLeaseRefusal } from "../src/main";

const SESSION_STORAGE_MODULE = path.join(import.meta.dir, "../src/session/session-storage.ts");

/** Another process that holds `sessionId`'s lease until stdin closes. */
async function spawnLeaseOwner(tempDir: TempDir, sessionId: string) {
	const script = tempDir.join("owner.ts");
	await Bun.write(
		script,
		[
			`import { FileSessionStorage } from ${JSON.stringify(SESSION_STORAGE_MODULE)};`,
			"const release = new FileSessionStorage().claimSession(process.argv[2], process.argv[3]);",
			'process.stdout.write(release ? "claimed\\n" : "refused\\n");',
			"for await (const _ of console) {}",
		].join("\n"),
	);
	const child = Bun.spawn([process.execPath, script, sessionId, tempDir.join("owner.jsonl")], {
		stdin: "pipe",
		stdout: "pipe",
		stderr: "pipe",
		env: process.env,
	});
	const reader = child.stdout.getReader();
	const { value } = await reader.read();
	reader.releaseLock();
	expect(new TextDecoder().decode(value).trim()).toBe("claimed");
	return child;
}

describe("startup resume lease preflight", () => {
	it("refuses a transcript leased by another process and allows it once released", async () => {
		using tempDir = TempDir.createSync("@pi-startup-resume-lease-");
		const sessionId = `startup-resume-${process.pid}-${Bun.nanoseconds()}`;
		const sessionPath = tempDir.join("resume.jsonl");
		await Bun.write(
			sessionPath,
			`${JSON.stringify({
				type: "session",
				version: 4,
				id: sessionId,
				segmentId: sessionId,
				conversationId: sessionId,
				timestamp: new Date().toISOString(),
				createdAt: new Date().toISOString(),
				cwd: tempDir.path(),
			})}\n`,
		);
		const manager = { getSessionId: () => sessionId, getSessionFile: () => sessionPath };
		const owner = await spawnLeaseOwner(tempDir, sessionId);
		try {
			const refusal = resumeLeaseRefusal(manager, {
				resume: sessionId,
				continue: false,
				fork: undefined,
				noSession: false,
			});
			expect(refusal).toContain("running in another zetacode process");
			expect(
				resumeLeaseRefusal(manager, { resume: undefined, continue: false, fork: "all", noSession: false }),
			).toBeUndefined();
		} finally {
			owner.stdin.end();
			await owner.exited;
		}
		expect(
			resumeLeaseRefusal(manager, { resume: sessionId, continue: false, fork: undefined, noSession: false }),
		).toBeUndefined();
	}, 30_000);
});
