/**
 * Process-global marker the standalone `zeta` wrapper sets before it imports
 * `cli.ts`. A symbol would hide the flag from a build that re-evaluates the
 * module in another realm; a string key on `globalThis` is the one contract.
 */
export interface StandaloneEntryGlobal {
	__zetaStandaloneEntry?: boolean;
}

/** The process-global object with the standalone-entry marker. */
export function standaloneEntryGlobal(): StandaloneEntryGlobal {
	// Same JS realm; the only property read is declared above.
	return globalThis as StandaloneEntryGlobal;
}
