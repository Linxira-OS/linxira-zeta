import { openServePage, PAGE_NAMES, type PageName } from "../../cli/pages-cli";
import type { PluginSettingsHost } from "../../modes/view-model/overlays/plugin-settings";
import { clearPluginRootsAndCaches, resolveOrDefaultProjectRegistryPath } from "../../discovery/helpers";
import { M } from "../../i18n";
import { PluginManager } from "./manager";
import {
	getInstalledPluginsRegistryPath,
	getMarketplacesCacheDir,
	getMarketplacesRegistryPath,
	getPluginsCacheDir,
	MarketplaceManager,
	parsePluginId,
} from "./marketplace";
import type { SessionPluginScope } from "./session-scope";

/** Optional session scope and overrides for the plugin settings host. */
export interface PluginSettingsHostOptions {
	/** Live session scope for session-only enablement overrides. */
	pluginScope?: SessionPluginScope;
	/** Override for opening the full plugin manager page (defaults to the local serve page). */
	openManager?: () => Promise<{ url: string }>;
}

/** Open the full plugin manager through the registered local serve. */
async function openManagerPage(): Promise<{ url: string }> {
	if (!(PAGE_NAMES as readonly string[]).includes("plugins")) {
		throw new Error(M.pluginSettingsOpenManagerUnavailable);
	}
	const result = await openServePage("plugins" as unknown as PageName, { open: true });
	return { url: result.url };
}

/** Creates host-owned plugin managers for the settings overlay. */
export function createPluginSettingsHost(cwd: string, options: PluginSettingsHostOptions = {}): PluginSettingsHost {
	return {
		manager: new PluginManager(cwd),
		...(options.pluginScope ? { pluginScope: options.pluginScope } : {}),
		openManager: options.openManager ?? openManagerPage,
		async createMarketplaceManager() {
			return new MarketplaceManager({
				marketplacesRegistryPath: getMarketplacesRegistryPath(),
				installedRegistryPath: getInstalledPluginsRegistryPath(),
				projectInstalledRegistryPath: await resolveOrDefaultProjectRegistryPath(cwd),
				marketplacesCacheDir: getMarketplacesCacheDir(),
				pluginsCacheDir: getPluginsCacheDir(),
				clearPluginRootsCache: clearPluginRootsAndCaches,
			});
		},
		parsePluginId,
	};
}
