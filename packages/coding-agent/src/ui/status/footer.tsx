/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The footer: a `status` bar (`zeta.footer`) — the working directory (and
 * branch), the usage counters, billing and context on the left, the model
 * and thinking level on the right — and, while extensions report any, their
 * statuses as one line (`zeta.footer.extensions`) in an `zeta.footer.panel`.
 *
 * Terminal look: `src/ui/styles/status/footer.ts` (path row, then the stats
 * row with the model right-aligned).
 */
import { type Accessor, computed, For, type JSXNode, Show } from "@linxiraos/pi-tui";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { formatNumber } from "@linxiraos/pi-utils";
import type { TspSpan, TspTone } from "@linxiraos/pi-wire";
import { M } from "../../i18n";
import { sanitizeStatusText } from "../../modes/view-model/chrome/shared";
import { shortenPath } from "../../utils/render-utils";
import "../styles/status";
import type { StatusUsage } from "./facts";
import {
	billingSummary,
	compactionCountMark,
	contextColor,
	contextLevel,
	contextTone,
	formatContextUsage,
} from "./format";

/** What the footer shows. */
export interface FooterFacts {
	readonly model?: { readonly id: string; readonly thinking: boolean; readonly contextWindow?: number };
	readonly thinkingLevel?: string;
	readonly autoThinking?: boolean;
	readonly autoResolvedLevel?: string;
	readonly usage: StatusUsage;
	readonly usingSubscription: boolean;
	/** Context occupancy; undefined while the session has none to report. */
	readonly context?: {
		readonly tokens: number | null;
		readonly window: number;
		readonly percent: number | null;
		/** Times the active branch's context was compacted; absent before the first. */
		readonly compactions?: number;
	};
	readonly autoCompact: boolean;
	readonly cwd: string;
	readonly home?: string;
	/** Branch, bookmark or change id of the working copy. */
	readonly branch?: string | null;
	/** Extension statuses, ordered by key. */
	readonly statuses: readonly string[];
}

/** One `seg` of the footer bar. */
export interface FooterSeg {
	readonly key: string;
	readonly side: "left" | "right";
	readonly priority: number;
	readonly spans: TspSpan[];
	readonly icon?: string;
	readonly tone?: TspTone;
}

/** The footer bar's segments for `facts`. */
export function footerSegs(facts: FooterFacts): FooterSeg[] {
	const symbols = currentTheme().symbols;
	const segs: FooterSeg[] = [];
	const path: TspSpan[] = [{ t: shortenPath(facts.cwd, facts.home), s: "path dim" }];
	if (facts.branch) path.push({ t: ` (${facts.branch})`, s: "dim" });
	segs.push({ key: "path", side: "left", priority: 6, icon: "folder", spans: path });
	const { usage } = facts;
	const counters: [string, string, number][] = [
		["input", "↑", usage.input],
		["output", "↓", usage.output],
		["cache-read", "R", usage.cacheRead],
		["cache-write", "W", usage.cacheWrite],
	];
	for (const [key, glyph, amount] of counters) {
		if (amount)
			segs.push({ key, side: "left", priority: 1, spans: [{ t: `${glyph}${formatNumber(amount)}`, s: "dim" }] });
	}
	const billing = billingSummary(
		{
			cost: usage.cost,
			usingSubscription: facts.usingSubscription,
			premiumRequests: usage.premiumRequests,
			aiu: usage.aiu,
			digits: 3,
		},
		symbols,
	);
	if (billing) segs.push({ key: "cost", side: "left", priority: 3, spans: [{ t: billing, s: "dim" }] });
	const contextFacts = facts.context;
	const window = contextFacts?.window ?? facts.model?.contextWindow ?? 0;
	const percent = window > 0 ? (contextFacts ? contextFacts.percent : 0) : null;
	const level = percent !== null ? contextLevel(percent, window) : "normal";
	const contextText =
		percent === null && window > 0
			? formatNumber(window) + compactionCountMark(contextFacts?.compactions)
			: formatContextUsage(percent, window, contextFacts?.tokens ?? 0, contextFacts?.compactions);
	const context: TspSpan[] = [{ t: contextText, s: contextColor(level) }];
	const auto = symbols.icon("auto");
	if (facts.autoCompact && auto) context.push({ t: ` ${auto}`, s: "dim" });
	const tone = contextTone(level);
	segs.push({ key: "context", side: "left", priority: 4, icon: "context", spans: context, ...(tone ? { tone } : {}) });
	let model = facts.model?.id || M.statusNoModel;
	if (facts.model?.thinking) {
		const level = facts.autoThinking
			? `${symbols.symbol("thinking.autoPending")} ${facts.autoResolvedLevel ?? "auto"}`
			: (facts.thinkingLevel ?? "off");
		model += ` • ${level}`;
	}
	segs.push({ key: "model", side: "right", priority: 5, icon: "model", spans: [{ t: model, s: "dim" }] });
	return segs;
}

export interface FooterProps {
	readonly facts: Accessor<FooterFacts>;
}

export function Footer(props: FooterProps): JSXNode {
	const segs = computed(() => footerSegs(props.facts()));
	const byKey = computed(() => new Map(segs().map(seg => [seg.key, seg])));
	const keys = computed(() => segs().map(seg => seg.key), {
		equals: (a, b) => a.length === b.length && a.every((key, i) => key === b[i]),
	});
	const statuses = computed(() => props.facts().statuses.map(sanitizeStatusText).join(" "));
	const bar = (
		<status key="bar" role="zeta.footer">
			<For each={keys}>
				{key => {
					const seg = () => byKey().get(key);
					return (
						<seg
							key={key}
							role={`zeta.footer.${key}`}
							side={() => seg()?.side}
							priority={() => seg()?.priority}
							icon={() => seg()?.icon}
							spans={() => seg()?.spans}
							tone={() => seg()?.tone}
						/>
					);
				}}
			</For>
		</status>
	);
	const extensions = <text key="ext" role="zeta.footer.extensions" text={statuses} wrap="none" />;
	return (
		<Show when={() => props.facts().statuses.length > 0} fallback={bar}>
			<col role="zeta.footer.panel">
				{bar}
				{extensions}
			</col>
		</Show>
	);
}
