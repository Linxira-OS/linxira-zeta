/**
 * Child-process environment for Zeta-owned backends/workers.
 *
 * A terminal started from OMP exports `BUN_OPTIONS`/`NODE_OPTIONS` that preload
 * OMP's own touch hook from the upstream state directory. Zeta must never load upstream state or
 * inherit its instrumentation: a preload survives into a detached backend and
 * can keep console helpers alive after the parent terminal closes.
 */
const OMP_BUN_PRELOAD_RE =
	/(?:^|\s)--preload=(?:"[^"]*[\\/][.]omp[\\/][^"]*"|'[^']*[\\/][.]omp[\\/][^']*'|\S*[\\/][.]omp[\\/]\S*)/gi;
const OMP_NODE_PRELOAD_RE = /[\\/][.]omp[\\/]/i;

/** Remove only OMP-owned preloads; unrelated flags and other NODE_OPTIONS stay. */
export function withoutUpstreamPreloads(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const clean = { ...env };
	const bunOptions = clean.BUN_OPTIONS;
	if (bunOptions !== undefined) {
		const stripped = bunOptions.replace(OMP_BUN_PRELOAD_RE, "").trim();
		if (stripped) clean.BUN_OPTIONS = stripped;
		else delete clean.BUN_OPTIONS;
	}
	if (clean.NODE_OPTIONS && OMP_NODE_PRELOAD_RE.test(clean.NODE_OPTIONS)) delete clean.NODE_OPTIONS;
	return clean;
}
