/**
 * The one verified previous install kept for an explicit restore
 * (`~/.zeta/update/restore/`).
 *
 * A manifest describes exactly one restore point: a copied binary launcher
 * with its SHA-256 and size, an exact manager/version/package tuple, or an
 * explicit command/unsupported entry for a manager that cannot be pinned
 * automatically. The directory is bounded to the manifest and at most one
 * payload; writing a new point removes the previous payload.
 *
 * Restore execution treats the manifest as trusted input, so every field is
 * validated here: a payload is a plain basename inside the restore directory
 * (never a path), versions are build semver, the digest is lowercase SHA-256,
 * and package/registry fields cannot become arbitrary arguments. A malformed or
 * edited file reads as "no restore point" instead of an error.
 */
import * as fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import * as path from "node:path";
import { isEnoent, isRecord, logger } from "@linxiraos/pi-utils";
import { replaceFileAtomically } from "../utils/atomic-file";
import { isBuildVersion } from "./build-service";
import { updateStateDir, type UpdateMethod, type UpdateRestoreSummary } from "./update-status";

/** Manifest schema; bump with a reader that accepts the previous shape. */
export const RESTORE_POINT_SCHEMA = 1;

const MANIFEST_FILE = "manifest.json";
const SHA256_HEX = /^[0-9a-f]{64}$/;
// npm names: optional scope, then a lowercase name; no spaces, flags, or separators.
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
// Release-matrix platform leaf, e.g. `linux-x64`, `win32-arm64`, `linux-musl-x64`.
const NATIVE_TAG = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;
const RESTORE_METHODS: Record<string, UpdateMethod> = {
	binary: "binary",
	bun: "bun",
	npm: "npm",
	brew: "brew",
	mise: "mise",
	nix: "nix",
};

/** Where the single restore point lives, beside the update status file. */
export function restorePointDir(): string {
	return path.join(updateStateDir(), "restore");
}

function restorePointManifestPath(dir = restorePointDir()): string {
	return path.join(dir, MANIFEST_FILE);
}

/** The exact previous install a restore point returns to. */
export interface RestorePointBase {
	schema: typeof RESTORE_POINT_SCHEMA;
	/** Exact installed version this point returns to. */
	version: string;
	capturedAt: number;
}

/** A copied previous launcher, verified by size and SHA-256. */
export interface BinaryRestorePoint extends RestorePointBase {
	kind: "binary";
	method: "binary";
	/** Payload basename inside the restore directory. Never a path. */
	file: string;
	size: number;
	sha256: string;
}

/** A bun/npm install restored by reinstalling the exact package tuple. */
export interface PackageRestorePoint extends RestorePointBase {
	kind: "package";
	method: "bun" | "npm";
	manager: "bun" | "npm";
	packages: { pkg: string; natives: string };
	nativeTag: string;
	/** Registry the checking process resolved the version from. */
	registry: string;
}

/** A manager that can return to the version only through an explicit command. */
export interface CommandRestorePoint extends RestorePointBase {
	kind: "command";
	method: "brew" | "mise" | "nix";
	command: string;
	reason?: string;
}

/** An update that changed ownership, or a manager that cannot pin a version. */
export interface UnsupportedRestorePoint {
	schema: typeof RESTORE_POINT_SCHEMA;
	kind: "unsupported";
	method: UpdateMethod;
	/** Exact previous version when it is known. */
	version?: string;
	capturedAt: number;
	reason: string;
	command?: string;
}

export type RestorePoint = BinaryRestorePoint | PackageRestorePoint | CommandRestorePoint | UnsupportedRestorePoint;

/** Whether a payload `file` is a bare name this directory may hold. */
export function isRestorePayloadBasename(file: string): boolean {
	return (
		file.length > 0 &&
		file.length <= 128 &&
		file !== "." &&
		file !== ".." &&
		file !== MANIFEST_FILE &&
		!file.includes("/") &&
		!file.includes("\\") &&
		!file.includes("\0")
	);
}

function isFiniteTimestamp(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isSingleLineText(value: unknown, maxLength = 500): value is string {
	return typeof value === "string" && value.length > 0 && value.length <= maxLength && !/[\0\r\n]/.test(value);
}

function isRegistryUrl(value: unknown): value is string {
	if (typeof value !== "string" || value.length === 0) return false;
	try {
		const url = new URL(value);
		return (url.protocol === "https:" || url.protocol === "http:") && url.username === "" && url.password === "";
	} catch {
		return false;
	}
}

function isPackageTuple(value: unknown): value is { pkg: string; natives: string } {
	return (
		isRecord(value) &&
		typeof value.pkg === "string" &&
		PACKAGE_NAME.test(value.pkg) &&
		typeof value.natives === "string" &&
		PACKAGE_NAME.test(value.natives)
	);
}

function basePoint(value: Record<string, unknown>): RestorePointBase | undefined {
	if (value.schema !== RESTORE_POINT_SCHEMA) return undefined;
	if (typeof value.version !== "string" || !isBuildVersion(value.version)) return undefined;
	if (!isFiniteTimestamp(value.capturedAt)) return undefined;
	return { schema: RESTORE_POINT_SCHEMA, version: value.version, capturedAt: value.capturedAt };
}

/**
 * Check a parsed manifest. Undefined for anything that could not safely be
 * executed later: a non-semver version, a payload name that is not a plain
 * basename, an invalid digest/size, or package/manager fields that are not the
 * exact values the installer accepts.
 */
export function validateRestorePoint(value: unknown): RestorePoint | undefined {
	if (!isRecord(value)) return undefined;
	const base = basePoint(value);
	if (!base) return undefined;
	switch (value.kind) {
		case "binary": {
			if (value.method !== "binary") return undefined;
			if (typeof value.file !== "string" || !isRestorePayloadBasename(value.file)) return undefined;
			if (typeof value.sha256 !== "string" || !SHA256_HEX.test(value.sha256)) return undefined;
			if (typeof value.size !== "number" || !Number.isSafeInteger(value.size) || value.size <= 0) return undefined;
			return { ...base, kind: "binary", method: "binary", file: value.file, size: value.size, sha256: value.sha256 };
		}
		case "package": {
			if (value.method !== "bun" && value.method !== "npm") return undefined;
			if (value.manager !== value.method) return undefined;
			if (!isPackageTuple(value.packages)) return undefined;
			if (typeof value.nativeTag !== "string" || !NATIVE_TAG.test(value.nativeTag)) return undefined;
			if (!isRegistryUrl(value.registry)) return undefined;
			return {
				...base,
				kind: "package",
				method: value.method,
				manager: value.method,
				packages: { pkg: value.packages.pkg, natives: value.packages.natives },
				nativeTag: value.nativeTag,
				registry: value.registry,
			};
		}
		case "command": {
			if (value.method !== "brew" && value.method !== "mise" && value.method !== "nix") return undefined;
			if (!isSingleLineText(value.command)) return undefined;
			if (value.reason !== undefined && !isSingleLineText(value.reason)) return undefined;
			return {
				...base,
				kind: "command",
				method: value.method,
				command: value.command,
				...(value.reason !== undefined ? { reason: value.reason } : {}),
			};
		}
		case "unsupported": {
			const method = typeof value.method === "string" ? RESTORE_METHODS[value.method] : undefined;
			if (!method || !isSingleLineText(value.reason)) return undefined;
			if (value.command !== undefined && !isSingleLineText(value.command)) return undefined;
			if (value.version !== undefined && (typeof value.version !== "string" || !isBuildVersion(value.version))) {
				return undefined;
			}
			return {
				schema: RESTORE_POINT_SCHEMA,
				kind: "unsupported",
				method,
				capturedAt: value.capturedAt as number,
				reason: value.reason,
				...(value.version !== undefined ? { version: value.version } : {}),
				...(value.command !== undefined ? { command: value.command } : {}),
			};
		}
		default:
			return undefined;
	}
}

/** Parse a manifest document; undefined for malformed JSON or invalid fields. */
export function parseRestorePoint(text: string): RestorePoint | undefined {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return undefined;
	}
	return validateRestorePoint(value);
}

/** The kept restore point; undefined when absent, malformed, or mid-write. */
export async function readRestorePoint(dir = restorePointDir()): Promise<RestorePoint | undefined> {
	const file = restorePointManifestPath(dir);
	try {
		return parseRestorePoint(await fs.readFile(file, "utf8"));
	} catch (err) {
		if (!isEnoent(err)) logger.debug("restore: manifest unreadable", { file, error: String(err) });
		return undefined;
	}
}

async function writeManifestAtomically(point: RestorePoint, dir: string): Promise<void> {
	await fs.mkdir(dir, { recursive: true });
	const file = restorePointManifestPath(dir);
	const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
	try {
		await fs.writeFile(temp, JSON.stringify(point), { mode: 0o600 });
		await replaceFileAtomically(temp, file);
	} finally {
		await fs.rm(temp, { force: true }).catch(() => {});
	}
}

/** Remove every payload except `keep` (and the manifest); leaves directories alone. */
async function removeRestorePayloads(dir: string, keep: string | undefined): Promise<void> {
	let entries;
	try {
		entries = await fs.readdir(dir, { withFileTypes: true });
	} catch (err) {
		if (isEnoent(err)) return;
		throw err;
	}
	for (const entry of entries) {
		if (entry.name === MANIFEST_FILE || entry.name === keep) continue;
		if (!entry.isFile() && !entry.isSymbolicLink()) continue;
		await fs.rm(path.join(dir, entry.name), { force: true }).catch(() => {});
	}
}

/**
 * Publish a point: write the manifest atomically, then remove payloads from
 * the previous point. A binary payload must already exist at `keep` inside
 * `dir` and be described by the manifest.
 */
async function publishRestorePoint(point: RestorePoint, dir: string): Promise<void> {
	await writeManifestAtomically(point, dir);
	await removeRestorePayloads(dir, point.kind === "binary" ? point.file : undefined);
}

/** Remove the restore point (manifest and payloads). */
export async function clearRestorePoint(dir = restorePointDir()): Promise<void> {
	let entries;
	try {
		entries = await fs.readdir(dir, { withFileTypes: true });
	} catch (err) {
		if (isEnoent(err)) return;
		throw err;
	}
	for (const entry of entries) {
		if (!entry.isFile() && !entry.isSymbolicLink()) continue;
		await fs.rm(path.join(dir, entry.name), { force: true }).catch(() => {});
	}
}

async function digestFile(file: string): Promise<{ size: number; sha256: string }> {
	const hash = new Bun.SHA256();
	let size = 0;
	for await (const chunk of createReadStream(file)) {
		hash.update(chunk as Buffer);
		size += (chunk as Buffer).byteLength;
	}
	return { size, sha256: hash.digest("hex") };
}

/**
 * Copy the verified previous launcher `backupPath` into the restore directory
 * as this install's one restore point. Never throws: a failure records an
 * explicit unavailable point and returns its summary so the update itself still
 * succeeds.
 */
export async function captureBinaryRestorePoint(options: {
	backupPath: string;
	/** Version the backup reports; must be the exact install being replaced. */
	version: string;
	dir?: string;
}): Promise<UpdateRestoreSummary | undefined> {
	const dir = options.dir ?? restorePointDir();
	const capturedAt = Date.now();
	try {
		if (!isBuildVersion(options.version)) throw new Error(`invalid previous version ${options.version}`);
		// One deterministic name keeps the directory bounded to one payload;
		// Windows keeps .exe so the staged copy is recognizable to tools.
		const file = `zeta-${options.version}${process.platform === "win32" ? ".exe" : ".bin"}`;
		if (!isRestorePayloadBasename(file)) throw new Error(`unsafe restore payload name ${file}`);
		await fs.mkdir(dir, { recursive: true });
		const target = path.join(dir, file);
		const temp = path.join(dir, `.${file}.${process.pid}.tmp`);
		try {
			await fs.copyFile(options.backupPath, temp);
			await fs.chmod(temp, 0o600).catch(() => {});
			const digest = await digestFile(temp);
			if (digest.size <= 0) throw new Error("previous launcher is empty");
			await replaceFileAtomically(temp, target);
			const point: BinaryRestorePoint = {
				schema: RESTORE_POINT_SCHEMA,
				kind: "binary",
				method: "binary",
				version: options.version,
				capturedAt,
				file,
				size: digest.size,
				sha256: digest.sha256,
			};
			const valid = validateRestorePoint(point);
			if (!valid) throw new Error("captured restore point failed validation");
			await publishRestorePoint(valid, dir);
			return restorePointSummary(valid);
		} finally {
			await fs.rm(temp, { force: true }).catch(() => {});
		}
	} catch (err) {
		logger.warn("restore: could not keep the previous launcher", {
			error: err instanceof Error ? err.message : String(err),
		});
		return await recordUnsupportedRestorePoint({
			method: "binary",
			version: isBuildVersion(options.version) ? options.version : undefined,
			reason: `Could not keep the previous launcher: ${err instanceof Error ? err.message : String(err)}`,
			dir,
			capturedAt,
		});
	}
}

/** Record the exact bun/npm tuple used by the install being replaced. */
export async function capturePackageRestorePoint(options: {
	manager: "bun" | "npm";
	version: string;
	packages: { pkg: string; natives: string };
	nativeTag: string;
	registry: string;
	dir?: string;
}): Promise<UpdateRestoreSummary | undefined> {
	const point: PackageRestorePoint = {
		schema: RESTORE_POINT_SCHEMA,
		kind: "package",
		method: options.manager,
		manager: options.manager,
		version: options.version,
		capturedAt: Date.now(),
		packages: options.packages,
		nativeTag: options.nativeTag,
		registry: options.registry,
	};
	const valid = validateRestorePoint(point);
	if (!valid) {
		logger.warn("restore: refusing an invalid package restore point", { method: options.manager });
		return undefined;
	}
	try {
		await publishRestorePoint(valid, options.dir ?? restorePointDir());
		return restorePointSummary(valid);
	} catch (err) {
		logger.warn("restore: could not record the package restore point", {
			error: err instanceof Error ? err.message : String(err),
		});
		return undefined;
	}
}

/** Record a manager's exact manual restore command (never executed by Zeta). */
export async function recordCommandRestorePoint(options: {
	method: "brew" | "mise" | "nix";
	version: string;
	command: string;
	reason?: string;
	dir?: string;
}): Promise<UpdateRestoreSummary | undefined> {
	const point: CommandRestorePoint = {
		schema: RESTORE_POINT_SCHEMA,
		kind: "command",
		method: options.method,
		version: options.version,
		capturedAt: Date.now(),
		command: options.command,
		...(options.reason !== undefined ? { reason: options.reason } : {}),
	};
	const valid = validateRestorePoint(point);
	if (!valid) return undefined;
	try {
		await publishRestorePoint(valid, options.dir ?? restorePointDir());
		return restorePointSummary(valid);
	} catch (err) {
		logger.warn("restore: could not record the restore command", { error: String(err) });
		return undefined;
	}
}

/**
 * Record that this install cannot restore itself (a manager that does not pin
 * versions, or an ownership-changing takeover/repair). This replaces any older
 * binary/package point so the page never advertises a restore that would lie.
 */
export async function recordUnsupportedRestorePoint(options: {
	method: UpdateMethod;
	version?: string;
	reason: string;
	command?: string;
	dir?: string;
	capturedAt?: number;
}): Promise<UpdateRestoreSummary | undefined> {
	const point: UnsupportedRestorePoint = {
		schema: RESTORE_POINT_SCHEMA,
		kind: "unsupported",
		method: options.method,
		capturedAt: options.capturedAt ?? Date.now(),
		reason: options.reason,
		...(options.version !== undefined ? { version: options.version } : {}),
		...(options.command !== undefined ? { command: options.command } : {}),
	};
	const valid = validateRestorePoint(point);
	if (!valid) {
		logger.warn("restore: could not encode an unavailable restore point", { method: options.method });
		return undefined;
	}
	try {
		await publishRestorePoint(valid, options.dir ?? restorePointDir());
		return restorePointSummary(valid);
	} catch (err) {
		logger.warn("restore: could not mark restore unavailable", { error: String(err) });
		return undefined;
	}
}

/** The status projection of a point: automatic restore, manual command, or unavailable. */
export function restorePointSummary(point: RestorePoint): UpdateRestoreSummary {
	if (point.kind === "binary" || point.kind === "package") {
		return { available: true, version: point.version, method: point.method };
	}
	return {
		available: false,
		...(point.version !== undefined ? { version: point.version } : {}),
		method: point.method,
		reason: point.kind === "unsupported" ? point.reason : (point.reason ?? "Restore requires an explicit command."),
		...(point.command !== undefined ? { command: point.command } : {}),
	};
}

/** The kept point's status projection; undefined when none is kept. */
export async function readRestorePointSummary(dir = restorePointDir()): Promise<UpdateRestoreSummary | undefined> {
	const point = await readRestorePoint(dir);
	if (!point) return undefined;
	if (point.kind === "binary") {
		// A deleted or truncated payload cannot be restored; say so now instead of
		// advertising a point that fails only when the user asks for it.
		try {
			const stat = await fs.lstat(path.join(dir, point.file));
			if (!stat.isFile() || stat.size !== point.size) {
				return {
					available: false,
					version: point.version,
					method: "binary",
					reason: "The kept previous launcher is missing or incomplete.",
				};
			}
		} catch {
			return {
				available: false,
				version: point.version,
				method: "binary",
				reason: "The kept previous launcher is missing or incomplete.",
			};
		}
	}
	return restorePointSummary(point);
}

/**
 * Copy and verify a binary point's payload to `destinationPath`. Throws (and
 * removes the destination) when the payload is missing, not a regular file,
 * or differs in size or SHA-256 from the manifest.
 */
export async function stageRestorePayload(
	point: BinaryRestorePoint,
	destinationPath: string,
	dir = restorePointDir(),
): Promise<void> {
	const valid = validateRestorePoint(point);
	if (!valid || valid.kind !== "binary") throw new Error("Invalid restore point payload");
	const payload = path.resolve(dir, valid.file);
	if (path.dirname(payload) !== path.resolve(dir) || path.basename(payload) !== valid.file) {
		throw new Error("Restore payload is outside the update state directory");
	}
	let stat;
	try {
		stat = await fs.lstat(payload);
	} catch {
		throw new Error("The kept previous launcher is missing");
	}
	if (!stat.isFile()) throw new Error("The kept previous launcher is not a regular file");
	try {
		await fs.copyFile(payload, destinationPath);
		const digest = await digestFile(destinationPath);
		if (digest.size !== valid.size || digest.sha256 !== valid.sha256) {
			throw new Error("The kept previous launcher does not match its recorded size and SHA-256");
		}
	} catch (err) {
		await fs.rm(destinationPath, { force: true }).catch(() => {});
		throw err;
	}
}
