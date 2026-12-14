/**
 * Self-update activity shown after the welcome banner's version
 * label: `available` when the startup check found a newer `version` the
 * user can install from the card, `updating` while it downloads (`fraction`
 * once bytes are counted) or installs, `ready` once the next launch starts
 * it, `failed` when the attempt stopped.
 */
export type VersionUpdate =
	| { phase: "available"; version: string }
	| { phase: "updating"; version: string; fraction?: number }
	| { phase: "ready"; version: string }
	| { phase: "failed"; version: string };
