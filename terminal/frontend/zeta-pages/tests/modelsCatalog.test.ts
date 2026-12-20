import { describe, expect, test } from "vitest";
import {
	filterKindModels,
	listModelProviders,
	MODEL_BROWSER_PAGE_SIZE,
	preferredModelKind,
	sliceModelsPage,
} from "../modelsCatalog";
import type { ControlModelKind, ModelControlKindSection, ModelControlSectionModel } from "../modelsControl";

function model(provider: string, id: string, overrides: Partial<ModelControlSectionModel> = {}): ModelControlSectionModel {
	return {
		provider,
		id,
		name: `${provider} ${id}`,
		kind: "chat",
		catalogKind: "chat",
		available: true,
		boundary: "public",
		...overrides,
	};
}

function section(kind: ControlModelKind, models: readonly ModelControlSectionModel[]): ModelControlKindSection {
	return { kind, paused: false, models, fallback: [] };
}

describe("model catalog browser helpers", () => {
	const models = [
		...Array.from({ length: 120 }, (_, index) => model("acme", `chat-${index}`)),
		...Array.from({ length: 80 }, (_, index) => model("beta", `vision-${index}`, { kind: "image" })),
	];

	test("lists providers by count and name", () => {
		expect(listModelProviders(models)).toEqual([
			{ provider: "acme", count: 120 },
			{ provider: "beta", count: 80 },
		]);
	});

	test("filters by provider and all query tokens", () => {
		expect(filterKindModels(models, "beta vision-7", "all")).toHaveLength(11);
		expect(filterKindModels(models, "", "beta")).toHaveLength(80);
		expect(filterKindModels(models, "chat-119", "acme")).toEqual([expect.objectContaining({ id: "chat-119" })]);
		expect(filterKindModels(models, "missing", "all")).toEqual([]);
	});

	test("pages instead of returning the whole catalog", () => {
		const filtered = filterKindModels(models, "", "all");
		const page = sliceModelsPage(filtered, MODEL_BROWSER_PAGE_SIZE);
		expect(page).toHaveLength(MODEL_BROWSER_PAGE_SIZE);
		expect(filtered).toHaveLength(200);
		expect(sliceModelsPage(filtered, 0)).toEqual([]);
	});

	test("prefers chat as the default typed-model kind", () => {
		expect(preferredModelKind([section("image", []), section("chat", [])])).toBe("chat");
		expect(preferredModelKind([section("image", [])])).toBe("image");
		expect(preferredModelKind([])).toBeUndefined();
	});
});
