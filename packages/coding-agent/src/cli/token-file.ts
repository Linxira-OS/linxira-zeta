/**
 * Bearer-token file helpers shared by the auth broker and auth gateway CLIs.
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isEnoent } from "@linxiraos/pi-utils";

/** Read a token file; `null` when it is missing or blank. */
export async function readTokenFile(file: string): Promise<string | null> {
	try {
		const raw = await fs.readFile(file, "utf8");
		const trimmed = raw.trim();
		return trimmed.length > 0 ? trimmed : null;
	} catch (err) {
		if (isEnoent(err)) return null;
		throw err;
	}
}

/**
 * Atomically create a token file readable only by the current user, refusing
 * to clobber an existing file. Returns `false` when the file already exists
 * (`EEXIST`) so concurrent first starts can re-read the winner's token instead
 * of racing it.
 */
export async function createTokenFileExclusive(file: string, token: string): Promise<boolean> {
	await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
	try {
		// `wx` = O_CREAT | O_EXCL — fails with EEXIST if the file is already there.
		await fs.writeFile(file, token, { flag: "wx", mode: 0o600 });
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
		throw err;
	}
	try {
		await fs.chmod(file, 0o600);
	} catch {
		// Best-effort (e.g. Windows).
	}
	return true;
}

/** Write a token file readable only by the current user. */
export async function writeTokenFile(file: string, token: string): Promise<void> {
	await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
	await fs.writeFile(file, token, { mode: 0o600 });
	try {
		await fs.chmod(file, 0o600);
	} catch {
		// Best-effort (e.g. Windows).
	}
}

/** Generate a random URL-safe bearer token. */
export function generateToken(): string {
	return crypto.randomBytes(32).toString("base64url");
}

function pause(ms: number): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

/**
 * Return the existing token file, or atomically publish `token` as the first
 * one. A concurrent creator can expose the file between exclusive creation and
 * its first write; losers re-read until the winner's content is visible instead
 * of overwriting it with a second token.
 */
export async function ensureTokenFile(file: string, token = generateToken()): Promise<string> {
	const existing = await readTokenFile(file);
	if (existing) return existing;
	if (await createTokenFileExclusive(file, token)) return token;
	for (let attempt = 0; attempt < 100; attempt += 1) {
		const fromRace = await readTokenFile(file);
		if (fromRace) return fromRace;
		await pause(5);
	}
	// Last resort after a vanished or permanently empty file: keep the CLI
	// usable with a token; a healthy winner is already visible by now.
	await writeTokenFile(file, token);
	return token;
}
