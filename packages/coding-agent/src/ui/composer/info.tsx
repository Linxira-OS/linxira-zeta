/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The composer's non-interactive info row: turn telemetry under the input
 * (current-turn elapsed, session tokens, prompt-cache hit rate and, when the
 * user enabled it, the live generation rate). It is drawn for reading only:
 * no node here carries an action or takes focus, and the clickable status bar
 * stays its own row below it.
 */
import type { Accessor, JSXNode } from "@linxiraos/pi-tui";
import { formatNumber } from "@linxiraos/pi-utils";
import type { StatusFacts } from "../status/facts";

export interface ComposerInfoModel {
	readonly facts: Accessor<StatusFacts>;
	/** Live generation tokens per second; undefined while the readout is off or idle. */
	readonly rate?: Accessor<number | undefined>;
}

/** Prompt-cache hit rate over the requests billed so far (percent), or undefined before any. */
function cacheHitRate(facts: StatusFacts): number | undefined {
	const { input, cacheRead, cacheWrite } = facts.usage;
	const billed = input + cacheRead + cacheWrite;
	return billed > 0 && cacheRead > 0 ? (cacheRead / billed) * 100 : undefined;
}

export function ComposerInfo(props: ComposerInfoModel): JSXNode {
	return (
		<row key="info" role="zeta.composer.info" align="center" gap="sm" tone="muted">
			{() => {
				const facts = props.facts();
				const started = facts.turnStartedAt;
				const elapsed = started === undefined ? undefined : Math.max(0, facts.now - started);
				const usage = facts.usage;
				const tokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
				const cache = cacheHitRate(facts);
				const rate = props.rate?.();
				if (elapsed === undefined && tokens === 0 && rate === undefined) return undefined;
				return [
					elapsed === undefined ? undefined : (
						<elapsed
							key="elapsed"
							role="zeta.composer.info.elapsed"
							age={elapsed}
							format="short"
							title="Current turn elapsed"
						/>
					),
					tokens === 0 ? undefined : (
						<text
							key="tokens"
							role="zeta.composer.info.tokens"
							text={`${formatNumber(tokens)} tok`}
							wrap="none"
						/>
					),
					cache === undefined ? undefined : (
						<text
							key="cache"
							role="zeta.composer.info.cache"
							text={`cache ${cache.toFixed(1)}%`}
							wrap="none"
							title="Prompt-cache hit rate"
						/>
					),
					rate === undefined ? undefined : (
						<rate
							key="rate"
							role="zeta.composer.info.rate"
							value={Number(rate.toFixed(1))}
							unit="tok"
							title="Generation rate"
						/>
					),
				];
			}}
		</row>
	);
}
