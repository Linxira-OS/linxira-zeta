/**
 * Pure model-browser helpers for `/pages/models`.
 *
 * The catalog can contain thousands of chat models. The page must never
 * mount one row per catalog entry; filtering and paging happen here (and the
 * component renders only the returned page).
 */
import type { ControlModelKind, ModelControlKindSection, ModelControlSectionModel } from "./modelsControl";

/** Rows rendered per "load more" page in the typed-model browser. */
export const MODEL_BROWSER_PAGE_SIZE = 80;

export interface ModelProviderOption {
	readonly provider: string;
	readonly count: number;
}

function lower(value: string): string {
	return value.toLowerCase();
}

/** Count models per provider, largest provider first, then alphabetically. */
export function listModelProviders(models: readonly ModelControlSectionModel[]): readonly ModelProviderOption[] {
	const counts = new Map<string, number>();
	for (const model of models) counts.set(model.provider, (counts.get(model.provider) ?? 0) + 1);
	return [...counts.entries()]
		.map(([provider, count]) => ({ provider, count }))
		.sort((left, right) => right.count - left.count || left.provider.localeCompare(right.provider));
}

/**
 * Filter one kind's models by provider and whitespace-separated query tokens.
 * Every token must match provider, id, or display name (case-insensitive).
 */
export function filterKindModels(
	models: readonly ModelControlSectionModel[],
	query: string,
	provider: string,
): readonly ModelControlSectionModel[] {
	const tokens = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
	const wantedProvider = provider === "all" ? undefined : provider;
	const filtered = models.filter(model => {
		if (wantedProvider !== undefined && model.provider !== wantedProvider) return false;
		if (tokens.length === 0) return true;
		const haystack = `${model.provider} ${model.id} ${model.name}`.toLowerCase();
		return tokens.every(token => haystack.includes(token));
	});
	if (tokens.length === 0) return filtered;
	const needle = tokens.join(" ");
	return [...filtered].sort((left, right) => {
		const leftKey = `${left.provider}/${left.id} ${left.name}`.toLowerCase();
		const rightKey = `${right.provider}/${right.id} ${right.name}`.toLowerCase();
		const leftStarts = lower(leftKey).startsWith(needle) ? 0 : 1;
		const rightStarts = lower(rightKey).startsWith(needle) ? 0 : 1;
		return leftStarts - rightStarts || leftKey.localeCompare(rightKey);
	});
}

/** Clamp and slice one visible page; non-positive limits return an empty page. */
export function sliceModelsPage(
	models: readonly ModelControlSectionModel[],
	limit: number,
): readonly ModelControlSectionModel[] {
	if (!Number.isFinite(limit) || limit <= 0) return [];
	return models.slice(0, Math.min(Math.floor(limit), MODEL_BROWSER_PAGE_SIZE * 100));
}

/** Stable kind picker order, falling back to what the snapshot actually has. */
export function preferredModelKind(sections: readonly ModelControlKindSection[]): ControlModelKind | undefined {
	return sections.find(section => section.kind === "chat")?.kind ?? sections[0]?.kind;
}
