import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { VERSION } from "@linxiraos/pi-utils";
import {
	describeAutoUpdate,
	estimateTransfer,
	isFinalUpdatePhase,
	parseUpdateStatus,
	readUpdateStatus,
	UPDATE_STATUS_SCHEMA,
	updateLogPath,
	updateStatusPath,
	UpdateStatusWriter,
	type UpdateStatus,
} from "../../src/cli/update-status";

const NEWER = "999.0.0";

describe("update status v1 compatibility", () => {
	it("accepts the legacy shape and maps its done phase to ready", () => {
		const status = parseUpdateStatus(
			JSON.stringify({ phase: "done", target: NEWER, version: NEWER, received: 5, total: 10, at: 1_000 }),
		);
		expect(status).toEqual({
			schema: 1,
			job: "install",
			phase: "ready",
			target: NEWER,
			version: NEWER,
			received: 5,
			total: 10,
			at: 1_000,
		});
	});

	it("accepts every v1 phase and drops unknown fields", () => {
		for (const phase of ["checking", "downloading", "installing", "current", "failed"]) {
			expect(parseUpdateStatus(JSON.stringify({ phase, at: 1, extra: true }))?.phase).toBe(phase as never);
		}
		const parsed = parseUpdateStatus(JSON.stringify({ phase: "checking", at: 1, extra: "ignored" }));
		expect(parsed).not.toHaveProperty("extra");
	});
});

describe("update status v2 model", () => {
	it("round-trips every field through the parser", () => {
		const status: UpdateStatus = {
			schema: UPDATE_STATUS_SCHEMA,
			job: "restore",
			phase: "downloading",
			target: NEWER,
			version: "1.5.38",
			previousVersion: "1.5.37",
			received: 512,
			total: 1_024,
			speed: 128,
			etaSeconds: 4,
			startedAt: 900,
			method: "binary",
			detail: "Downloading zeta-linux-x64…",
			restore: { available: true, version: "1.5.37", method: "binary" },
			at: 1_000,
		};
		expect(parseUpdateStatus(JSON.stringify(status))).toEqual(status);
	});

	it("rejects an unknown phase, schema, or a missing stamp", () => {
		expect(parseUpdateStatus(JSON.stringify({ phase: "sleeping", at: 1 }))).toBeUndefined();
		expect(parseUpdateStatus(JSON.stringify({ schema: 9, phase: "ready", at: 1 }))).toBeUndefined();
		expect(parseUpdateStatus(JSON.stringify({ schema: 2, phase: "ready" }))).toBeUndefined();
		expect(parseUpdateStatus("{not json")).toBeUndefined();
		expect(parseUpdateStatus(JSON.stringify({ phase: "ready", at: 1 }))?.phase).toBe("ready");
	});

	it("keeps an unknown method and malformed restore summary out instead of failing the file", () => {
		const parsed = parseUpdateStatus(
			JSON.stringify({
				schema: 2,
				phase: "ready",
				method: "unknown",
				restore: { available: "yes" },
				at: 1,
			}),
		);
		expect(parsed?.method).toBeUndefined();
		expect(parsed?.restore).toBeUndefined();
		expect(parsed?.phase).toBe("ready");
	});

	it("treats the final phases as final", () => {
		expect(isFinalUpdatePhase("ready")).toBe(true);
		expect(isFinalUpdatePhase("current")).toBe(true);
		expect(isFinalUpdatePhase("available")).toBe(true);
		expect(isFinalUpdatePhase("failed")).toBe(true);
		expect(isFinalUpdatePhase("downloading")).toBe(false);
		expect(isFinalUpdatePhase("verifying")).toBe(false);
		expect(isFinalUpdatePhase("restoring")).toBe(false);
	});
});

describe("describeAutoUpdate banner", () => {
	const at = Date.now();
	const base = { at };

	it("shows progress for every running phase and a fraction only with a known total", () => {
		expect(describeAutoUpdate({ phase: "checking", target: NEWER, at })).toEqual({
			phase: "updating",
			version: NEWER,
		});
		expect(describeAutoUpdate({ phase: "verifying", version: NEWER, at })).toEqual({
			phase: "updating",
			version: NEWER,
		});
		expect(describeAutoUpdate({ phase: "installing", version: NEWER, at })).toEqual({
			phase: "updating",
			version: NEWER,
		});
		expect(describeAutoUpdate({ phase: "restoring", version: NEWER, at })).toEqual({
			phase: "updating",
			version: NEWER,
		});
		expect(describeAutoUpdate({ phase: "downloading", version: NEWER, received: 25, total: 100, ...base })).toEqual({
			phase: "updating",
			version: NEWER,
			fraction: 0.25,
		});
		expect(describeAutoUpdate({ phase: "downloading", version: NEWER, received: 25, ...base })).toEqual({
			phase: "updating",
			version: NEWER,
			fraction: undefined,
		});
	});

	it("maps terminal phases", () => {
		expect(describeAutoUpdate({ phase: "available", version: NEWER, ...base })).toEqual({
			phase: "available",
			version: NEWER,
		});
		expect(describeAutoUpdate({ phase: "failed", target: NEWER, ...base })).toEqual({
			phase: "failed",
			version: NEWER,
		});
		expect(describeAutoUpdate({ phase: "current", target: NEWER, ...base })).toBeNull();
	});

	it("calls an install ready only when it is newer, but always calls a restore ready", () => {
		expect(describeAutoUpdate({ phase: "ready", version: NEWER, ...base })).toEqual({
			phase: "ready",
			version: NEWER,
		});
		expect(describeAutoUpdate({ phase: "ready", version: VERSION, ...base })).toBeNull();
		expect(describeAutoUpdate({ phase: "ready", job: "restore", version: "0.0.1", ...base })).toEqual({
			phase: "ready",
			version: "0.0.1",
		});
		expect(describeAutoUpdate({ phase: "done", version: NEWER, ...base })).toEqual({
			phase: "ready",
			version: NEWER,
		});
	});

	it("shows nothing when no version is named", () => {
		expect(describeAutoUpdate({ phase: "checking", at })).toBeNull();
	});
});

describe("transfer estimate", () => {
	it("computes speed and ETA from cumulative samples", () => {
		expect(estimateTransfer({ received: 0, at: 1_000 }, { received: 1_000, at: 3_000 }, 5_000)).toEqual({
			speed: 500,
			etaSeconds: 8,
		});
	});

	it("reports no speed for a first or stalled sample and no ETA without a total", () => {
		expect(estimateTransfer({ received: 100, at: 1_000 }, { received: 100, at: 2_000 })).toEqual({});
		expect(estimateTransfer({ received: 0, at: 1_000 }, { received: 0, at: 1_000 })).toEqual({});
		expect(estimateTransfer({ received: 0, at: 0 }, { received: 500, at: 1_000 })).toEqual({
			speed: 500,
			etaSeconds: undefined,
		});
		expect(estimateTransfer({ received: 0, at: 0 }, { received: 500, at: 1_000 }, 500)).toEqual({
			speed: 500,
			etaSeconds: undefined,
		});
	});
});

describe("status writer", () => {
	const dirs: string[] = [];

	afterEach(async () => {
		await Promise.all(dirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
	});

	async function statusFile(): Promise<string> {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-status-writer-"));
		dirs.push(dir);
		return path.join(dir, "auto-update.json");
	}

	it("stamps schema 2, job, start time, and target on every write", async () => {
		const file = await statusFile();
		let clock = 10_000;
		const writer = new UpdateStatusWriter(file, NEWER, "install", { now: () => clock });
		clock = 12_000;
		await writer.put({ phase: "checking" });

		const status = await readUpdateStatus(file);
		expect(status).toMatchObject({
			schema: 2,
			job: "install",
			phase: "checking",
			target: NEWER,
			startedAt: 10_000,
			at: 12_000,
		});
	});

	it("records speed and ETA only for spaced download samples, with phase transitions always written", async () => {
		const file = await statusFile();
		let clock = 0;
		const writer = new UpdateStatusWriter(file, NEWER, "install", { now: () => clock });

		clock = 0;
		await writer.progress({ phase: "downloading", version: NEWER, received: 0, total: 4_000 });
		expect(await readUpdateStatus(file)).toMatchObject({ phase: "downloading", received: 0, total: 4_000 });

		// Same phase inside the throttle window: dropped.
		clock = 100;
		await writer.progress({ phase: "downloading", version: NEWER, received: 1_000, total: 4_000 });
		expect((await readUpdateStatus(file))?.received).toBe(0);

		clock = 2_000;
		await writer.progress({ phase: "downloading", version: NEWER, received: 2_000, total: 4_000 });
		const downloading = await readUpdateStatus(file);
		expect(downloading).toMatchObject({ received: 2_000, total: 4_000, speed: 1_000, etaSeconds: 2 });

		// A phase change is never throttled.
		clock = 2_100;
		await writer.progress({
			phase: "verifying",
			version: NEWER,
			detail: "Verifying the downloaded build (SHA-256)…",
		});
		const verifying = await readUpdateStatus(file);
		expect(verifying).toMatchObject({ phase: "verifying", detail: "Verifying the downloaded build (SHA-256)…" });
		expect(verifying?.received).toBeUndefined();
		expect(verifying?.speed).toBeUndefined();

		// The final sample of a download is written even inside the throttle window.
		clock = 2_150;
		await writer.progress({ phase: "downloading", version: NEWER, received: 4_000, total: 4_000 });
		expect(await readUpdateStatus(file)).toMatchObject({ phase: "downloading", received: 4_000 });
	});

	it("keeps the last method for later phase writes and never fabricates a fraction for installs", async () => {
		const file = await statusFile();
		let clock = 0;
		const writer = new UpdateStatusWriter(file, NEWER, "install", { now: () => clock });
		await writer.progress({ phase: "downloading", version: NEWER, received: 0, total: 10, method: "binary" });
		clock = 500;
		await writer.progress({ phase: "installing", version: NEWER, method: "binary", detail: "Replacing zeta…" });
		const installing = await readUpdateStatus(file);
		expect(installing).toMatchObject({ phase: "installing", method: "binary", detail: "Replacing zeta…" });
		expect(installing?.total).toBeUndefined();
		expect(installing?.received).toBeUndefined();
	});

	it("writes a restore job's final ready status", async () => {
		const file = await statusFile();
		const writer = new UpdateStatusWriter(file, undefined, "restore");
		await writer.put({
			phase: "ready",
			version: "1.5.37",
			previousVersion: VERSION,
			restore: { available: false, reason: "The point was spent." },
		});
		expect(await readUpdateStatus(file)).toMatchObject({
			schema: 2,
			job: "restore",
			phase: "ready",
			version: "1.5.37",
			restore: { available: false, reason: "The point was spent." },
		});
	});

	it("reads nothing from a missing file", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-status-missing-"));
		dirs.push(dir);
		expect(await readUpdateStatus(path.join(dir, "absent.json"))).toBeUndefined();
	});
});

describe("status paths", () => {
	it("keeps the status file and log together under the update state dir", () => {
		expect(path.dirname(updateStatusPath())).toBe(path.dirname(updateLogPath()));
		expect(path.basename(updateStatusPath())).toBe("auto-update.json");
		expect(path.basename(updateLogPath())).toBe("auto-update.log");
	});
});
