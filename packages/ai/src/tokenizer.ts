import type { Model, ModelTokenizer } from "@linxiraos/pi-catalog/types";
import * as natives from "@linxiraos/pi-natives";

/**
 * The native counter for every catalog tokenizer family. The catalog resolves
 * a model id to one family (`Model.tokenizer`); this table maps it to the
 * bundled offline implementation.
 */
const NATIVE_ENCODING: Record<ModelTokenizer, natives.Encoding> = {
	"claude-v3": natives.Encoding.ClaudeV3,
	"claude-v47": natives.Encoding.ClaudeV47,
	"claude-v5": natives.Encoding.ClaudeV5,
	"claude-v5-sonnet": natives.Encoding.ClaudeV5Sonnet,
	qwen3: natives.Encoding.Qwen3,
	"deepseek-v3": natives.Encoding.DeepSeekV3,
	"kimi-k2": natives.Encoding.KimiK2,
	glm5: natives.Encoding.Glm5,
	cl100k: natives.Encoding.Cl100kBase,
	o200k: natives.Encoding.O200kBase,
};

/**
 * Generation spellings callers use for a family the catalog keeps under one
 * name. DeepSeek V3, V3.1, V3.2, R1 and V4 share one base BPE and one
 * vocabulary, so `deepseek-v4` resolves to the embedded `deepseek-v3` table
 * without widening [`ModelTokenizer`].
 */
const TOKENIZER_ALIASES: Record<string, ModelTokenizer> = {
	"deepseek-v4": "deepseek-v3",
};

/**
 * How {@link countTokens} answers when the loaded native addon predates the
 * resolved encoding (a stale addon still passes the loader's compatibility
 * check). `strict` and `upperbound` fall back to the UTF-8 byte length, a
 * hard upper bound that never undercounts; `approximate` falls back to a
 * bytes/4 guess. An installed addon counts exactly in every mode.
 */
export type TokenCountMode = "strict" | "approximate" | "upperbound";

/**
 * What {@link countTokens} counts for: a catalog family name, the
 * `deepseek-v4` generation alias, or any object carrying `Model.tokenizer`.
 * Omitted or an object without a tokenizer counts in `o200k_base`, the
 * catalog policy for models without a first-party tokenizer.
 */
export type TokenCountTarget = ModelTokenizer | string | Pick<Model, "tokenizer"> | null | undefined;

/** Maps a catalog-resolved tokenizer family to its native implementation. */
export function tokenizerEncodingForModel(model: Pick<Model, "tokenizer"> | null | undefined): natives.Encoding | null {
	return model?.tokenizer ? NATIVE_ENCODING[model.tokenizer] : null;
}

/** Resolves a {@link TokenCountTarget} to the native counter it names. */
export function resolveTokenizerEncoding(target?: TokenCountTarget): natives.Encoding {
	const fallback = NATIVE_ENCODING.o200k;
	if (target === null || target === undefined) return fallback;
	if (typeof target === "string") {
		const family = TOKENIZER_ALIASES[target] ?? target;
		const encoding = (NATIVE_ENCODING as Record<string, natives.Encoding | undefined>)[family];
		if (encoding === undefined) {
			const known = [...Object.keys(NATIVE_ENCODING), ...Object.keys(TOKENIZER_ALIASES)].join(", ");
			throw new Error(`Unknown tokenizer "${target}". Known tokenizers: ${known}`);
		}
		return encoding;
	}
	return tokenizerEncodingForModel(target) ?? fallback;
}

/**
 * Exact local token count for `text` under `target`'s tokenizer family.
 *
 * This is the SDK entry point for "how many tokens does this model bill?".
 * It counts through the same embedded offline vocabulary the session's
 * {@link Tokenizer} uses, without a message cache: `DeepSeek V4` (`deepseek-v4`
 * or `deepseek-v3`) counts with the 128,000-piece base BPE shared by V3
 * through V4, so `countTokens("hello world", "deepseek-v4") === 2`.
 *
 * Arrays count their fragments independently (the addon sums per fragment,
 * not their concatenation), matching how provider requests bill separate
 * text blocks.
 */
export function countTokens(
	text: string | string[],
	target?: TokenCountTarget,
	mode: TokenCountMode = "strict",
): number {
	const encoding = resolveTokenizerEncoding(target);
	try {
		return natives.countTokens(text, encoding);
	} catch (error) {
		const unsupportedEncoding =
			error instanceof Error &&
			(error.message.includes("does not match any variant of enum") ||
				error.message.includes("unknown enum variant"));
		if (!unsupportedEncoding) throw error;
		// A stale addon that lacks this vocabulary: never undercount. Summing
		// per fragment matches the addon's per-fragment billing of arrays.
		const perFragment = (fragment: string): number => {
			const bytes = Buffer.byteLength(fragment, "utf-8");
			return mode === "approximate" ? (bytes + 3) >> 2 : bytes;
		};
		return Array.isArray(text) ? text.reduce((sum, fragment) => sum + perFragment(fragment), 0) : perFragment(text);
	}
}
