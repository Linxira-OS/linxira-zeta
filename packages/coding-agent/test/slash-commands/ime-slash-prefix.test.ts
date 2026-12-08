import { describe, expect, test } from "bun:test";
import { CombinedAutocompleteProvider } from "@linxiraos/zeta/autocomplete/autocomplete";
import {
	normalizeCommandPrefix,
	normalizeKnownCommandInput,
	parseSlashCommand,
} from "@linxiraos/zeta/slash-commands/helpers/parse";

describe("Chinese IME slash prefix", () => {
	test("normalizes only a leading alias character", () => {
		expect(normalizeCommandPrefix("、help")).toBe("/help");
		expect(normalizeCommandPrefix("  ／help")).toBe("  /help");
		expect(normalizeCommandPrefix("、help 参数")).toBe("/help 参数");
		expect(normalizeCommandPrefix("中文、help")).toBe("中文、help");
		expect(normalizeCommandPrefix("a／b")).toBe("a／b");
	});

	test("keeps unknown aliases as prose", () => {
		const known = (name: string) => name === "help" || name === "compact";
		expect(normalizeKnownCommandInput("、help", known)).toBe("/help");
		expect(normalizeKnownCommandInput("  ／help", known)).toBe("  /help");
		expect(normalizeKnownCommandInput("、compact now", known)).toBe("/compact now");
		expect(normalizeKnownCommandInput("、nope", known)).toBe("、nope");
		expect(normalizeKnownCommandInput("中文、help", known)).toBe("中文、help");
		expect(normalizeKnownCommandInput("、", known)).toBe("、");
		expect(
			normalizeKnownCommandInput("、skill:review", (_name, commandText) => commandText.startsWith("/skill:")),
		).toBe("/skill:review");
	});

	test("completion accepts the alias and replaces it with the canonical slash", async () => {
		const provider = new CombinedAutocompleteProvider([{ name: "help" }, { name: "hello" }], process.cwd());
		for (const prefix of ["、", "／"]) {
			const expected = { items: provider.trySyncSlashCompletion("/")!.items, prefix };
			expect(provider.trySyncSlashCompletion(prefix)).toEqual(expected);
			expect(await provider.getSuggestions([prefix], 0, 1)).toEqual(expected);
		}
		expect(await provider.getSuggestions(["、这个"], 0, 3)).toBeNull();
		expect(provider.trySyncSlashCompletion("、he")?.items.map(item => item.value)).toEqual(["help", "hello"]);
		expect(provider.trySyncSlashCompletion("  ／he")?.items.map(item => item.value)).toEqual(["help", "hello"]);
		expect(provider.trySyncSlashCompletion("中文、he")).toBeNull();
		expect(provider.trySyncSlashCompletion("、zz")).toBeNull();
		expect(provider.shouldTriggerFileCompletion(["、he"], 0, 3)).toBe(false);
		expect(await provider.getForceFileSuggestions(["、he"], 0, 3)).toBeNull();

		const accepted = provider.applyCompletion(["、he"], 0, 3, { value: "help", label: "help" }, "、he");
		expect(accepted.lines).toEqual(["/help "]);
	});

	test("parses canonicalized arguments", () => {
		expect(parseSlashCommand(normalizeCommandPrefix("、compact now"))).toEqual({
			name: "compact",
			args: "now",
			text: "/compact now",
		});
	});
});
