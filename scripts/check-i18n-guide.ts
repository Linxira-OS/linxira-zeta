#!/usr/bin/env bun
/**
 * Gate: the localization contribution guide still covers both runtimes.
 *
 * Prose cannot be type-checked, but a guide that loses the new-locale section
 * or the terminal catalogue instructions is worse than no guide: a contributor
 * follows it and ships a half-localized TSP. This guard requires the stable
 * file names and the cross-runtime language-sync anchors to remain present.
 *
 * Usage: bun scripts/check-i18n-guide.ts
 */
import * as path from "node:path";

export const GUIDE_REQUIRED_MARKERS = [
	"# Localization and generated-text contribution guide",
	"## 6. Add a new locale end to end",
	"## 6.3 Terminal / TSP catalogue",
	"## 6.4 Cross-runtime consistency",
	"## 7. Review checklist",
	"ZetaLanguage",
	"LANGUAGE_TAGS",
	"CATALOGUES",
	"normalize",
	"packages/coding-agent/src/i18n/index.ts",
	"terminal/frontend/i18n/index.ts",
	"Locale",
	"dictionaries",
	"detectLocale",
	"term-model.ts",
	"SetConfigOption",
	"languageLabel",
	"LANGUAGE_LABEL_KEYS",
	"agentLanguageToLocale",
	"localeToAgentLanguage",
	"syncLocaleFromAgentLanguage",
	"LOCALE_AGENT_TAGS",
	"modes/acp/acp-agent.ts",
	"notifyConfigChanged",
	"aipanel",
	"check-i18n-consistency.ts",
	"check-i18n-guide.ts",
	"terminal/frontend/i18n/index.test.ts",
] as const;

export interface GuideOutcome {
	missing: string[];
	exitCode: number;
}

export function checkGuide(text: string, required: readonly string[] = GUIDE_REQUIRED_MARKERS): GuideOutcome {
	const missing = required.filter(marker => !text.includes(marker));
	return { missing, exitCode: missing.length === 0 ? 0 : 1 };
}

export async function checkGuideFile(root: string): Promise<GuideOutcome> {
	const text = await Bun.file(path.join(root, "document/agents/i18n.md")).text();
	return checkGuide(text);
}

async function main(): Promise<void> {
	const outcome = await checkGuideFile(path.resolve(import.meta.dir, ".."));
	for (const marker of outcome.missing) console.error(`missing guide marker: ${marker}`);
	console.log(
		outcome.exitCode === 0
			? `i18n guide: ${GUIDE_REQUIRED_MARKERS.length} markers present, failures: 0`
			: `i18n guide: ${outcome.missing.length} missing marker(s), failures: ${outcome.missing.length}`,
	);
	process.exit(outcome.exitCode);
}

if (import.meta.main) await main();
