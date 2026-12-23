/**
 * Startup decision: should this interactive/TUI launch attach to a running
 * `zetacode serve` backend, and to which session?
 *
 * Two modes, deliberately explicit:
 *   bare `zetacode`              pure local TUI (no backend involvement)
 *   --attach [--backend-url U]   attach to a backend; a missing/ambiguous
 *                                backend is a startup error, never a silent
 *                                switch to an in-process session
 *   --attach-session <id>        attach to that exact session
 *   --attach-new                 attach and create a fresh session
 *   --backend                    force backend mode for an interactive or
 *                                print/json launch
 *
 * Multiple live backends are common once operators run independent port sets.
 * Discovery therefore returns every healthy instance; attach refuses to guess
 * and asks for `--backend-url` unless a session id selects exactly one.
 */

import { VERSION } from "@linxiraos/pi-utils";
import type { Args } from "../cli/args";
import { CliUsageError } from "../cli/usage-error";
import {
	isServeRegistrationVisible,
	listServeRegistrations,
	probeServeIdentity,
	serveRegistryPath,
} from "../server/serve-registry";
import type { ServeIdentity } from "../server/web-gateway/identity";
import { workspaceBranch } from "../session/workspace-branch";
import type { BackendTarget } from "./client";
import { BackendClient, discoverBackends } from "./client";

/** Session-addressing intent before discovery succeeds. */
export interface BackendAttachIntent {
	/** Explicit session id, when the caller named one. */
	sessionId?: string;
	/** Force a new session instead of reusing the newest cwd session. */
	newSession: boolean;
	/** Explicit URL from `--backend-url` (discovery still probes it). */
	url?: string;
	/** True when the user asked for this explicitly (controls warning copy). */
	explicit: boolean;
	/**
	 * Start a backend this launch owns instead of discovering one
	 * (`--backend-own`). No reuse, no attach to an existing host.
	 */
	own?: boolean;
}

/** Resolved attachment target handed to the TUI/print runners. */
export interface ResolvedBackendTarget extends BackendAttachIntent {
	backend: BackendTarget;
}

/** Typed attach startup failure; the launch path prints the message verbatim. */
export class BackendAttachError extends Error {
	constructor(
		readonly code: "unavailable" | "ambiguous" | "version-mismatch" | "session-not-found",
		message: string,
		/** Targets that caused a version-mismatch (handoff candidates). */
		readonly targets?: readonly BackendTarget[],
	) {
		super(message);
		this.name = "BackendAttachError";
	}
}

/**
 * The backend attach request for this launch, or undefined when the launch
 * keeps its in-process session.
 *
 * Explicit flags select backend mode; with `backend.enabled` a bare
 * `zetacode` also runs on the host, which is started on demand when no
 * instance answers. `--standalone` is the explicit local escape hatch.
 */
export function backendAttachIntent(
	args: Args,
	_rawArgs: readonly string[],
	options: {
		interactive: boolean;
		/** Allow print/json launches (not RPC/ACP). */
		print?: boolean;
		backendEnabled?: boolean;
	},
): BackendAttachIntent | undefined {
	if (!options.interactive && options.print !== true) return undefined;
	const own = args.backendOwn === true;
	const explicit =
		own ||
		args.attach === true ||
		args.attachSession !== undefined ||
		args.attachNew === true ||
		args.backend === true ||
		args.backendUrl !== undefined;
	if (args.standalone === true) {
		if (explicit) {
			throw new CliUsageError(
				"--standalone is a local-only launch and cannot be combined with --backend, --attach, --attach-session, --attach-new, --backend-url, or --backend-own. " +
					"Use `zetacode ...` for backend mode, or drop --standalone for a local launch.",
			);
		}
		return undefined;
	}
	if (!explicit && options.backendEnabled !== true) return undefined;
	const resumeId = typeof args.resume === "string" ? args.resume.trim() : "";
	const address = args.attachSession?.trim() || resumeId || undefined;
	// `--backend` means "this launch runs on a backend", not "join whatever
	// session happens to be newest". Give each terminal its own conversation
	// unless the operator explicitly asked to attach to an existing one.
	// `--attach`/`--attach-session` keep connection semantics; `--attach-new`
	// stays an explicit create-and-attach spelling.
	const attachExisting = args.attach === true || address !== undefined || args.resume !== undefined;
	const newSession = args.attachNew === true || ((args.backend === true || own) && !attachExisting);
	return {
		...(address ? { sessionId: address } : {}),
		newSession,
		// Own mode never addresses a discovered URL; --backend-url is rejected
		// by the CLI parser, so the field stays absent here.
		...(own ? { own: true } : args.backendUrl ? { url: args.backendUrl } : {}),
		explicit,
	};
}

export type StartupScreenMode = "inline" | "fullscreen";

export interface StartupScreenResolution {
	/** Effective `tui.screen` value from settings (default fullscreen). */
	configured?: StartupScreenMode;
	/** True when the user explicitly configured `tui.screen` (config/project/overlay/env/override). */
	explicitlyConfigured?: boolean;
	/** True when this launch has an active connected/attach intent. */
	attachIntent?: boolean;
}

/**
 * Resolve the startup screen mode. Every launch (standalone and connected)
 * scrolls the transcript inside the TUI with the composer pinned to the
 * bottom by default, so a vertical scrollbar exists and the input never
 * scrolls away. An explicit `tui.screen: inline` keeps terminal scrollback.
 */
export function resolveStartupScreenMode(options: StartupScreenResolution): StartupScreenMode {
	if (options.explicitlyConfigured === true) return options.configured ?? "fullscreen";
	if (options.attachIntent === true) return "fullscreen";
	return options.configured ?? "fullscreen";
}

/** Probe retry cadence for a serve that is still coming up. */
const ATTACH_PROBE_RETRIES = 3;
const ATTACH_PROBE_RETRY_DELAY_MS = 400;

interface ResolveBackendOptions {
	env?: Record<string, string | undefined>;
	timeoutMs?: number;
	fetchImpl?: typeof fetch;
	registryFile?: string;
	/** Workspace used to pick the instance that already owns its session. */
	cwd?: string;
	/** Single-target injection used by older tests. */
	discover?: (options: {
		url?: string;
		env?: Record<string, string | undefined>;
		timeoutMs?: number;
		fetchImpl?: typeof fetch;
		registryFile?: string;
	}) => Promise<BackendTarget | null>;
	/** Full-list injection point. */
	discoverAll?: typeof discoverBackends;
	sleepImpl?: (ms: number) => Promise<unknown>;
}

function originOf(url: string): string | null {
	try {
		return new URL(url).origin;
	} catch {
		return null;
	}
}

function describeTarget(target: BackendTarget): string {
	const gateway = target.identity.gatewayUrl ?? target.baseUrl;
	return `pid ${target.identity.pid} v${target.identity.version} at ${gateway}`;
}

/** Which discovered backends own `sessionId`; unreachable/foreign ones are skipped. */
async function targetsOwningSession(
	targets: readonly BackendTarget[],
	sessionId: string,
	fetchImpl?: typeof fetch,
): Promise<BackendTarget[]> {
	const owners: BackendTarget[] = [];
	for (const target of targets) {
		try {
			const { sessions } = await new BackendClient(target.baseUrl, fetchImpl).listSessions();
			if (sessions.some(session => session.id === sessionId || session.aliases?.includes(sessionId))) {
				owners.push(target);
			}
		} catch {
			// A backend that cannot list sessions is not a candidate for this id.
		}
	}
	return owners;
}

/** Which discovered backends already host this workspace/branch pair. */
async function targetsOwningCwd(
	targets: readonly BackendTarget[],
	cwd: string,
	fetchImpl?: typeof fetch,
): Promise<BackendTarget[]> {
	const branch = workspaceBranch(cwd);
	const owners: BackendTarget[] = [];
	for (const target of targets) {
		try {
			const session = await new BackendClient(target.baseUrl, fetchImpl).findSessionForCwd(cwd, branch);
			if (session) owners.push(target);
		} catch {
			// Unreachable store: not an owner for selection purposes.
		}
	}
	return owners;
}

/**
 * Pick the one backend an attach intent addresses. Returns undefined only when
 * retries are exhausted and nothing answers; ambiguity and version drift throw
 * so the caller never silently binds to the wrong instance.
 */
async function resolveOnce(
	intent: BackendAttachIntent,
	options: ResolveBackendOptions,
	discoverAll: NonNullable<ResolveBackendOptions["discoverAll"]>,
): Promise<ResolvedBackendTarget | undefined> {
	const discoverOptions = {
		url: intent.url,
		env: options.env ?? process.env,
		timeoutMs: options.timeoutMs,
		fetchImpl: options.fetchImpl,
		registryFile: options.registryFile,
	};
	let targets = await discoverAll(discoverOptions);

	// An explicit URL means exactly that instance. Default candidates answering
	// elsewhere must not steal the attach.
	if (intent.url) {
		const wanted = originOf(intent.url);
		targets = wanted ? targets.filter(target => originOf(target.baseUrl) === wanted) : [];
	}

	if (targets.length === 0) return undefined;

	const sameVersion = targets.filter(target => target.identity.version === VERSION);
	if (sameVersion.length > 0) {
		targets = sameVersion;
	} else {
		throw new BackendAttachError(
			"version-mismatch",
			`Backend ${describeTarget(targets[0]!)} runs a different zeta version (client ${VERSION}); ` +
				`start a matching \`zetacode serve\` or upgrade the client.`,
			targets,
		);
	}

	// Session ownership disambiguates instances; a single reachable backend is
	// authoritative for the id and later resolves it itself (a session can be
	// addressable without appearing in the list, e.g. a live in-memory run).
	if (targets.length > 1 && intent.sessionId) {
		const owners = await targetsOwningSession(targets, intent.sessionId, options.fetchImpl);
		if (owners.length === 0) {
			throw new BackendAttachError("session-not-found", `No reachable backend owns session ${intent.sessionId}.`);
		}
		targets = owners;
	}

	// With several instances, a workspace that already has a session selects
	// its owner. Two instances hosting the same (cwd, branch) remain ambiguous:
	// creating a third session would guess which store the operator meant.
	if (targets.length > 1 && !intent.sessionId && options.cwd) {
		const owners = await targetsOwningCwd(targets, options.cwd, options.fetchImpl);
		if (owners.length === 1) targets = owners;
	}

	if (targets.length > 1) {
		throw new BackendAttachError(
			"ambiguous",
			`${targets.length} zeta backends are live:\n` +
				targets.map(target => `  - ${describeTarget(target)}`).join("\n") +
				`\nChoose one with --backend-url <url>${intent.sessionId ? "" : " or --attach-session <id>"}.`,
		);
	}

	return { ...intent, backend: targets[0]! };
}

/**
 * Resolve an attach intent against the live registry. A registered serve that
 * is still booting is retried; an unregistered machine fails immediately.
 */
export async function resolveBackendTarget(
	intent: BackendAttachIntent | undefined,
	options: ResolveBackendOptions = {},
): Promise<ResolvedBackendTarget | undefined> {
	if (!intent) return undefined;
	const discoverAll =
		options.discoverAll ??
		(options.discover
			? async (discoverOptions: Parameters<typeof discoverBackends>[0] = {}) => {
					const one = await options.discover!(discoverOptions);
					return one ? [one] : [];
				}
			: discoverBackends);

	const resolved = await resolveOnce(intent, options, discoverAll);
	if (resolved) return resolved;

	const registrations = listServeRegistrations({
		file: options.registryFile ?? serveRegistryPath(options.env as NodeJS.ProcessEnv | undefined),
		env: options.env as NodeJS.ProcessEnv | undefined,
	}).filter(registration => isServeRegistrationVisible(registration));
	if (registrations.length === 0) return undefined;
	const sleep = options.sleepImpl ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
	for (let attempt = 0; attempt < ATTACH_PROBE_RETRIES; attempt++) {
		await sleep(ATTACH_PROBE_RETRY_DELAY_MS);
		const retried = await resolveOnce(intent, options, discoverAll);
		if (retried) return retried;
	}
	return undefined;
}

/** Startup transport decision used by the launch path (and its tests). */
export type StartupTransport = { kind: "in-process" } | { kind: "backend"; target: ResolvedBackendTarget };

/** The host fields an isolated start must return (see `backend/own-host.ts`). */
export interface EnsuredHost {
	pid: number;
	webUrl: string;
	gatewayUrl: string | null;
	statsUrl?: string | null;
	identity?: ServeIdentity;
}

export interface StartHandoffOptions {
	/** Wrong-version targets that blocked the discovery path. */
	targets: readonly BackendTarget[];
	cwd: string;
}

/**
 * Resolve the interactive transport.
 *
 * Bare/local launches keep the in-process session. An explicit backend launch
 * is a contract: when no backend answers, startup fails with a diagnostic
 * instead of opening a second local session next to the operator's serve.
 *
 * Version coexistence: an implicit backend-mode launch that finds only a
 * different-version backend first asks it for an idle handoff, then starts a
 * same-version backend this launch owns. An explicit `--attach`/
 * `--attach-session`/`--backend` stays fail-closed, and `--backend-own` never
 * discovers at all.
 */
export async function resolveStartupTransport(
	args: Args,
	rawArgs: readonly string[],
	options: {
		interactive: boolean;
		/** Print/json transport (default backend applies only when reachable). */
		print?: boolean;
		/** Global backend mode; bare launches attach only when true. */
		backendEnabled?: boolean;
		env?: Record<string, string | undefined>;
		timeoutMs?: number;
		fetchImpl?: typeof fetch;
		registryFile?: string;
		/** Workspace whose session should pick the backend when several run. */
		cwd?: string;
		/** Start the host when backend mode finds none (production only). */
		ensureHost?: (options: { cwd: string; own?: boolean }) => Promise<EnsuredHost | unknown>;
		/** Ask a wrong-version backend for an idle handoff (production only). */
		handoff?: (options: StartHandoffOptions) => Promise<boolean>;
		/** Force-replace an idle wrong-version backend on its own ports (production only). */
		recoverHost?: (options: StartHandoffOptions) => Promise<boolean>;
		discover?: ResolveBackendOptions["discover"];
		discoverAll?: typeof discoverBackends;
	},
): Promise<StartupTransport> {
	const intent = backendAttachIntent(args, rawArgs, {
		interactive: options.interactive,
		print: options.print,
		backendEnabled: options.backendEnabled,
	});
	if (!intent) return { kind: "in-process" };
	const cwd = options.cwd ?? process.cwd();

	// Isolated mode: the backend is started by this launch, so discovery is
	// never consulted (no reuse, no ambiguity, no version-mismatch throw).
	if (intent.own) {
		return { kind: "backend", target: await startOwnedTarget(intent, options, cwd) };
	}

	let target: ResolvedBackendTarget | undefined;
	try {
		target = await resolveBackendTarget(intent, options);
	} catch (error) {
		if (!(error instanceof BackendAttachError) || error.code !== "version-mismatch") throw error;
		// Explicit attach flags are a contract: the operator named a backend
		// (or this machine's) and a silent switch to a different one would be a
		// surprise. Fail closed with the mismatch diagnostic.
		if (intent.explicit) throw error;
		if (options.backendEnabled !== true || !options.ensureHost) throw error;
		// Implicit backend mode: try a safe idle handoff first; if the old
		// backend is busy, start a same-version backend beside it.
		const handedOff = options.handoff
			? await options.handoff({ targets: error.targets ?? [], cwd }).catch(() => false)
			: false;
		if (handedOff) {
			const retried = await resolveBackendTarget(intent, options).catch(() => undefined);
			if (retried) return { kind: "backend", target: retried };
		}
		// A handoff can fail while the old host is idle (for example a
		// half-released port or an older build without the handoff route).
		// Replace it on the ports it advertised rather than starting a second
		// backend on fresh ports and splitting the user's sessions.
		const recovered = options.recoverHost
			? await options.recoverHost({ targets: error.targets ?? [], cwd }).catch(() => false)
			: false;
		if (recovered) {
			const retried = await resolveBackendTarget(intent, options).catch(() => undefined);
			if (retried) return { kind: "backend", target: retried };
		}
		return { kind: "backend", target: await startOwnedTarget(intent, options, cwd) };
	}

	// Backend mode is on by default: when nothing answers, start the hidden
	// host instead of silently downgrading to an in-process session.
	if (!target && options.backendEnabled === true && options.ensureHost) {
		try {
			await options.ensureHost({ cwd });
		} catch (error) {
			throw new BackendAttachError(
				"unavailable",
				`Backend mode is enabled but the Zeta host could not start: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
		target = await resolveBackendTarget(intent, options);
	}
	if (!target) {
		// Backend mode is on by default, but a missing backend is not a
		// startup error for an implicit launch: keep the TUI usable by
		// falling back to its own local process. Explicit --backend/--attach
		// remains a contract and still fails below.
		if (options.backendEnabled === true && !intent.explicit) return { kind: "in-process" };
		const message =
			options.backendEnabled === true && !intent.explicit
				? "Backend mode is enabled but no default backend is running. Run `zetacode backend on`, or launch with `--standalone` for a local process."
				: "--attach/--backend was requested but no matching `zetacode serve` backend is reachable. " +
					(options.print
						? "Start one (`zetacode serve`) or run a local session with `zetacode -p --standalone ...`."
						: "Start one (`zetacode serve`) or run a local session with a bare `zetacode`.");
		throw new BackendAttachError("unavailable", message);
	}
	return { kind: "backend", target };
}

/** Start the isolated backend and address exactly it. */
async function startOwnedTarget(
	intent: BackendAttachIntent,
	options: {
		ensureHost?: (options: { cwd: string; own?: boolean }) => Promise<EnsuredHost | unknown>;
	},
	cwd: string,
): Promise<ResolvedBackendTarget> {
	if (!options.ensureHost) {
		throw new BackendAttachError(
			"unavailable",
			"--backend-own needs a startable host; this launch was configured without one (test/CI/no-session mode).",
		);
	}
	let host: EnsuredHost;
	try {
		host = (await options.ensureHost({ cwd, own: true })) as EnsuredHost;
	} catch (error) {
		throw new BackendAttachError(
			"unavailable",
			`--backend-own could not start an isolated backend: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	const baseUrl = host.gatewayUrl ?? host.webUrl;
	if (!baseUrl) {
		throw new BackendAttachError("unavailable", "--backend-own started a backend without a gateway URL.");
	}
	let identity = host.identity;
	if (!identity) identity = (await probeServeIdentity(baseUrl)) ?? undefined;
	if (!identity) {
		throw new BackendAttachError("unavailable", "--backend-own started a backend that did not answer its identity.");
	}
	if (identity.version !== VERSION) {
		throw new BackendAttachError(
			"version-mismatch",
			`The isolated backend reports version ${identity.version}; this CLI is ${VERSION}.`,
		);
	}
	return { ...intent, own: true, backend: { baseUrl, identity } };
}
