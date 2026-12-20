import { readDesignMarker, writeDesignMarker, type DesignMarker, type LoadedDesignMarker } from "./config";
import { formatDesignStatus, probeDesignStatus, type DesignStatus, type DesignStatusLevel } from "./status";
import { closeDesignConnections } from "./transport";

/** Agent-facing action names for the OpenDesign workspace bridge in `mcp_manage`. */
export type DesignManageAction = "design_status" | "design_enable" | "design_disable";

export interface DesignFeatureStatus {
	feature: "design";
	enabled: boolean;
	markerPath: string;
	markerExists: boolean;
	config: DesignMarker;
	configError?: string;
	level: DesignStatusLevel;
	cli: DesignStatus["cli"];
	daemon: DesignStatus["daemon"];
	mcp: DesignStatus["mcp"];
	/** True when `tools.disabled` currently blocks the `design` tool. */
	toolDisabledBySettings: boolean;
	/** Human-readable rendering shared with `/design status`. */
	summary: string;
}

export interface DesignFeatureMutation {
	ok: true;
	action: "design_enable" | "design_disable";
	enabled: boolean;
	markerPath: string;
	status: DesignStatus;
	toolDisabledBySettings: boolean;
	message: string;
}

/** Narrow owning-session callback injected for top-level `mcp_manage` only. */
export interface DesignAdmin {
	status(): Promise<DesignFeatureStatus>;
	enable(): Promise<DesignFeatureMutation>;
	disable(): Promise<DesignFeatureMutation>;
}

export interface DesignAdminHost {
	cwd: string | (() => string);
	/** Reconcile the live tool registry after the marker changes. */
	reconcile: () => Promise<void> | void;
	/** Whether the `design` tool is disabled by `tools.disabled` for this session. */
	isToolDisabled?: () => boolean;
}

function cwdOf(host: Pick<DesignAdminHost, "cwd">): string {
	return typeof host.cwd === "function" ? host.cwd() : host.cwd;
}

function buildStatusView(status: DesignStatus, toolDisabledBySettings: boolean): DesignFeatureStatus {
	const marker = status.marker;
	return {
		feature: "design",
		enabled: marker.config.enabled,
		markerPath: marker.path,
		markerExists: marker.exists,
		config: marker.config,
		...(marker.error ? { configError: marker.error } : {}),
		level: status.level,
		cli: status.cli,
		daemon: status.daemon,
		mcp: status.mcp,
		toolDisabledBySettings,
		summary: formatDesignStatus(status),
	};
}

/**
 * Enable the workspace OpenDesign switch. Writes `.zeta/design.yml` through the
 * shared validated writer (canonical `od` defaults, preserving any existing
 * custom command/args), reconciles the live tool registry, and reports status.
 */
export async function enableDesignWorkspace(
	cwd: string,
	reconcile: () => Promise<void> | void,
): Promise<{ marker: LoadedDesignMarker; status: DesignStatus }> {
	const marker = await writeDesignMarker(cwd, { enabled: true });
	await reconcile();
	const status = await probeDesignStatus(cwd);
	return { marker, status };
}

/**
 * Disable the workspace OpenDesign switch. Writes the marker, closes the cached
 * OpenDesign MCP child for the workspace, and reconciles the live tool registry.
 */
export async function disableDesignWorkspace(
	cwd: string,
	reconcile: () => Promise<void> | void,
): Promise<{ marker: LoadedDesignMarker }> {
	await writeDesignMarker(cwd, { enabled: false });
	await closeDesignConnections(cwd);
	await reconcile();
	const marker = await readDesignMarker(cwd);
	return { marker };
}

export function createDesignAdmin(host: DesignAdminHost): DesignAdmin {
	const disabled = (): boolean => host.isToolDisabled?.() === true;
	const reconcile = async (): Promise<void> => {
		await host.reconcile();
	};
	return {
		async status() {
			const cwd = cwdOf(host);
			const status = await probeDesignStatus(cwd);
			return buildStatusView(status, disabled());
		},
		async enable() {
			const cwd = cwdOf(host);
			const { marker, status } = await enableDesignWorkspace(cwd, reconcile);
			const toolDisabledBySettings = disabled();
			return {
				ok: true,
				action: "design_enable",
				enabled: marker.config.enabled,
				markerPath: marker.path,
				status,
				toolDisabledBySettings,
				message:
					[`OpenDesign enabled for this workspace. Config: ${marker.path}`, "", formatDesignStatus(status)].join(
						"\n",
					) +
					(toolDisabledBySettings
						? "\n\nNote: `design` is listed in tools.disabled; the tool stays unregistered until tools.disabled is updated."
						: ""),
			};
		},
		async disable() {
			const cwd = cwdOf(host);
			const { marker } = await disableDesignWorkspace(cwd, reconcile);
			const status = await probeDesignStatus(cwd);
			const toolDisabledBySettings = disabled();
			return {
				ok: true,
				action: "design_disable",
				enabled: marker.config.enabled,
				markerPath: marker.path,
				status,
				toolDisabledBySettings,
				message: [
					`OpenDesign disabled for this workspace. Config: ${marker.path}`,
					"The cached OpenDesign MCP connection for this workspace was closed and the design tool was reconciled.",
				].join("\n"),
			};
		},
	};
}
