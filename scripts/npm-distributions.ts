/**
 * Vendored npm distributions on the zetaide release line — single source of
 * truth for the places that touch them:
 *
 *   - `scripts/set-version.ts --line zetaide` (bump)
 *   - `scripts/check-component-versions.ts --line zetaide` (drift gate)
 *   - `scripts/check-version-consistency.ts` (registered-pin discovery)
 *   - `scripts/release-lines.ts` (line registry)
 *
 * A distribution is a launcher package (`editor/npm/editor`) plus the platform
 * leaves it pins EXACTLY in `optionalDependencies`
 * (`@linxiraos/editor-windows-x64`). None of them is a Bun workspace member,
 * so the version line has no other writer. The launcher ships no binary
 * itself: a pin that lags the line silently installs the previous release's
 * leaf, which is how the 1.2.0 npm publish shipped the editor launcher still
 * pinning 1.1.28 and needed a hand fix (PR #119). The editor distribution
 * changed payload (the vendored TTT editor retired 2026-10-16; the built-in
 * editor's `termide-editor` entry took the name over 2026-10-17) but not
 * shape, so it is registered here again — a registered distribution whose
 * directory is missing would make every bump walk a non-existent tree, which
 * is why it was absent only while no payload existed.
 *
 * `line` is explicit: both distributions ride the independent zetaide train.
 * `@linxiraos/editor*` belongs there because its payload is the same TermIDE
 * build as `@linxiraos/ide*`; neither is part of the Zetacode runtime lockstep.
 *
 * Adding a distribution: register it here with its line. The consistency
 * discovery pass fails on any unregistered `@linxiraos/*` entry under an npm
 * distribution's `optionalDependencies`, so the table cannot silently fall
 * behind the tree.
 *
 * `companions` are the same shape of pin for a *different product* the
 * launcher installs beside itself. `@linxiraos/main` (the zetawork workbench)
 * pinned `@linxiraos/zeta` (bin `zetacode`) and `@linxiraos/ide` (bin
 * `zetaide`) in the same `optionalDependencies` block. The workbench line is
 * paused, so no companion distribution is registered today; the pin semantics
 * remain for a future revival.
 */

export interface NpmLeafPin {
	/** Repo-relative dir of the platform leaf package. */
	readonly dir: string;
	/** Package name as pinned in the launcher's `optionalDependencies`. */
	readonly name: string;
}

/**
 * A same-line companion *product* the launcher installs beside itself. Same
 * pin semantics as a leaf, but it is another product's launcher package, not
 * a platform leaf of this one.
 */
export type NpmCompanionPin = NpmLeafPin;

export interface NpmDistribution {
	/** Repo-relative dir of the launcher package that pins `leaves`. */
	readonly dir: string;
	/**
	 * Release line that owns this distribution. The runtime lockstep group has
	 * no vendored distributions today; the editor/ide launchers ride `zetaide`
	 * and are bumped only by that line.
	 */
	readonly line: "zetaide";
	/**
	 * Set while the product is suspended: its npm manifests keep the last
	 * published version and are exempt from the release-line bump/checks until
	 * the product returns. The leaves and pins must still agree with that
	 * frozen version. Paused by the 2026-11-05 zetawork ruling (roadmap P0);
	 * the zetawork npm line is only publishable through `publish_zetawork`.
	 */
	readonly paused?: string;
	/** Platform leaves pinned by the launcher's `optionalDependencies`. */
	readonly leaves: readonly NpmLeafPin[];
	/** Companion products pinned in the same `optionalDependencies` block. */
	readonly companions?: readonly NpmCompanionPin[];
}

export const NPM_DISTRIBUTIONS: readonly NpmDistribution[] = [
	{
		// The built-in editor's payload (termide's editor-only entry), launcher
		// without a `bin` plus its platform leaves — see termide/VENDOR.md.
		dir: "editor/npm/editor",
		line: "zetaide",
		leaves: [
			{ dir: "editor/npm/editor-windows-x64", name: "@linxiraos/editor-windows-x64" },
			{ dir: "editor/npm/editor-linux-x64", name: "@linxiraos/editor-linux-x64" },
		],
	},
	{
		dir: "termide/npm/ide",
		line: "zetaide",
		leaves: [
			{ dir: "termide/npm/ide-windows-x64", name: "@linxiraos/ide-windows-x64" },
			{ dir: "termide/npm/ide-linux-x64", name: "@linxiraos/ide-linux-x64" },
		],
	},
];

/** Every pin (platform leaves, then companions) the launcher must carry. */
export function distributionPins(distribution: NpmDistribution): readonly NpmLeafPin[] {
	return [...distribution.leaves, ...(distribution.companions ?? [])];
}

/**
 * Glob (repo-relative) matching every manifest inside a vendored npm
 * distribution — launchers and leaves alike.
 */
export const NPM_MANIFEST_GLOB = "**/npm/**/package.json";

/** All manifests of `distribution`, launcher first. */
export function distributionManifests(distribution: NpmDistribution): string[] {
	return [`${distribution.dir}/package.json`, ...distribution.leaves.map(leaf => `${leaf.dir}/package.json`)];
}
