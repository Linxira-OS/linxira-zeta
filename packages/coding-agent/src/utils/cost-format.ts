/**
 * Compact USD formatting for per-turn/telemetry amounts. Sub-cent turns are
 * common, so values below one dollar keep up to four decimals instead of
 * collapsing to `$0.00`; values below $0.0001 stay an explicit lower bound.
 */
export function formatUsdCost(cost: number): string | undefined {
	if (!Number.isFinite(cost) || cost <= 0) return undefined;
	if (cost < 0.0001) return "<$0.0001";
	if (cost >= 1) return `$${cost.toFixed(2)}`;
	const fixed = cost.toFixed(4).replace(/(\.\d{2}\d*?)0+$/, "$1");
	return `$${fixed}`;
}
