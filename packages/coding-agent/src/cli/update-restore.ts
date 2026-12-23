/**
 * Executes an explicit restore of the one kept previous install.
 *
 * The detached worker runs this in restore mode (`ZETA_UPDATE_JOB=restore`),
 * under the same status and install locks as an install, so a restore is never
 * raced by another installer. The only input is the trusted manifest under
 * `~/.zeta/update/restore/` ({@link readRestorePoint}): no version, URL, or path
 * comes from the UI. A binary point is verified by size and SHA-256 before the
 * swap and by the PATH launcher afterwards; a bun/npm point reinstalls the exact
 * recorded package tuple through the same manager. A command/unsupported point
 * reports why automatic restore is impossible instead of pretending.
 *
 * A successful restore rotates the point to the displaced version, so the
 * restore itself is reversible. "Ready — restart to apply" is the caller's
 * status; nothing restarts the process silently.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { APP_NAME } from "@linxiraos/pi-utils";
import {
	buildBunInstallArgs,
	buildNpmInstallArgs,
	buildNpmUpdateEnv,
	replaceBinaryForUpdate,
	resolveRestoreTarget,
	runInstaller,
	sweepStaleUpdateArtifacts,
	verifyInstalledVersion,
	type UpdateProgressListener,
} from "./update-cli";
import {
	capturePackageRestorePoint,
	clearRestorePoint,
	readRestorePoint,
	restorePointDir,
	stageRestorePayload,
	type BinaryRestorePoint,
	type PackageRestorePoint,
} from "./update-restore-state";

/** How {@link runRestoreCommand} ended. */
export type RestoreOutcome =
	/** The exact `version` is installed again; a restart applies it. */
	| { kind: "restored"; version: string; previousVersion?: string }
	/** The kept point is not something Zeta can restore automatically. */
	| { kind: "unsupported"; reason: string };

export interface RestoreOptions {
	onProgress?: UpdateProgressListener;
	/** Manifest directory override for tests. */
	restoreDir?: string;
	/** Target resolution seam; production resolves the current install from PATH. */
	resolveTarget?: typeof resolveRestoreTarget;
	/** Installed-version seam; production runs the PATH launcher. */
	verify?: typeof verifyInstalledVersion;
	/** Manager seam; production runs the installer on the inherited stdio. */
	install?: (argv: string[], env: Record<string, string | undefined>) => Promise<number>;
}

/**
 * Restore the kept previous install. Never takes a version or URL: the manifest
 * decides everything, and only the exact restored version counts. Throws for
 * real failures (failed swap, failed manager reinstall, or a launcher that does
 * not report the restored version).
 */
export async function runRestoreCommand(options: RestoreOptions = {}): Promise<RestoreOutcome> {
	const dir = options.restoreDir ?? restorePointDir();
	const point = await readRestorePoint(dir);
	if (!point) return { kind: "unsupported", reason: "No restore point is kept." };
	switch (point.kind) {
		case "binary":
			return await restoreBinaryPoint(point, dir, options);
		case "package":
			return await restorePackagePoint(point, dir, options);
		case "command":
			return {
				kind: "unsupported",
				reason: point.reason ?? `Run this command to return to ${point.version}: ${point.command}`,
			};
		case "unsupported":
			return { kind: "unsupported", reason: point.reason };
	}
}

async function restoreBinaryPoint(
	point: BinaryRestorePoint,
	dir: string,
	options: RestoreOptions,
): Promise<RestoreOutcome> {
	const target = await (options.resolveTarget ?? resolveRestoreTarget)();
	if (target.method !== "binary" || target.path === undefined) {
		return {
			kind: "unsupported",
			reason: `This install is now ${describeOwnership(target.method)}; restoring a standalone binary would fight the installer that owns it.`,
		};
	}
	options.onProgress?.({
		phase: "verifying",
		version: point.version,
		method: "binary",
		detail: "Verifying the kept previous launcher…",
	});
	const attempt = `${Date.now()}.${process.pid}`;
	const tempPath = `${target.path}.${attempt}.restore`;
	await stageRestorePayload(point, tempPath, dir);
	options.onProgress?.({
		phase: "installing",
		version: point.version,
		method: "binary",
		detail: `Restoring ${path.basename(target.path)} ${point.version}…`,
	});
	try {
		await fs.chmod(tempPath, 0o755).catch(() => {});
		await replaceBinaryForUpdate({
			targetPath: target.path,
			tempPath,
			backupPath: `${target.path}.${attempt}.bak`,
			expectedVersion: point.version,
			verifyInstalledVersion: version => (options.verify ?? verifyInstalledVersion)(version),
			onVerifying: () =>
				options.onProgress?.({
					phase: "verifying",
					version: point.version,
					method: "binary",
					detail: "Checking the restored launcher…",
				}),
			// Rotate: the displaced current launcher becomes the new restore point.
			previousVersion: target.previousVersion,
			restoreDir: dir,
		});
	} finally {
		await fs.rm(tempPath, { force: true }).catch(() => {});
	}
	await sweepStaleUpdateArtifacts(target.path);
	// The swap verified the target path; PATH is the ADR's acceptance check and
	// also catches a launcher PATH resolves somewhere else.
	const verification = await (options.verify ?? verifyInstalledVersion)(point.version);
	if (!verification.ok) {
		throw new Error(
			`${verification.path ?? APP_NAME} reports ${verification.actual ?? "no version"} instead of ${point.version}`,
		);
	}
	return { kind: "restored", version: point.version, previousVersion: target.previousVersion };
}

async function restorePackagePoint(
	point: PackageRestorePoint,
	dir: string,
	options: RestoreOptions,
): Promise<RestoreOutcome> {
	const target = await (options.resolveTarget ?? resolveRestoreTarget)();
	if (target.method !== point.manager) {
		return {
			kind: "unsupported",
			reason: `This install is now ${describeOwnership(target.method)}, not ${point.manager}; a pinned ${point.manager} install would not restore it.`,
		};
	}
	const displacedVersion = target.previousVersion;
	options.onProgress?.({
		phase: "installing",
		version: point.version,
		method: point.manager,
		detail: `Reinstalling ${point.packages.pkg}@${point.version} with ${point.manager}…`,
	});
	const args =
		point.manager === "bun"
			? buildBunInstallArgs(point.version, point.nativeTag, point.packages, { registry: point.registry })
			: buildNpmInstallArgs(point.version, point.nativeTag, point.packages, { registry: point.registry });
	// A pinned reinstall of an already-published version must not be held back by
	// an ambient release-age gate; the overlay is a no-op on npm without it.
	const env = point.manager === "npm" ? buildNpmUpdateEnv(process.env, true) : process.env;
	const exitCode = await (options.install ?? runInstaller)([point.manager, ...args], env);
	if (exitCode !== 0) throw new Error(`${point.manager} restore failed with exit code ${exitCode}`);
	options.onProgress?.({
		phase: "verifying",
		version: point.version,
		method: point.manager,
		detail: `Checking the launcher ${point.manager} reinstalled…`,
	});
	const verification = await (options.verify ?? verifyInstalledVersion)(point.version);
	if (!verification.ok) {
		throw new Error(
			`${verification.path ?? APP_NAME} reports ${verification.actual ?? "no version"} instead of ${point.version}`,
		);
	}
	// Rotate: the manager install this restore displaced becomes the new point.
	// The point we just restored from is spent either way, so drop it when the
	// displaced version cannot be captured as an exact semver.
	const rotated = await capturePackageRestorePoint({
		manager: point.manager,
		version: displacedVersion,
		packages: point.packages,
		nativeTag: point.nativeTag,
		registry: point.registry,
		dir,
	});
	if (!rotated) await clearRestorePoint(dir);
	return { kind: "restored", version: point.version, previousVersion: displacedVersion };
}

/** Human-readable owner for an unsupported-ownership message. */
function describeOwnership(method: string): string {
	return method === "binary" ? "a standalone binary install" : `managed by ${method}`;
}
