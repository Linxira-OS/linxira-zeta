/**
 * Machine-wide ownership leases for external IM bot accounts.
 *
 * One external bot credential (platform + account/token identity) must be
 * polled by exactly one process on a machine. The config-root `channels.lock`
 * only guards one config directory, so two config roots (or profiles) could
 * bind the same Telegram/Discord/Feishu/WeChat/QQ account and steal each
 * other's updates. Leases are keyed by a non-reversible credential fingerprint
 * under the machine run directory, independent of any config root, and hold
 * the hosting pid plus the claiming channel instance.
 */

import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getBaseConfigRoot, isBunTestRuntime } from "@linxiraos/pi-utils";
import type { ChannelPlatform } from "./channel";
import type { ChannelInstanceConfig } from "./types";

export interface ChannelAccountIdentity {
	platform: ChannelPlatform;
	credentials?: Record<string, unknown> | undefined;
}

/** Test isolation: bun test runtime uses a shared temp dir, never the user's. */
const TEST_ACCOUNT_OWNERS_DIR_ENV = "ZETA_TEST_CHANNEL_ACCOUNTS_DIR";

function testAccountOwnersDir(): string | undefined {
	if (!isBunTestRuntime()) return undefined;
	const exported = process.env[TEST_ACCOUNT_OWNERS_DIR_ENV];
	if (exported) return exported;
	const dir = path.join(
		(process.env.TMPDIR || process.env.TEMP || process.env.TMP || "/tmp").replace(/[/\\]+$/, ""),
		`zeta-test-channel-accounts-${typeof process.getuid === "function" ? process.getuid() : process.pid}`,
	);
	process.env[TEST_ACCOUNT_OWNERS_DIR_ENV] = dir;
	return dir;
}

/**
 * Machine-wide lease directory (~/.zeta/run/channel-accounts; XDG state dir
 * when the zeta app root exists there). Mirrors the dirs resolver's
 * profile-independent `baseRootSubdir(..., "state")` without importing a new
 * cross-package helper, so every config root/profile agrees on one location.
 */
function machineAccountOwnersDir(): string {
	const xdgState =
		process.platform === "linux" || process.platform === "darwin" ? process.env.XDG_STATE_HOME?.trim() : undefined;
	if (xdgState) {
		const appRoot = path.join(xdgState, "zeta");
		if (existsSync(appRoot)) return path.join(appRoot, "run", "channel-accounts");
	}
	return path.join(getBaseConfigRoot(), "run", "channel-accounts");
}

/** Machine-wide lease directory; tests can override with an explicit temp dir. */
export function defaultChannelAccountLeaseDir(): string {
	return testAccountOwnersDir() ?? machineAccountOwnersDir();
}

function accountString(credentials: Record<string, unknown> | undefined, key: string): string {
	const value = credentials?.[key];
	return typeof value === "string" ? value.trim() : "";
}

/**
 * Stable, non-reversible identity for one external bot account.
 *
 * The identity is what the platform considers the account, not a config
 * instance id: Telegram/Discord bot tokens identify the bot, Feishu app id
 * identifies the app (a rotated secret is still the same bot), WeChat bot
 * token identifies the connection, and QQ uses its bridge/self id. Missing
 * credentials have no fingerprint (the adapter refuses to start anyway).
 */
export function channelCredentialFingerprint(instance: ChannelAccountIdentity): string | null {
	let account = "";
	const credentials = instance.credentials;
	switch (instance.platform) {
		case "wechat":
			account = accountString(credentials, "botToken") || accountString(credentials, "ilinkBotId");
			break;
		case "feishu":
			account = accountString(credentials, "appId");
			break;
		case "telegram":
		case "discord":
			account = accountString(credentials, "botToken");
			break;
		case "slack":
			// The bot token identifies the Slack app's bot account; the app-level
			// token only enables Socket Mode and may be rotated independently.
			account = accountString(credentials, "botToken") || accountString(credentials, "appToken");
			break;
		case "qq": {
			const mode = accountString(credentials, "mode") || "forward";
			const endpoint = accountString(credentials, "endpoint");
			const port = credentials?.port;
			const portText = typeof port === "number" && Number.isFinite(port) ? String(port) : "";
			const selfId = accountString(credentials, "selfId");
			account =
				selfId || (mode === "reverse" ? `reverse:${portText}` : endpoint) || accountString(credentials, "token");
			if (account !== "") account = `${mode}\u0000${account}`;
			break;
		}
	}
	if (account === "") return null;
	return createHash("sha256").update(`${instance.platform}\u0000${account}`).digest("hex").slice(0, 32);
}

export interface ChannelAccountLeaseOwner {
	version: 1;
	fingerprint: string;
	platform: ChannelPlatform;
	/** Configured channel instance id that claimed the account. */
	channelInstanceId: string;
	pid: number;
	host: "serve" | "cli";
	startedAt: string;
	cwd: string;
	sessionId?: string;
}

export interface ChannelAccountLeaseSnapshot {
	owner: ChannelAccountLeaseOwner;
	alive: boolean;
	stale: boolean;
	malformed?: boolean;
}

export interface ChannelAccountLeaseHandle {
	readonly path: string;
	readonly owner: ChannelAccountLeaseOwner;
	release(): Promise<void>;
}

export type AcquireChannelAccountLeaseResult =
	| { ok: true; lease: ChannelAccountLeaseHandle }
	| { ok: false; holder: ChannelAccountLeaseSnapshot | null; message: string };

const MAX_ACQUIRE_ATTEMPTS = 40;
const MALFORMED_RETRIES = 5;
const RETRY_DELAY_MS = 15;

/** Leases live in one flat directory keyed only by the hex fingerprint. */
export function channelAccountLeasePath(
	fingerprint: string,
	ownerDir: string = defaultChannelAccountLeaseDir(),
): string {
	if (!/^[a-f0-9]{16,64}$/i.test(fingerprint)) throw new Error(`Invalid channel account fingerprint: ${fingerprint}`);
	return path.join(ownerDir, `${fingerprint}.json`);
}

/** A pid exists when signalling it is permitted (EPERM means a live pid we do not own). */
export function isAccountPidAlive(pid: number): boolean {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

function parseOwner(text: string): ChannelAccountLeaseOwner | null {
	try {
		const value = JSON.parse(text) as Record<string, unknown>;
		if (
			value.version !== 1 ||
			typeof value.fingerprint !== "string" ||
			value.fingerprint === "" ||
			typeof value.platform !== "string" ||
			typeof value.channelInstanceId !== "string" ||
			typeof value.pid !== "number" ||
			(value.host !== "serve" && value.host !== "cli") ||
			typeof value.startedAt !== "string" ||
			typeof value.cwd !== "string"
		) {
			return null;
		}
		return {
			version: 1,
			fingerprint: value.fingerprint,
			platform: value.platform as ChannelPlatform,
			channelInstanceId: value.channelInstanceId,
			pid: value.pid,
			host: value.host,
			startedAt: value.startedAt,
			cwd: value.cwd,
			...(typeof value.sessionId === "string" && value.sessionId !== "" ? { sessionId: value.sessionId } : {}),
		};
	} catch {
		return null;
	}
}

export async function readChannelAccountLease(
	fingerprint: string,
	options: { ownerDir?: string; isAlive?: (pid: number) => boolean } = {},
): Promise<ChannelAccountLeaseSnapshot | null> {
	let text: string;
	try {
		text = await fs.readFile(channelAccountLeasePath(fingerprint, options.ownerDir), "utf8");
	} catch {
		return null;
	}
	const owner = parseOwner(text);
	if (!owner) {
		return {
			owner: {
				version: 1,
				fingerprint,
				platform: "telegram",
				channelInstanceId: "invalid",
				pid: 0,
				host: "cli",
				startedAt: "",
				cwd: "",
			},
			alive: false,
			stale: true,
			malformed: true,
		};
	}
	const alive = (options.isAlive ?? isAccountPidAlive)(owner.pid);
	return { owner, alive, stale: !alive };
}

const NO_HARD_LINK_CODES: Record<string, true> = {
	EPERM: true,
	ENOTSUP: true,
	EOPNOTSUPP: true,
	ENOSYS: true,
	EXDEV: true,
};

async function publishLease(leasePath: string, payload: string): Promise<boolean> {
	const tempPath = `${leasePath}.${process.pid}.${randomUUID()}.tmp`;
	try {
		const handle = await fs.open(tempPath, "wx", 0o600);
		try {
			await handle.writeFile(payload, "utf8");
			await handle.sync();
		} finally {
			await handle.close();
		}
		try {
			await fs.link(tempPath, leasePath);
			return true;
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code === "EEXIST") return false;
			if (code === undefined || !Object.hasOwn(NO_HARD_LINK_CODES, code)) throw error;
		}
	} finally {
		await fs.rm(tempPath, { force: true }).catch(() => {});
	}
	try {
		await fs.writeFile(leasePath, payload, { encoding: "utf8", mode: 0o600, flag: "wx" });
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
		throw error;
	}
}

/**
 * Acquire the machine-wide lease for one external bot credential. A live
 * holder is a hard refusal; a lease left by a dead pid is replaced after a
 * brief malformed-write retry.
 */
export async function acquireChannelAccountLease(options: {
	fingerprint: string;
	platform: ChannelPlatform;
	channelInstanceId: string;
	ownerDir?: string;
	pid?: number;
	host?: "serve" | "cli";
	startedAt?: string;
	cwd?: string;
	sessionId?: string;
	isAlive?: (pid: number) => boolean;
}): Promise<AcquireChannelAccountLeaseResult> {
	const leasePath = channelAccountLeasePath(options.fingerprint, options.ownerDir);
	const owner: ChannelAccountLeaseOwner = {
		version: 1,
		fingerprint: options.fingerprint,
		platform: options.platform,
		channelInstanceId: options.channelInstanceId,
		pid: options.pid ?? process.pid,
		host: options.host ?? "serve",
		startedAt: options.startedAt ?? new Date().toISOString(),
		cwd: options.cwd ?? process.cwd(),
		...(options.sessionId ? { sessionId: options.sessionId } : {}),
	};
	const payload = `${JSON.stringify(owner, null, 2)}\n`;
	await fs.mkdir(path.dirname(leasePath), { recursive: true });
	for (let attempt = 0; attempt < MAX_ACQUIRE_ATTEMPTS; attempt++) {
		if (await publishLease(leasePath, payload)) {
			return {
				ok: true,
				lease: {
					path: leasePath,
					owner,
					async release() {
						const current = await readChannelAccountLease(options.fingerprint, options);
						if (!current || current.malformed || current.owner.pid !== owner.pid) return;
						if (
							current.owner.startedAt !== owner.startedAt ||
							current.owner.channelInstanceId !== owner.channelInstanceId
						)
							return;
						await fs.unlink(leasePath).catch(() => {});
					},
				},
			};
		}
		const holder = await readChannelAccountLease(options.fingerprint, options);
		if (holder === null) {
			await Bun.sleep(RETRY_DELAY_MS);
			continue;
		}
		if (holder.alive) {
			return {
				ok: false,
				holder,
				message:
					`IM account for instance "${options.channelInstanceId}" (${options.platform}) is already owned by ` +
					`instance "${holder.owner.channelInstanceId}" in pid ${holder.owner.pid} (${holder.owner.host}` +
					`${holder.owner.startedAt ? `, started ${holder.owner.startedAt}` : ""}). ` +
					"Stop that process first; two hosts would poll the same bot account.",
			};
		}
		if (holder.malformed && attempt < MALFORMED_RETRIES) {
			await Bun.sleep(RETRY_DELAY_MS);
			continue;
		}
		await fs.unlink(leasePath).catch(() => {});
	}
	return {
		ok: false,
		holder: null,
		message: `Could not acquire the IM account lease at ${leasePath}; another process keeps replacing it.`,
	};
}

/** Fingerprint convenience for a configured channel instance. */
export function channelInstanceFingerprint(
	instance: Pick<ChannelInstanceConfig, "platform" | "credentials">,
): string | null {
	return channelCredentialFingerprint({ platform: instance.platform, credentials: instance.credentials });
}
