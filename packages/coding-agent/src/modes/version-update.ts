/**
 * Version/update check for the start screen's bottom-right version button.
 *
 * The install itself reuses the existing auto-update worker (`runAutoUpdate`),
 * exactly like the welcome card's offered update and background launches; this
 * module only resolves whether a newer release exists on the configured
 * channel through the same npm/build-service services `zetacode update` uses.
 */
import { compareVersions } from "@linxiraos/pi-utils";
import { isCompiledBinary } from "@linxiraos/pi-utils/env";
import type * as BuildService from "../cli/build-service";
import type * as UpdateCli from "../cli/update-cli";
import type { Settings } from "../config/settings";
import { cfgUpdateChannel } from "./settings";

/** Newer version available for `currentVersion`, or `undefined` when up to date. */
export async function checkForAvailableVersion(
	currentVersion: string,
	settings: Settings,
): Promise<string | undefined> {
	const channel = cfgUpdateChannel.get(settings);
	let version: string;
	if (isCompiledBinary()) {
		const { fetchBuild } = require("../cli/build-service") as typeof BuildService;
		({ version } = await fetchBuild({ channel }, { timeoutMs: 5_000, fromVersion: currentVersion }));
	} else {
		const { getLatestRelease } = require("../cli/update-cli") as typeof UpdateCli;
		({ version } = await getLatestRelease({ timeoutMs: 5_000, channel }));
	}
	return compareVersions(version, currentVersion) > 0 ? version : undefined;
}
