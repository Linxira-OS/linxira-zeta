/**
 * Reversible, injective path/scope segment.
 *
 * Lowercasing/collapsing separators would map `a:b`, `a-b`, and `A:B` to one
 * directory or scope, letting distinct instances/profile/bindings share state.
 * Every byte outside `[A-Za-z0-9._-]` is percent-style encoded as `~HH`; `~`
 * itself is encoded, so the mapping is injective and case-preserving.
 */
export function agentProfileSegment(value: string): string {
	let out = "";
	for (const byte of new TextEncoder().encode(value)) {
		const ch = String.fromCharCode(byte);
		const safe =
			(byte >= 48 && byte <= 57) ||
			(byte >= 65 && byte <= 90) ||
			(byte >= 97 && byte <= 122) ||
			byte === 46 ||
			byte === 95 ||
			byte === 45;
		out += safe ? ch : `~${byte.toString(16).padStart(2, "0").toUpperCase()}`;
	}
	if (out.length === 0) return "_";
	if (out === "." || out === "..") return `_${out}`;
	return out;
}
