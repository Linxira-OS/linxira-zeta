/**
 * `zeta serve` instance registry — the discovery half of multi-surface
 * coexistence (desktop shell, `zeta serve`, `zeta-d`).
 *
 * Rules, deliberately minimal:
 *
 * - One registration file (`~/.zeta/serve.json`, `0600`, user-private dir)
 *   describes the **most recently started** serve instance:
 *   `{ pid, webUrl, statsUrl, gatewayUrl, version, startedAt, cwd }`.
 * - The file is a *hint*, never the authority: liveness comes from the pid and
 *   identity comes from `GET /api/server/identity` on the instance's own URL
 *   (see `./web-gateway/identity.ts`). A file whose pid is gone is stale and is
 *   removed on the next discovery; a wedged/unresponsive pid is not killed —
 *   the bind failure stays the operator's error to see.
 * - Same version + healthy → the newcomer reuses instead of fighting for the
 *   port. Different version → the newcomer refuses the port with options.
 *   "Healthy" means the identity endpoint answers; the fallback-pages bundle
 *   is optional and never makes an otherwise live instance un-reusable.
 *
 * The Electron shell cannot import this module (separate npm project, no
 * workspace dependency); `desktop/src/serve-discovery.ts` carries the same
 * semantics over the same file and endpoint. Keep the two in step.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { getBaseConfigRoot } from "@linxiraos/pi-utils";
import { SERVE_IDENTITY_PATH, type ServeIdentity } from "./web-gateway/identity";
import type { PagesPrivateResources } from "./pages-host/private-resources.js";

/** Env override for the registry file (tests, portable installs). */
export const SERVE_REGISTRY_ENV = "ZETA_SERVE_REGISTRY";

/** Registry file name inside the config root (`~/.zeta`). */
export const SERVE_REGISTRY_FILE = "serve.json";

/**
 * Per-instance registration directory. `serve.json` remains the "most recently
 * started" compatibility record the desktop shell reads; every live instance
 * also publishes `<pid>.json` here so discovery can see more than one backend
 * (different port sets) instead of silently picking the last writer.
 */
export const SERVE_INSTANCE_DIR = "serve";

/** Env override for the per-instance directory (tests, portable installs). */
export const SERVE_INSTANCE_DIR_ENV = "ZETA_SERVE_INSTANCE_DIR";

/** Probe budget: loopback identity must answer fast or the instance is unwell. */
export const SERVE_PROBE_TIMEOUT_MS = 1500;

/** A published serve instance. */
export interface ServeRegistration {
	pid: number;
	webUrl: string;
	statsUrl: string;
	gatewayUrl: string | null;
	version: string;
	startedAt: string;
	/** Working directory the instance was started in (workspace of its UI). */
	cwd: string;
	/**
	 * One-time open-bridge secret of a desktop-spawned instance. Stored only so
	 * a reusing desktop shell can validate the open tokens the shared gateway
	 * issues; the file is 0600 inside the user's private config root.
	 */
	desktopOpenSecret?: string;
	pagesPrivate?: PagesPrivateResources;
	/** Present for an own (`--backend-own`) instance: its isolated runtime root. */
	instanceRoot?: string;
	/** True when the instance was started in isolated own-backend mode. */
	own?: boolean;
}

/** Where the registry lives unless `ZETA_SERVE_REGISTRY` overrides it. */
export function serveRegistryPath(env: NodeJS.ProcessEnv = process.env): string {
	const override = env[SERVE_REGISTRY_ENV]?.trim();
	return override ? path.resolve(override) : path.join(getBaseConfigRoot(), SERVE_REGISTRY_FILE);
}

/** Directory holding one file per live serve instance. */
export function serveInstanceDir(env: NodeJS.ProcessEnv = process.env): string {
	const override = env[SERVE_INSTANCE_DIR_ENV]?.trim();
	return override ? path.resolve(override) : path.join(path.dirname(serveRegistryPath(env)), SERVE_INSTANCE_DIR);
}

/** Per-pid registration path inside {@link serveInstanceDir}. */
export function serveInstancePath(pid: number, dir: string = serveInstanceDir()): string {
	return path.join(dir, `${pid}.json`);
}

/**
 * Machine-profile ownership file. One non-isolated `serve` instance owns the
 * profile defined by the registry root (`ZETA_SERVE_REGISTRY`): a second
 * launch must reuse or refuse it rather than bind duplicate ports/instances
 * (ADR-0180). Isolated `--own-instance` runtimes are intentionally exempt.
 */
export const SERVE_OWNER_FILE = "serve-owner.json";

/** The single Serve authority for one registry root. */
export interface ServeOwnerRecord {
	pid: number;
	version: string;
	startedAt: string;
	webUrl: string;
	statsUrl: string;
	gatewayUrl: string | null;
	cwd?: string;
}

export type ServeOwnershipClaim =
	| { readonly ok: true; readonly file: string; readonly owner: ServeOwnerRecord }
	| { readonly ok: false; readonly file: string; readonly owner: ServeOwnerRecord | null; readonly message: string };

/** Where the ownership record lives, beside the compatibility registry. */
export function serveOwnershipPath(file: string = serveRegistryPath()): string {
	return path.join(path.dirname(file), SERVE_OWNER_FILE);
}

/** Structural validation for the ownership record. */
export function parseServeOwner(raw: unknown): ServeOwnerRecord | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const record = raw as Record<string, unknown>;
	if (typeof record.pid !== "number" || !Number.isSafeInteger(record.pid) || record.pid <= 0) return null;
	if (typeof record.version !== "string" || record.version.length === 0) return null;
	if (typeof record.webUrl !== "string" || record.webUrl.length === 0) return null;
	return {
		pid: record.pid,
		version: record.version,
		startedAt: typeof record.startedAt === "string" ? record.startedAt : "",
		webUrl: record.webUrl,
		statsUrl: typeof record.statsUrl === "string" ? record.statsUrl : "",
		gatewayUrl: typeof record.gatewayUrl === "string" ? record.gatewayUrl : null,
		...(typeof record.cwd === "string" && record.cwd.length > 0 ? { cwd: record.cwd } : {}),
	};
}

/** Read the current Serve authority, or null when absent/unreadable/malformed. */
export function readServeOwner(file: string = serveOwnershipPath()): ServeOwnerRecord | null {
	try {
		return parseServeOwner(JSON.parse(fs.readFileSync(file, "utf8")));
	} catch {
		return null;
	}
}

/**
 * Claim the single-Serve authority for this registry root.
 *
 * The record is created exclusively (`wx`) so two concurrent launches cannot
 * both win. A record whose pid is no longer alive (or an unreadable torn
 * write) is stale and replaced; a live owner is reported, never evicted.
 */
export function claimServeOwnership(
	owner: ServeOwnerRecord,
	options: { file?: string; isAlive?: (pid: number) => boolean } = {},
): ServeOwnershipClaim {
	const file = options.file ?? serveOwnershipPath();
	const alive = options.isAlive ?? isPidAlive;
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	for (let attempt = 0; attempt < 4; attempt += 1) {
		try {
			const fd = fs.openSync(file, "wx", 0o600);
			try {
				fs.writeFileSync(fd, `${JSON.stringify(owner, null, "\t")}\n`);
			} finally {
				fs.closeSync(fd);
			}
			return { ok: true, file, owner };
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
		const current = readServeOwner(file);
		if (current !== null && alive(current.pid)) {
			const where = [`pid ${current.pid}`, `version ${current.version}`, current.webUrl ? current.webUrl : null]
				.filter(Boolean)
				.join(", ");
			return {
				ok: false,
				file,
				owner: current,
				message:
					`A Zeta serve instance already owns this machine profile (${where}). ` +
					"Only one Serve instance may run per machine profile (ADR-0180): " +
					`stop pid ${current.pid} first, or start an isolated runtime with --own-instance.`,
			};
		}
		// Dead pid or malformed record: remove and retry the exclusive create.
		try {
			fs.rmSync(file, { force: true });
		} catch {
			// Another launch may be racing the cleanup; the next attempt reports it.
		}
	}
	const current = readServeOwner(file);
	return {
		ok: false,
		file,
		owner: current,
		message: current
			? `A Zeta serve instance already owns this machine profile (pid ${current.pid}, version ${current.version}).`
			: "Could not claim the single Serve ownership record (another launch is racing it).",
	};
}

/** Release ownership only when the record still belongs to `pid`. */
export function releaseServeOwnership(pid: number = process.pid, options: { file?: string } = {}): boolean {
	const file = options.file ?? serveOwnershipPath();
	const current = readServeOwner(file);
	// Never delete an unparsable or foreign record: another build may own it.
	if (current === null || current.pid !== pid) return false;
	try {
		fs.rmSync(file, { force: true });
		return true;
	} catch {
		return false;
	}
}

/**
 * Own backends publish an `own: true` per-pid record for their supervisor, not
 * for general discovery. Such a record is visible only to the pid that owns it
 * (itself); an unrelated launch must never probe, reuse, or hand it off.
 */
export function isServeRegistrationVisible(registration: ServeRegistration, pid: number = process.pid): boolean {
	if (registration.own !== true) return true;
	return registration.pid === pid;
}

/**
 * Every registration a probe may consider: the compatibility `serve.json` plus
 * one file per live pid. Duplicate pids collapse to the newest record; malformed
 * or half-written files are ignored, never trusted. Own (`--backend-own`)
 * records stay private to their owning pid unless `includeOwn` is set for
 * operator diagnostics.
 */
export function listServeRegistrations(
	options: { file?: string; dir?: string; env?: NodeJS.ProcessEnv; includeOwn?: boolean } = {},
): ServeRegistration[] {
	const env = options.env ?? process.env;
	const file = options.file ?? serveRegistryPath(env);
	// A caller that overrides the file (tests, portable roots) owns the adjacent
	// instance directory too; never mix its records with the user's real ones.
	const dir =
		options.dir ?? (options.file ? path.join(path.dirname(file), SERVE_INSTANCE_DIR) : serveInstanceDir(env));
	const includeOwn = options.includeOwn === true;
	const byPid = new Map<number, ServeRegistration>();
	const remember = (entry: ServeRegistration | null): void => {
		if (!entry) return;
		if (!includeOwn && !isServeRegistrationVisible(entry)) return;
		const existing = byPid.get(entry.pid);
		if (!existing || (entry.startedAt ?? "") > (existing.startedAt ?? "")) byPid.set(entry.pid, entry);
	};
	remember(readServeRegistration(file));
	try {
		for (const name of fs.readdirSync(dir)) {
			if (!name.endsWith(".json")) continue;
			try {
				remember(parseServeRegistration(JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"))));
			} catch {
				// A torn write is just an unusable hint.
			}
		}
	} catch {
		// Missing directory: only the compatibility record exists.
	}
	return [...byPid.values()].sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
}

/** Structural validation — a hand-edited or half-written file must never be trusted. */
export function parseServeRegistration(raw: unknown): ServeRegistration | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const record = raw as Record<string, unknown>;
	const pid = record.pid;
	if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return null;
	if (typeof record.webUrl !== "string" || record.webUrl.length === 0) return null;
	if (typeof record.version !== "string" || record.version.length === 0) return null;
	const privateRecord = record.pagesPrivate;
	const pagesPrivate =
		privateRecord &&
		typeof privateRecord === "object" &&
		"schema" in privateRecord &&
		privateRecord.schema === 1 &&
		"mediaDirectory" in privateRecord &&
		typeof privateRecord.mediaDirectory === "string" &&
		path.isAbsolute(privateRecord.mediaDirectory) &&
		"socketDirectory" in privateRecord &&
		typeof privateRecord.socketDirectory === "string" &&
		path.isAbsolute(privateRecord.socketDirectory)
			? {
					schema: 1 as const,
					mediaDirectory: privateRecord.mediaDirectory,
					socketDirectory: privateRecord.socketDirectory,
				}
			: undefined;
	return {
		pid,
		webUrl: record.webUrl,
		statsUrl: typeof record.statsUrl === "string" ? record.statsUrl : "",
		gatewayUrl: typeof record.gatewayUrl === "string" ? record.gatewayUrl : null,
		version: record.version,
		startedAt: typeof record.startedAt === "string" ? record.startedAt : "",
		cwd: typeof record.cwd === "string" ? record.cwd : "",
		desktopOpenSecret:
			typeof record.desktopOpenSecret === "string" && record.desktopOpenSecret.length > 0
				? record.desktopOpenSecret
				: undefined,
		...(pagesPrivate ? { pagesPrivate } : {}),
		...(typeof record.instanceRoot === "string" && path.isAbsolute(record.instanceRoot)
			? { instanceRoot: record.instanceRoot }
			: {}),
		...(record.own === true ? { own: true } : {}),
	};
}

/** Read the registration, or null when absent/unreadable/malformed. */
export function readServeRegistration(file: string = serveRegistryPath()): ServeRegistration | null {
	try {
		return parseServeRegistration(JSON.parse(fs.readFileSync(file, "utf8")));
	} catch {
		return null;
	}
}

/**
 * Publish this instance. Written atomically (temp file + rename) so a
 * concurrent reader never sees a half-written document, and `0600` so the
 * desktop open secret inside is not world-readable — on Windows, where `chmod`
 * has no equivalent, the user-private config root is the boundary.
 */
export function writeServeRegistration(
	entry: ServeRegistration,
	file: string = serveRegistryPath(),
	dir: string = serveInstanceDir(),
): ServeRegistration {
	const write = (target: string): void => {
		fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
		const temp = `${target}.${process.pid}.tmp`;
		fs.writeFileSync(temp, `${JSON.stringify(entry, null, "\t")}\n`, { mode: 0o600 });
		fs.renameSync(temp, target);
		try {
			fs.chmodSync(target, 0o600);
		} catch {
			// Windows: no POSIX modes; the user-private directory carries the ACL.
		}
	};
	write(file);
	write(serveInstancePath(entry.pid, dir));
	return entry;
}

/**
 * Publish only this pid's per-instance record. Own backends use this so they
 * are discoverable without rewriting the compatibility `serve.json` pointer an
 * older running backend still owns.
 */
export function writeServeInstanceRegistration(
	entry: ServeRegistration,
	dir: string = serveInstanceDir(),
): ServeRegistration {
	const target = serveInstancePath(entry.pid, dir);
	fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
	const temp = `${target}.${process.pid}.tmp`;
	fs.writeFileSync(temp, `${JSON.stringify(entry, null, "\t")}\n`, { mode: 0o600 });
	fs.renameSync(temp, target);
	try {
		fs.chmodSync(target, 0o600);
	} catch {
		// Windows: no POSIX modes; the user-private directory carries the ACL.
	}
	return entry;
}

/** Remove the registration only when it still describes `pid` (never a successor's). */
export function clearServeRegistration(
	pid: number = process.pid,
	file: string = serveRegistryPath(),
	dir: string = serveInstanceDir(),
): boolean {
	let removed = false;
	const current = readServeRegistration(file);
	// An unparsable file is left alone: it may describe an instance of another
	// build, and deleting a foreign registration is worse than a stale byte range.
	if (!(current ? current.pid !== pid : fs.existsSync(file))) {
		try {
			fs.rmSync(file, { force: true });
			removed = true;
		} catch {
			// Leave it for the next cleanup.
		}
	}
	try {
		const own = serveInstancePath(pid, dir);
		if (fs.existsSync(own)) {
			const parsed = parseServeRegistration(JSON.parse(fs.readFileSync(own, "utf8")));
			if (!parsed || parsed.pid === pid) {
				fs.rmSync(own, { force: true });
				removed = true;
			}
		}
	} catch {
		// Unreadable instance file: never delete a foreign record.
	}
	return removed;
}

/**
 * Remove registration records whose pid is gone. A live pid is never touched,
 * and an unparsable record is left for its owner: it may belong to another
 * build. Returns the number of records removed.
 */
export function pruneStaleServeRegistrations(
	options: { file?: string; dir?: string; env?: NodeJS.ProcessEnv; isAlive?: (pid: number) => boolean } = {},
): number {
	const env = options.env ?? process.env;
	const file = options.file ?? serveRegistryPath(env);
	const dir =
		options.dir ?? (options.file ? path.join(path.dirname(file), SERVE_INSTANCE_DIR) : serveInstanceDir(env));
	const alive = options.isAlive ?? isPidAlive;
	let removed = 0;
	const current = readServeRegistration(file);
	if (current && current.pid !== process.pid && !alive(current.pid)) {
		if (clearServeRegistration(current.pid, file, dir)) removed += 1;
	}
	try {
		for (const name of fs.readdirSync(dir)) {
			if (!name.endsWith(".json")) continue;
			const target = path.join(dir, name);
			let entry: ServeRegistration | null;
			try {
				entry = parseServeRegistration(JSON.parse(fs.readFileSync(target, "utf8")));
			} catch {
				continue;
			}
			if (!entry || entry.pid === process.pid || alive(entry.pid)) continue;
			try {
				fs.rmSync(target, { force: true });
				removed += 1;
			} catch {
				// Leave it for the next sweep.
			}
		}
	} catch {
		// Missing directory: nothing to prune.
	}
	return removed;
}

/** Whether a pid is a live process (EPERM counts: it exists, just not ours). */
export function isPidAlive(pid: number): boolean {
	if (!Number.isSafeInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		return (err as NodeJS.ErrnoException).code === "EPERM";
	}
}

/**
 * URLs to probe for an instance, loopback first: a bind-all (`0.0.0.0`) or
 * specific-interface host is still reachable on `127.0.0.1` in the common
 * case, while a loopback-only instance is not reachable any other way.
 */
export function identityProbeUrls(webUrl: string): string[] {
	try {
		const url = new URL(webUrl);
		const loopback = url.port ? `http://127.0.0.1:${url.port}` : null;
		// A tested bind host is also a valid loopback address; the raw URL covers
		// the specific-interface bind that is not reachable on 127.0.0.1.
		return loopback && loopback !== webUrl.replace(/\/+$/, "") ? [loopback, webUrl] : [webUrl];
	} catch {
		return [webUrl];
	}
}

/** Identity of the instance answering on `url`, or null when it is not ours. */
export async function probeServeIdentity(
	url: string,
	options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<ServeIdentity | null> {
	const doFetch = options.fetchImpl ?? fetch;
	const base = url.replace(/\/+$/, "");
	try {
		const response = await doFetch(`${base}${SERVE_IDENTITY_PATH}`, {
			headers: { accept: "application/json" },
			signal: AbortSignal.timeout(options.timeoutMs ?? SERVE_PROBE_TIMEOUT_MS),
		});
		if (!response.ok) return null;
		const body = (await response.json()) as Partial<ServeIdentity> | null;
		if (!body || body.app !== "zeta" || typeof body.version !== "string" || typeof body.pid !== "number") return null;
		return body as ServeIdentity;
	} catch {
		// Connection refused, timeout, HTML from an unrelated server, truncated
		// JSON: all mean "not a healthy Zeta instance here".
		return null;
	}
}

/** What the newcomer should do about an instance it found (pure decision). */
export type ServeReuseDecision =
	| { action: "start" }
	| { action: "reuse"; identity: ServeIdentity; registration: ServeRegistration | null }
	| { action: "version-mismatch"; identity: ServeIdentity; registration: ServeRegistration | null };

/**
 * Reuse only a healthy instance running *this* version. A version mismatch is
 * never taken over silently (the older instance keeps its port and sessions;
 * the options are printed by the caller); an unknown/foreign server is not
 * treated as ours at all — the probe already rejected it.
 */
export function decideServeReuse(args: {
	identity: ServeIdentity | null;
	registration: ServeRegistration | null;
	currentVersion: string;
}): ServeReuseDecision {
	const { identity, registration, currentVersion } = args;
	if (!identity) return { action: "start" };
	if (identity.version !== currentVersion) return { action: "version-mismatch", identity, registration };
	return { action: "reuse", identity, registration };
}

/** Outcome of a discovery pass. */
export interface ServeDiscovery {
	/** Healthy Zeta instance found (identity probe answered). */
	identity: ServeIdentity | null;
	/** Registration the answering instance owns; null when absent or not its own. */
	registration: ServeRegistration | null;
	/** A dead-owner registration that was removed during this pass. */
	staleRegistration: ServeRegistration | null;
	/** URL that answered the identity probe (loopback form), null when none did. */
	probedUrl: string | null;
}

/**
 * Find the instance to reuse or refuse:
 *
 * 1. read the registry, drop it when its owner pid is gone (stale);
 * 2. probe the caller's own bind URL first (a deleted registry must not hide
 *    the instance actually holding the port), then the recorded URLs of every
 *    live visible instance in this registry root;
 * 3. report the identity plus the registration only when it belongs to the
 *    instance that answered — the file is not an authority on liveness.
 *
 * Probing every live registration (not only the compatibility `serve.json`)
 * is what makes one Serve instance per machine profile enforceable even after
 * an explicit-port launch or a per-pid registration without a compatible
 * pointer: a second ordinary launch discovers the live owner and reuses or
 * refuses it instead of starting a duplicate.
 */
export async function discoverServeInstance(options: {
	targetUrl: string;
	registryFile?: string;
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
	isAlive?: (pid: number) => boolean;
}): Promise<ServeDiscovery> {
	const file = options.registryFile ?? serveRegistryPath();
	// A caller overriding the registry file also owns the adjacent instance dir;
	// otherwise respect ZETA_SERVE_INSTANCE_DIR like the rest of the registry.
	const dir = options.registryFile ? path.join(path.dirname(file), SERVE_INSTANCE_DIR) : serveInstanceDir();
	const alive = options.isAlive ?? isPidAlive;
	let registration = readServeRegistration(file);
	if (registration && !isServeRegistrationVisible(registration)) registration = null;
	let staleRegistration: ServeRegistration | null = null;
	if (registration && !alive(registration.pid)) {
		staleRegistration = registration;
		clearServeRegistration(registration.pid, file, dir);
		registration = null;
	}

	const candidates: Array<{ url: string; registration: ServeRegistration | null }> = [];
	const addCandidate = (url: string, owner: ServeRegistration | null): void => {
		for (const probeUrl of identityProbeUrls(url)) {
			if (candidates.some(candidate => candidate.url === probeUrl)) continue;
			candidates.push({ url: probeUrl, registration: owner });
		}
	};
	addCandidate(options.targetUrl, null);
	if (registration) addCandidate(registration.webUrl, registration);
	const registrations = listServeRegistrations({ file, dir });
	for (const entry of registrations) {
		if (!isServeRegistrationVisible(entry, process.pid)) continue;
		if (!alive(entry.pid)) continue;
		addCandidate(entry.webUrl, entry);
	}
	for (const candidate of candidates) {
		const identity = await probeServeIdentity(candidate.url, options);
		if (!identity) continue;
		// The answering pid is ground truth: a registration naming a different
		// live process is stale metadata, not this instance's record. The page
		// probe runs here (not in the plan) because it needs the fetch seams.
		const owner =
			candidate.registration?.pid === identity.pid
				? candidate.registration
				: registration?.pid === identity.pid
					? registration
					: (registrations.find(entry => entry.pid === identity.pid) ?? null);
		return {
			identity,
			registration: owner,
			staleRegistration,
			probedUrl: candidate.url,
		};
	}
	return { identity: null, registration, staleRegistration, probedUrl: null };
}

/**
 * What a starting `zeta serve` should do with what discovery found. Every plan
 * carries the dead-owner registration discovery removed, so the caller can
 * report it whichever branch it takes.
 */
export type ServeStartPlan =
	| { action: "start"; stale: ServeRegistration | null; other: ServeIdentity | null }
	| {
			action: "reuse";
			identity: ServeIdentity;
			registration: ServeRegistration | null;
			stale: ServeRegistration | null;
	  }
	| {
			action: "version-mismatch";
			identity: ServeIdentity;
			registration: ServeRegistration | null;
			stale: ServeRegistration | null;
	  };

/**
 * One-Serve policy for the CLI (ADR-0180): a live Zeta Serve in this machine
 * profile is the owner of the browser/API ingress. A second ordinary launch
 * reuses a same-version owner or refuses a different-version owner instead of
 * starting a duplicate listener on another port. Only an explicit isolated
 * launch (`--own-instance`) may start beside it on its own fresh ports.
 */
export function planServeStart(args: {
	discovery: ServeDiscovery;
	targetUrl: string;
	currentVersion: string;
	/** Isolated own-instance launches never adopt another listener. */
	isolated?: boolean;
}): ServeStartPlan {
	const { discovery, targetUrl, currentVersion, isolated = false } = args;
	const stale = discovery.staleRegistration;
	const identity = discovery.identity;
	const { registration } = discovery;
	if (!identity) return { action: "start", stale, other: null };
	const occupiesTarget = discovery.probedUrl !== null && identityProbeUrls(targetUrl).includes(discovery.probedUrl);
	if (isolated && !occupiesTarget) return { action: "start", stale, other: identity };
	if (identity.version !== currentVersion) return { action: "version-mismatch", identity, registration, stale };
	return { action: "reuse", identity, registration, stale };
}
