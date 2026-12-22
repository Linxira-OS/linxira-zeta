/**
 * Shared compilation for JSON Schema `pattern` and `patternProperties` keys.
 *
 * JSON Schema regexes are ECMA-262 patterns, so Unicode property escapes such
 * as `\p{L}` only work in Unicode (`u`) mode. Compile in Unicode mode first;
 * a pattern that is valid only under Annex B legacy syntax (for example `\Z`)
 * falls back to no flags instead of rejecting a schema the previous validator
 * accepted. Truly malformed patterns produce a diagnostic that names the
 * offending pattern instead of throwing from a validation hot path.
 */

export type CompiledSchemaRegex = { readonly regex: RegExp } | { readonly error: string };

const MAX_CACHED_PATTERNS = 512;
const compiledPatterns = new Map<string, CompiledSchemaRegex>();

function compile(pattern: string): CompiledSchemaRegex {
	try {
		return { regex: new RegExp(pattern, "u") };
	} catch (unicodeError) {
		try {
			return { regex: new RegExp(pattern) };
		} catch {
			const reason = unicodeError instanceof Error ? unicodeError.message : String(unicodeError);
			return { error: `invalid regular expression ${JSON.stringify(pattern)}: ${reason}` };
		}
	}
}

/**
 * Compile and memoize one schema regex. The returned expression never carries
 * `g`/`y`, so sharing it between validations is safe.
 */
export function compileSchemaRegex(pattern: string): CompiledSchemaRegex {
	const cached = compiledPatterns.get(pattern);
	if (cached) return cached;
	const compiled = compile(pattern);
	if (compiledPatterns.size >= MAX_CACHED_PATTERNS) {
		const oldest = compiledPatterns.keys().next();
		if (!oldest.done) compiledPatterns.delete(oldest.value);
	}
	compiledPatterns.set(pattern, compiled);
	return compiled;
}
