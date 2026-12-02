/**
 * Shared CHANGELOG promotion for release lines.
 *
 * Zetacode promotes every runtime package changelog plus UPDATE-LOG; zetaide
 * promotes `termide/CHANGELOG.md`; Terminal promotes `terminal/CHANGELOG.md`
 * when it exists. The mechanics are identical: turn the line's `[Unreleased]`
 * section into `<version> - <date>` and re-open a fresh `[Unreleased]`.
 */

function removeEmptyVersionEntries(content: string): string {
	return content.replace(/## \[\d+\.\d+\.\d+\] - \d{4}-\d{2}-\d{2}\s*\n(?=## \[|\s*$)/g, "");
}

/**
 * Promote `[Unreleased]` to the release version, then re-open a fresh
 * `[Unreleased]` under the `# Changelog` header. A changelog without the
 * header gets one created first (the old script silently skipped those, which
 * left the embedded-changelog fallback asserting a stale version).
 */
export async function finalizeChangelogsForRelease(version: string, changelogPaths: readonly string[]): Promise<void> {
	const date = new Date().toISOString().split("T")[0];

	for (const changelog of changelogPaths) {
		let content = await Bun.file(changelog).text();

		if (!content.includes("## [Unreleased]")) {
			console.log(`  Creating [Unreleased] header in ${changelog}`);
			content = content.replace(/^(# Changelog\n\n)?/, `# Changelog\n\n## [Unreleased]\n\n`);
		}

		content = removeEmptyVersionEntries(content);
		content = content.replace("## [Unreleased]", `## [${version}] - ${date}`);
		// Re-open a fresh [Unreleased] for the next cycle. Most package
		// changelogs have no `# Changelog` title, so anchoring the insert on
		// that header alone left them without an [Unreleased] section at all
		// (check-version-consistency then flagged the drift).
		content = content.startsWith("# Changelog\n\n")
			? content.replace(/^(# Changelog\n\n)/, () => `$1## [Unreleased]\n\n`)
			: `## [Unreleased]\n\n${content}`;

		await Bun.write(changelog, content);
		console.log(`  Updated ${changelog}`);
	}
}

/**
 * Body text between a `## [Header]` line and the next `## `-level header (or
 * end of file). Returns undefined when the header is absent. indexOf-based so
 * it is immune to `$`/`\s*$` lookahead pitfalls that match line ends under
 * the `m` flag (which would wrongly report a populated section as empty).
 */
export function extractSectionBody(content: string, header: string): string | undefined {
	const start = content.indexOf(header);
	if (start === -1) return undefined;
	const afterHeader = content.indexOf("\n", start);
	if (afterHeader === -1) return "";
	const bodyStart = afterHeader + 1;
	const nextHeader = content.slice(bodyStart).search(/^## /m);
	const body = nextHeader === -1 ? content.slice(bodyStart) : content.slice(bodyStart, bodyStart + nextHeader);
	return body;
}
