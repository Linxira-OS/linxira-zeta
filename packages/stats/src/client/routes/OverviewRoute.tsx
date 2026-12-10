import { ArrowRight } from "lucide-react";
import { useMemo, useState } from "react";
import { getOverviewStats, getRecentRequests } from "../api";
import { t, type MessageKey } from "../i18n";
import { Legend, ShareBar, TimeChart } from "../charts";
import { OTHER_COLOR } from "../data/colors";
import {
	formatAiCredits,
	formatCompact,
	formatDurationMs,
	formatErrorRate,
	formatEstimatedCost,
	formatInteger,
	formatMessageCost,
	formatPercent,
	formatRelativeTime,
	formatTokensPerSecond,
} from "../data/formatters";
import { useQuery } from "../data/query";
import { bucketAxis, rangeMeta } from "../data/range";
import { densify } from "../data/series";
import {
	buildDecisionModelShare,
	buildUsageTokenShare,
	sumConversationTokens,
	type TokenShareSegment,
	type TokenShareView,
} from "../data/view-models";
import type { AgentType, MessageStats, TimeRange } from "../types";
import {
	Badge,
	Card,
	ChartSkeleton,
	Dot,
	LabelCell,
	PageHeader,
	QueryView,
	Segmented,
	Stat,
	StatGrid,
	Table,
	TableSkeleton,
} from "../ui";

export interface OverviewRouteProps {
	active: boolean;
	range: TimeRange;
	onRequestClick: (id: number) => void;
}

type ActivityMetric = "requests" | "tokens" | "cost";

const ACTIVITY_OPTIONS = [
	{ value: "requests" as const, label: "Requests" },
	{ value: "tokens" as const, label: "Tokens" },
	{ value: "cost" as const, label: "Cost" },
];

const AGENT_LABEL_KEY: Record<AgentType, "overview.main-agent" | "overview.subagents" | "overview.advisor"> = {
	main: "overview.main-agent",
	subagent: "overview.subagents",
	advisor: "overview.advisor",
};
const AGENT_COLOR: Record<AgentType, string> = {
	main: "var(--chart-primary)",
	subagent: "var(--chart-secondary)",
	advisor: "#9d7bff",
};

const TOKEN_MIX = [
	{ key: "input", labelKey: "overview.uncached-input" as const, color: "#5b8cff" },
	{ key: "cacheRead", labelKey: "overview.cache-read" as const, color: "var(--chart-primary)" },
	{ key: "cacheWrite", labelKey: "overview.cache-write" as const, color: "#f5b54a" },
	{ key: "output", labelKey: "overview.output" as const, color: "var(--chart-secondary)" },
] as const;

export function OverviewRoute({ active, range, onRequestClick }: OverviewRouteProps) {
	const overview = useQuery(["overview", range], ({ signal }) => getOverviewStats(range, signal), { enabled: active });
	const recent = useQuery(["recent-requests"], ({ signal }) => getRecentRequests(12, signal), { enabled: active });
	const [metric, setMetric] = useState<ActivityMetric>("requests");
	const meta = rangeMeta(range);

	const series = useMemo(() => {
		const points = overview.data?.timeSeries ?? [];
		const buckets = bucketAxis(
			range,
			points.map(p => p.timestamp),
		);
		return {
			buckets,
			requests: densify(points, buckets, p => p.requests - p.errors),
			errors: densify(points, buckets, p => p.errors),
			tokens: densify(points, buckets, p => p.tokens),
			cost: densify(points, buckets, p => p.cost),
			all: densify(points, buckets, p => p.requests),
		};
	}, [overview.data, range]);

	const attribution = useMemo(() => {
		const data = overview.data;
		if (!data) return null;
		return {
			usage: buildUsageTokenShare(data.byAgentType, data.bySideChannel),
			decisions: buildDecisionModelShare(data.bySideChannel),
		};
	}, [overview.data]);

	const chartSeries =
		metric === "requests"
			? [
					{ key: "ok", label: t("overview.succeeded"), color: "var(--chart-primary)", values: series.requests },
					{ key: "err", label: t("overview.failed"), color: "var(--bad)", values: series.errors },
				]
			: metric === "tokens"
				? [
						{
							key: "tokens",
							label: t("overview.tokens-legend"),
							color: "var(--chart-primary)",
							values: series.tokens,
						},
					]
				: [
						{
							key: "cost",
							label: t("overview.api-equivalent"),
							color: "var(--chart-secondary)",
							values: series.cost,
						},
					];

	return (
		<div className="page">
			<PageHeader
				title={t("overview.title")}
				description={t("overview.description", {
					window: meta.windowKey ? t(meta.windowKey) : (meta.windowLabel ?? ""),
				})}
			/>

			<QueryView query={overview} skeleton={<ChartSkeleton height={112} />}>
				{({ overall }) => (
					<div data-stale={overview.stale} className="stack" style={{ gap: 16 }}>
						<StatGrid min={190}>
							<Stat
								label={t("overview.api-equivalent-cost")}
								title={t("overview.api-cost-title")}
								value={formatEstimatedCost(overall.totalCost, overall.unpricedRequests)}
								hint={
									overall.unpricedRequests > 0
										? t("overview.unpriced-n", { count: formatInteger(overall.unpricedRequests) })
										: undefined
								}
								spark={series.cost}
								sparkColor="var(--chart-secondary)"
							/>
							<Stat
								label={t("overview.requests")}
								value={formatInteger(overall.totalRequests)}
								hint={t("overview.failed-n", { count: formatInteger(overall.failedRequests) })}
								spark={series.all}
							/>
							<Stat
								label={t("overview.conversation-tokens")}
								title={t("overview.tokens-title")}
								value={formatCompact(sumConversationTokens(overall))}
								hint={t("overview.output-n", { count: formatCompact(overall.totalOutputTokens) })}
								spark={series.tokens}
							/>
							<Stat
								label={t("overview.cache-rate")}
								title={t("overview.cache-rate-title")}
								value={formatPercent(overall.cacheRate)}
								hint={t("overview.cache-saved", { value: formatPercent(overall.cacheSavings) })}
							/>
							<Stat
								label={t("overview.error-rate")}
								value={formatErrorRate(overall.errorRate)}
								hint={t("overview.succeeded-n", { count: formatInteger(overall.successfulRequests) })}
								spark={series.errors}
								sparkColor="var(--bad)"
							/>
						</StatGrid>
						<StatGrid min={140}>
							<Stat
								size="sm"
								label={t("overview.uncached-input")}
								value={formatCompact(overall.totalInputTokens)}
							/>
							<Stat
								size="sm"
								label={t("overview.cache-read")}
								value={formatCompact(overall.totalCacheReadTokens)}
							/>
							<Stat
								size="sm"
								label={t("overview.cache-write")}
								value={formatCompact(overall.totalCacheWriteTokens)}
							/>
							<Stat size="sm" label={t("overview.output")} value={formatCompact(overall.totalOutputTokens)} />
							<Stat
								size="sm"
								label={t("overview.premium-requests")}
								value={formatInteger(Math.round(overall.totalPremiumRequests * 100) / 100)}
							/>
							<Stat size="sm" label={t("overview.ai-credits")} value={formatAiCredits(overall.totalAiuNano)} />
							<Stat
								size="sm"
								label={t("overview.tokens-per-second")}
								value={formatTokensPerSecond(overall.avgTokensPerSecond)}
							/>
							<Stat size="sm" label={t("overview.avg-latency")} value={formatDurationMs(overall.avgDuration)} />
							<Stat size="sm" label={t("overview.avg-ttft")} value={formatDurationMs(overall.avgTtft)} />
						</StatGrid>
					</div>
				)}
			</QueryView>

			<div className="grid grid-main-side">
				<Card
					index={1}
					title={t("overview.activity")}
					description={
						meta.bucketMs < 3_600_000
							? t("overview.per-5m")
							: meta.bucketMs < 86_400_000
								? t("overview.per-hour")
								: t("overview.per-day")
					}
					actions={
						<Segmented
							size="sm"
							options={ACTIVITY_OPTIONS.map(option => ({
								...option,
								label: t(`overview.metric-${option.value}`),
							}))}
							value={metric}
							onChange={setMetric}
						/>
					}
					stale={overview.stale}
				>
					<QueryView query={overview} skeleton={<ChartSkeleton height={260} />}>
						{() => (
							<TimeChart
								buckets={series.buckets}
								bucketMs={meta.bucketMs}
								series={chartSeries}
								height={260}
								format={metric === "cost" ? v => formatEstimatedCost(v, 0) : formatCompact}
							/>
						)}
					</QueryView>
				</Card>

				<Card
					index={2}
					title={t("overview.token-mix")}
					description={t("overview.token-mix-description")}
					stale={overview.stale}
				>
					<QueryView query={overview} skeleton={<ChartSkeleton height={260} />}>
						{({ overall }) => {
							const mix = {
								input: overall.totalInputTokens,
								cacheRead: overall.totalCacheReadTokens,
								cacheWrite: overall.totalCacheWriteTokens,
								output: overall.totalOutputTokens,
							};
							const total = sumConversationTokens(overall);
							return (
								<div className="stack" style={{ gap: 18 }}>
									<div className="stack" style={{ gap: 10 }}>
										<ShareBar
											segments={TOKEN_MIX.map(item => ({
												key: item.key,
												label: t(item.labelKey),
												value: mix[item.key],
												color: item.color,
											}))}
										/>
										<Legend
											items={TOKEN_MIX.map(item => ({
												key: item.key,
												label: t(item.labelKey),
												color: item.color,
												value: total > 0 ? formatPercent(mix[item.key] / total, 0) : "–",
											}))}
										/>
									</div>
									{attribution && (
										<div className="stack" style={{ gap: 10 }}>
											<div className="section-label" style={{ marginBottom: 0 }}>
												{t("overview.by-source")}
											</div>
											<ShareBreakdown view={attribution.usage} />
										</div>
									)}
								</div>
							);
						}}
					</QueryView>
				</Card>
			</div>

			{attribution && attribution.decisions.segments.length > 0 && (
				<Card
					index={3}
					title={t("overview.decision-models")}
					description={t("overview.decision-models-description")}
					stale={overview.stale}
				>
					<ShareBreakdown view={attribution.decisions} wide />
				</Card>
			)}

			<Card
				index={4}
				title={
					<>
						<Dot tone="live" pulse /> {t("overview.latest-requests")}
					</>
				}
				description={t("overview.latest-requests-description")}
				actions={
					<a className="btn" data-size="sm" data-variant="ghost" href={`#/requests?range=${range}`}>
						{t("overview.all-requests")} <ArrowRight size={13} />
					</a>
				}
				flush
			>
				<QueryView query={recent} skeleton={<TableSkeleton rows={8} />}>
					{rows => (
						<Table
							rows={rows}
							rowKey={row => row.id ?? `${row.sessionFile}:${row.entryId}`}
							onRowClick={row => row.id !== undefined && onRequestClick(row.id)}
							columns={REQUEST_COLUMNS.map(column => ({ ...column, header: t(column.headerKey as MessageKey) }))}
							dense
						/>
					)}
				</QueryView>
			</Card>
		</div>
	);
}

const SIDE_CHANNEL_LABEL_KEY: Record<string, MessageKey> = {
	title: "overview.side.title",
	progress: "overview.side.progress",
	judge: "overview.side.judge",
	find: "overview.side.find",
	thinking: "overview.side.thinking",
	visualization: "overview.side.visualization",
	workflow: "overview.side.workflow",
	memory: "overview.side.memory",
	rules: "overview.side.rules",
	composer: "overview.side.composer",
	cache: "overview.side.cache",
	recap: "overview.side.recap",
	compaction: "overview.side.compaction",
};

function segmentLabel(segment: TokenShareSegment): string {
	if (segment.kind === "agent") return t(AGENT_LABEL_KEY[segment.agentType]);
	const key = SIDE_CHANNEL_LABEL_KEY[segment.category];
	if (key) return t(key);
	return segment.category === "" ? t("overview.side.other") : segment.category;
}

function segmentColor(segment: TokenShareSegment, colors: ReadonlyMap<string, string>): string {
	if (segment.kind === "agent") return AGENT_COLOR[segment.agentType];
	return colors.get(segment.category) ?? OTHER_COLOR;
}

/**
 * A share bar over one row per segment: swatch, label, requests, tokens, percent of the bar.
 * `wide` lays the rows out in columns, for a card that spans the page.
 */
function ShareBreakdown({ view, wide = false }: { view: TokenShareView; wide?: boolean }) {
	const { segments, categoryColors } = view;
	return (
		<div className="stack" style={{ gap: 10 }}>
			<ShareBar
				segments={segments.map(s => ({
					key: s.key,
					label: segmentLabel(s),
					value: s.tokens,
					color: segmentColor(s, categoryColors),
				}))}
			/>
			<div className={wide ? "grid grid-3" : "stack"} style={{ gap: wide ? "10px 28px" : 10 }}>
				{segments.map(s => (
					<div key={s.key} className="row" style={{ justifyContent: "space-between" }}>
						<span className="row" style={{ minWidth: 0 }}>
							<span className="swatch" style={{ background: segmentColor(s, categoryColors) }} />
							<span className="truncate">{segmentLabel(s)}</span>
							<span className="dim num" style={{ flexShrink: 0 }}>
								{t("overview.requests-short", { count: formatInteger(s.requests) })}
							</span>
						</span>
						<span className="row" style={{ flexShrink: 0 }}>
							<span className="dim num">{formatCompact(s.tokens)}</span>
							<span className="num" style={{ minWidth: 48, textAlign: "right" }}>
								{formatPercent(s.share)}
							</span>
						</span>
					</div>
				))}
			</div>
		</div>
	);
}

const REQUEST_COLUMNS = [
	{
		key: "model",
		headerKey: "overview.model",
		render: (row: MessageStats) => <LabelCell primary={row.model} secondary={row.provider} />,
	},
	{
		key: "time",
		headerKey: "overview.when",
		render: (row: MessageStats) => <span className="muted">{formatRelativeTime(row.timestamp)}</span>,
	},
	{
		key: "tokens",
		headerKey: "overview.tokens-legend",
		align: "right" as const,
		render: (row: MessageStats) => <span className="num">{formatInteger(row.usage.totalTokens)}</span>,
	},
	{
		key: "cost",
		headerKey: "overview.metric-cost",
		align: "right" as const,
		render: (row: MessageStats) => <span className="num">{formatMessageCost(row, 4)}</span>,
	},
	{
		key: "duration",
		headerKey: "overview.duration",
		align: "right" as const,
		render: (row: MessageStats) => <span className="num">{formatDurationMs(row.duration)}</span>,
	},
	{
		key: "status",
		headerKey: "overview.status",
		align: "right" as const,
		render: (row: MessageStats) =>
			row.errorMessage ? (
				<Badge tone="bad">{t("overview.failed")}</Badge>
			) : (
				<Badge tone="ok">{t("overview.ok")}</Badge>
			),
	},
];
