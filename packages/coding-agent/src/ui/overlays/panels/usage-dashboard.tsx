/** @jsxImportSource @linxiraos/pi-tui */
/**
 * `/usage`: a toolbar (Overview/Details tabs, report freshness, Refresh),
 * then the Overview — headline figures, one row per provider with quotas,
 * footnotes naming the rest, a year of daily activity — or Details, the
 * per-provider limit tables; Close at the foot.
 *
 * The terminal draws its own boxed sheet from the same model
 * (`styles/panels/usage-dashboard.ts`): provider cards in columns, a
 * width-fitted calendar, the classic report under Details.
 */
import { resolveUsedFraction, type UsageReport } from "@linxiraos/pi-ai";
import { type JSXNode, untrack } from "@linxiraos/pi-tui";
import { formatDuration, formatNumber } from "@linxiraos/pi-utils";
import type { TspSpan, TspText, TspTone } from "@linxiraos/pi-wire";
import { sanitizeDisplayLine } from "../../../extensibility/inventory/display-text";
import { formatMessage, M } from "../../../i18n";
import { formatAiuCredits } from "../../../session/aiu-billing";
import {
	collapseSharedUsageReports,
	formatLimitTitle,
	summarizeUsageResetCredits,
} from "../../../session/usage-display";
import "../../styles/panels/usage-dashboard";
import { OVERLAY_CLOSE_ACTION } from "../../components/actions";
import { rowsRole } from "../sheet";
import { ActionButton, ActionRow, EscCloseButton, segmentedVariant } from "./common";
import {
	type ActivityFigures,
	absoluteAmount,
	activityErrorDetail,
	activityFigures,
	activityTotals,
	addDays,
	amountText,
	bucketKey,
	buildCalendar,
	CARD_MAX_WINDOWS,
	type Calendar,
	COMPACT_COUNT,
	cardStatus,
	formatCost,
	type LimitStatus,
	localIso,
	MONTH_NAMES,
	type ProviderCard,
	pressureTone,
	type QuotaRow,
	requestsText,
	resetLabel,
	shortDate,
	type UsageDashboardModel,
	type UsageDashboardSubagentOutcome,
	type UsageDashboardSubagentsSummary,
	type UsageDashboardSessionSummary,
} from "./usage-dashboard-model";
import { keyTitle } from "../../styles/panels/common";
import { actionKeyId, cancelKbd } from "../../keys/hints";

/** Weeks the native calendar covers (a year). */
const CALENDAR_WEEKS = 53;
const CALENDAR_ROW_LABELS = ["M", "", "W", "", "F", "", ""];

const STATUS_DOT: Readonly<Record<NonNullable<LimitStatus>, string>> = {
	exhausted: "error",
	warning: "warning",
	ok: "success",
	unknown: "dim",
};

function statusLabel(status: LimitStatus): string {
	switch (status) {
		case "exhausted":
			return M.udStatusExhausted;
		case "warning":
			return M.udStatusUnderPressure;
		case "ok":
			return M.udStatusOk;
		default:
			return M.udStatusUnknown;
	}
}

function dim(text: string): TspSpan[] {
	return [{ s: "dim", t: text }];
}

function StatusDot(props: { readonly status: LimitStatus }): JSXNode {
	const status = props.status ?? "unknown";
	const token = STATUS_DOT[status ?? "unknown"];
	const label = statusLabel(status);
	return <text role="zeta.usage.dot" spans={[{ s: token, t: "●" }]} title={label} aria={label} />;
}

/** `62%` mono (toned by status) and a quiet `left`. */
function leftSpans(fraction: number, status: LimitStatus): TspSpan[] {
	const token = status === "exhausted" ? "mono error" : status === "warning" ? "mono warning" : "mono";
	return [
		{ s: token, t: `${Math.max(0, Math.round((1 - fraction) * 100))}%` },
		{ s: "dim", t: M.udLeftSuffix },
	];
}

function meterTone(status: LimitStatus): TspTone {
	return status === "exhausted" ? "error" : status === "warning" ? "warning" : status === "ok" ? "accent" : "muted";
}

function SectionHead(props: { readonly title: string; readonly children?: JSXNode }): JSXNode {
	return (
		<row key="head" role="zeta.usage.section" gap="sm" align="center">
			<text role="zeta.usage.section.title" spans={[{ t: props.title }]} />
			<spacer grow={1} />
			{props.children}
		</row>
	);
}

function StatTile(props: {
	readonly id: string;
	readonly label: string;
	readonly value: TspText;
	readonly sub: TspText;
	readonly title?: string;
	readonly chart?: JSXNode;
}): JSXNode {
	return (
		<col key={props.id} role="zeta.usage.stat" gap="xs" title={props.title}>
			<text role="zeta.usage.stat.label" spans={[{ t: props.label }]} truncate="end" />
			<row key="figure" gap="md" align="end">
				<text role="zeta.usage.stat.value" spans={props.value as TspSpan[]} truncate="end" />
				{props.chart}
			</row>
			<text role="zeta.usage.stat.sub" spans={props.sub as TspSpan[]} truncate="end" />
		</col>
	);
}

function Footnote(props: {
	readonly id: string;
	readonly label: string;
	readonly cards: readonly ProviderCard[];
	readonly title?: string;
}): JSXNode {
	return (
		<row
			key={props.id}
			role="zeta.usage.footnote"
			align="baseline"
			title={props.title === undefined ? undefined : sanitizeDisplayLine(props.title)}
		>
			<text role="zeta.usage.footnote.k" spans={dim(props.label)} />
			<text spans={[{ t: props.cards.map(card => card.name).join(", ") }]} wrap="word" />
		</row>
	);
}

function Head(props: { readonly model: UsageDashboardModel }): JSXNode {
	const { model } = props;
	const fetchedAt = model.fetchedAt();
	let checked: JSXNode = null;
	if (model.refreshing) checked = <spinner style="dots" label={dim(M.udRefreshing)} />;
	else if (model.refreshError) {
		const error = sanitizeDisplayLine(model.refreshError);
		checked = (
			<text spans={[{ s: "warning", t: formatMessage(M.udRefreshFailedFmt, error) }]} truncate="end" title={error} />
		);
	} else if (fetchedAt) {
		checked = [
			<text spans={dim(M.udUpdated)} />,
			<elapsed age={model.now() - fetchedAt} format="short" />,
			<text spans={dim(M.udAgo)} />,
		];
	}
	const session = model.data.session;
	const context = [session?.title ?? session?.id, session?.model, model.data.repo?.name]
		.filter((part): part is string => Boolean(part))
		.map(part => sanitizeDisplayLine(part));
	const contextTitle = session ? `${requestsText(session.requests)} · ${formatCost(session.cost)}` : undefined;
	return (
		<row key="head" role="zeta.usage.head" gap="md" align="center">
			<tabs
				key="tabs"
				items={[
					{ id: "overview", label: M.udOverviewTab },
					{ id: "detail", label: M.udDetailsTab },
				]}
				active={model.view}
				variant={segmentedVariant}
			/>
			<spacer grow={1} />
			{context.length > 0 && (
				<text role="zeta.usage.context" spans={dim(context.join(" · "))} truncate="end" title={contextTitle} />
			)}
			<row key="checked" gap="xs" align="baseline" shrink={1}>
				{checked}
			</row>
			{model.options.refresh && (
				<ActionButton
					id="refresh"
					label={M.udRefreshAction}
					title={`${M.udRefreshAction}  ${keyTitle("r")}`}
					keys={["r"]}
				/>
			)}
			<EscCloseButton act={OVERLAY_CLOSE_ACTION} />
		</row>
	);
}

function Stats(props: {
	readonly model: UsageDashboardModel;
	readonly framed: readonly ProviderCard[];
	readonly calendar: Calendar | undefined;
	readonly figures: ActivityFigures | undefined;
}): JSXNode {
	const { model, framed, calendar, figures } = props;
	let tightest: { card: ProviderCard; row: QuotaRow; fraction: number } | undefined;
	for (const card of framed) {
		for (const row of card.windows) {
			if (row.fraction !== undefined && (!tightest || row.fraction > tightest.fraction))
				tightest = { card, row, fraction: row.fraction };
		}
	}
	let quota: JSXNode;
	if (tightest) {
		const where = `${sanitizeDisplayLine(tightest.row.label)} · ${tightest.card.name}`;
		const reset = tightest.row.resetMs === undefined ? undefined : resetLabel(model.nowMs, tightest.row.resetMs);
		quota = (
			<StatTile
				id="quota"
				label={M.udTightestQuota}
				value={leftSpans(tightest.fraction, tightest.row.status)}
				sub={dim(where)}
				title={reset ? `${where} · ${reset.title}` : where}
			/>
		);
	} else {
		quota = (
			<StatTile
				id="quota"
				label={M.udTightestQuota}
				value={dim("—")}
				sub={dim(model.cards.length > 0 ? M.udEveryQuotaUntouched : M.udNoQuotasReported)}
			/>
		);
	}
	if (!figures || !calendar) {
		const sub = dim(model.activityError ? M.udHistoryUnavailableShort : M.udLoading);
		return (
			<row key="stats" role="zeta.usage.stats" wrap>
				{quota}
				<StatTile id="year" label={M.udPastYear} value={dim("—")} sub={sub} />
				<StatTile id="month" label={M.udLast30Days} value={dim("—")} sub={sub} />
				<StatTile id="busiest" label={M.udBusiestDay} value={dim("—")} sub={sub} />
			</row>
		);
	}
	const amount = (cost: number, requests: number): TspSpan[] => [
		{ t: figures.priced ? formatCost(cost) : COMPACT_COUNT.format(requests) },
	];
	const counted = (requests: number) =>
		figures.priced ? requestsText(requests) : requests === 1 ? M.udRequestsUnitOne : M.udRequestsUnitMany;
	const spark =
		figures.monthCost > 0 || figures.monthRequests > 0 ? (
			<chart
				key="spark"
				kind="spark"
				token="accent"
				series={figures.month.map(day => ({
					value: figures.priced ? day.cost : day.requests,
					title: `${shortDate(day.date)} · ${formatCost(day.cost)} · ${requestsText(day.requests)}`,
				}))}
			/>
		) : undefined;
	const busiest = figures.busiest;
	return (
		<row key="stats" role="zeta.usage.stats" wrap>
			{quota}
			<StatTile
				id="year"
				label={M.udPastYear}
				value={amount(calendar.totalCost, calendar.totalRequests)}
				sub={dim(counted(calendar.totalRequests))}
			/>
			<StatTile
				id="month"
				label={M.udLast30Days}
				value={amount(figures.monthCost, figures.monthRequests)}
				sub={dim(counted(figures.monthRequests))}
				chart={spark}
			/>
			{busiest ? (
				<StatTile
					id="busiest"
					label={M.udBusiestDay}
					value={amount(busiest.cost, busiest.requests)}
					sub={dim(
						figures.priced
							? `${shortDate(busiest.date)} · ${requestsText(busiest.requests)}`
							: `${M.udRequestsUnitMany} · ${shortDate(busiest.date)}`,
					)}
				/>
			) : (
				<StatTile id="busiest" label={M.udBusiestDay} value={dim("—")} sub={dim(M.udNoActivityYet)} />
			)}
		</row>
	);
}

function QuotaWindow(props: { readonly model: UsageDashboardModel; readonly row: QuotaRow; readonly index: number }) {
	const { row } = props;
	const label: TspSpan[] = [{ t: sanitizeDisplayLine(row.label) }];
	if (row.windowTag) label.push({ s: "dim", t: ` ${sanitizeDisplayLine(row.windowTag)}` });
	const reset = row.resetMs === undefined ? undefined : resetLabel(props.model.nowMs, row.resetMs);
	return (
		<row key={`w${props.index}`} role="zeta.usage.window" gap="md" align="center">
			<text role="zeta.usage.label" spans={label} truncate="end" title={sanitizeDisplayLine(row.label)} />
			{row.fraction === undefined ? (
				<text
					role="zeta.usage.amount"
					spans={[{ s: pressureTone(row.status) ?? "muted", t: amountText(row.amount, row.status, true) }]}
					truncate="end"
				/>
			) : (
				[
					<meter
						value={Math.min(Math.max(row.fraction, 0), 1)}
						style="bar"
						size="md"
						tone={meterTone(row.status)}
					/>,
					<text role="zeta.usage.pct" spans={leftSpans(row.fraction, row.status)} />,
					reset && <text role="zeta.usage.reset" spans={dim(reset.text)} title={reset.title} />,
				]
			)}
		</row>
	);
}

function Provider(props: { readonly model: UsageDashboardModel; readonly card: ProviderCard }): JSXNode {
	const { model, card } = props;
	const who: JSXNode[] = [];
	if (card.accounts > 1)
		who.push(
			<text role="zeta.usage.provider.meta" spans={dim(formatMessage(M.udAccountsCountFmt, card.accounts))} />,
		);
	if (card.resetCredits) {
		const resets = card.resetCredits;
		const details: string[] = [];
		if (resets.redeemableCount !== resets.bankedCount)
			details.push(formatMessage(M.udUsableNowFmt, resets.redeemableCount));
		if (resets.soonestExpiryMs !== undefined)
			details.push(
				resets.soonestExpiryMs > 0
					? formatMessage(M.udExpiresInFmt, formatDuration(resets.soonestExpiryMs))
					: M.udExpired,
			);
		if (resets.redeemableCount === 0 && resets.unavailableReasons.length > 0)
			details.push(formatMessage(M.udUnavailableFmt, sanitizeDisplayLine(resets.unavailableReasons.join(" • "))));
		const label = formatMessage(
			resets.bankedCount === 1 ? M.udResetsBankedOneFmt : M.udResetsBankedManyFmt,
			resets.bankedCount,
		);
		who.push(
			<text
				role="zeta.usage.provider.meta"
				spans={[{ s: resets.redeemableCount > 0 ? "success" : "warning", t: label }]}
				title={details.length > 0 ? `${label} · ${details.join(" · ")}` : label}
			/>,
		);
	}
	for (const account of card.daybreakAccounts ?? []) {
		const name = sanitizeDisplayLine(account);
		who.push(
			<text
				role="zeta.usage.provider.meta"
				spans={[{ s: "success", t: formatMessage(M.udDaybreakFmt, name) }]}
				truncate="middle"
				title={formatMessage(M.udDaybreakAccessFmt, name)}
			/>,
		);
	}
	for (const account of card.unavailableAccounts) {
		const line = formatMessage(M.udNoUsageDataFmt, sanitizeDisplayLine(account));
		who.push(
			<text role="zeta.usage.provider.meta" spans={[{ s: "warning", t: line }]} truncate="middle" title={line} />,
		);
	}
	const hidden = card.windows.length - CARD_MAX_WINDOWS;
	return (
		<row key={card.provider} role="zeta.usage.provider" gap="lg" align="start">
			<col key="who" role="zeta.usage.provider.head" gap="xs">
				<row key="name" gap="sm" align="center">
					<StatusDot status={cardStatus(card)} />
					<text role="zeta.usage.provider.name" spans={[{ t: card.name }]} truncate="end" title={card.name} />
				</row>
				{who}
			</col>
			<col key="windows" role="zeta.usage.windows" grow={1}>
				{card.unlimited ? (
					<text role="zeta.usage.none" spans={[{ s: "muted", t: M.udNoQuotasReported }]} />
				) : (
					[
						card.windows
							.slice(0, CARD_MAX_WINDOWS)
							.map((row, index) => <QuotaWindow model={model} row={row} index={index} />),
						hidden > 0 && (
							<text
								role="zeta.usage.more"
								spans={dim(formatMessage(M.udMoreInDetailsFmt, hidden))}
								title={`${M.udDetailsTip}  ${keyTitle(actionKeyId("tui.select.confirm", "enter"))}`}
							/>
						),
					]
				)}
			</col>
		</row>
	);
}

function Heatmap(props: {
	readonly calendar: Calendar;
	readonly points: readonly { day: string; cost: number; requests: number }[];
	readonly summary: string;
}): JSXNode {
	const { calendar } = props;
	const byDay = new Map(props.points.map(point => [point.day, point]));
	const tips = calendar.cells.map((days, day) =>
		days.map((level, week) => {
			if (level === null) return null;
			const date = addDays(calendar.start, week * 7 + day);
			const point = byDay.get(localIso(date));
			if (!point || (point.cost <= 0 && point.requests <= 0)) return `${shortDate(date)} · ${M.udNoActivity}`;
			const cost = point.cost >= 100 ? `$${Math.round(point.cost)}` : `$${point.cost.toFixed(2)}`;
			const unit = point.requests === 1 ? M.udRequestsUnitOne : M.udRequestsUnitMany;
			return `${shortDate(date)} · ${cost} · ${point.requests} ${unit}`;
		}),
	);
	// A month label needs two free columns before the next one.
	const starts = calendar.monthLabels.flatMap((label, at) => (label ? [{ at, label }] : []));
	const cols = starts.filter((entry, index) => !starts[index + 1] || starts[index + 1]!.at - entry.at > 2);
	return (
		<chart
			key="heatmap"
			kind="heatmap"
			cells={calendar.cells.map(days => days.map(level => (level === null ? null : level / 4)))}
			cols={cols}
			rows={CALENDAR_ROW_LABELS}
			tips={tips}
			token="accent"
			summary={props.summary}
			size="md"
		/>
	);
}

function Activity(props: {
	readonly model: UsageDashboardModel;
	readonly calendar: Calendar | undefined;
	readonly figures: ActivityFigures | undefined;
}): JSXNode {
	const { model, calendar, figures } = props;
	let meta: JSXNode = null;
	if (model.syncing && model.activity) meta = <spinner style="dots" label={dim(M.udSyncing)} />;
	else if (model.syncError) meta = <text role="zeta.usage.section.meta" spans={dim(model.staleNote())} />;
	else if (calendar) {
		const { start, today } = calendar;
		const range = `${start.getDate()} ${MONTH_NAMES[start.getMonth()]} ${start.getFullYear()} – ${today.getDate()} ${MONTH_NAMES[today.getMonth()]} ${today.getFullYear()}`;
		meta = <text role="zeta.usage.section.meta" spans={dim(range)} />;
	}
	let body: JSXNode;
	if (model.activityError) {
		const detail = activityErrorDetail(model.activityError);
		body = (
			<text
				role="zeta.usage.none"
				spans={[
					{
						s: "muted",
						t: detail ? formatMessage(M.udHistoryUnavailableFmt, detail) : M.udHistoryUnavailable,
					},
				]}
				wrap="word"
			/>
		);
	} else if (!model.activity || !calendar || !figures) {
		body = <spinner key="loading" style="dots" label={[{ s: "muted", t: M.udHistoryLoading }]} />;
	} else {
		const quiet = formatMessage(M.udNoActivityWeeksFmt, CALENDAR_WEEKS);
		const summary =
			calendar.totalRequests > 0 || calendar.totalCost > 0
				? formatMessage(M.udActivityRangeFmt, activityTotals(calendar), CALENDAR_WEEKS)
				: quiet;
		const streak = formatMessage(
			M.udStreakFmt,
			figures.activeDays,
			figures.activeDays === 1 ? "" : "s",
			figures.longestStreak,
			figures.longestStreak === 1 ? "" : "s",
		);
		body = [
			<Heatmap calendar={calendar} points={model.activity} summary={summary} />,
			<row key="foot" role="zeta.usage.activity.foot" gap="md" align="center">
				<text spans={dim(figures.activeDays > 0 ? streak : quiet)} truncate="end" />
				<spacer grow={1} />
				<row key="legend" role="zeta.usage.legend" gap="sm" align="center">
					<text spans={dim(M.udHeatLess)} />
					<chart key="scale" kind="heatmap" cells={[[0, 0.25, 0.5, 0.75, 1]]} token="accent" size="md" />
					<text spans={dim(M.udHeatMore)} />
				</row>
			</row>,
		];
	}
	return (
		<col key="activity" role="zeta.usage.activity">
			<SectionHead title={M.udActivityTitle}>{meta}</SectionHead>
			{body}
		</col>
	);
}

function subagentOutcomeLabel(outcome: UsageDashboardSubagentOutcome): string {
	switch (outcome) {
		case "running":
			return M.transcriptOutcomeRunning;
		case "completed":
			return M.transcriptOutcomeCompleted;
		case "failed":
			return M.transcriptOutcomeFailed;
		case "aborted":
			return M.transcriptOutcomeAborted;
	}
}

function subagentOutcomeTone(outcome: UsageDashboardSubagentOutcome): TspTone {
	switch (outcome) {
		case "running":
			return "accent";
		case "completed":
			return "success";
		case "failed":
			return "error";
		default:
			return "warning";
	}
}

function SessionUsage(props: {
	readonly session: UsageDashboardSessionSummary | undefined;
	readonly subagents: UsageDashboardSubagentsSummary | undefined;
}): JSXNode {
	const { session, subagents } = props;
	if (!session && !subagents) return null;
	const rows: JSXNode[] = [];
	if (session) {
		rows.push(
			<row key="main" role="zeta.usage.main" gap="sm" align="baseline">
				<text spans={dim(`${M.udMainAgent}:`)} />
				<text spans={[{ s: "strong", t: formatCost(session.ownCost ?? session.cost) }]} />
				<text
					spans={dim(
						`· ${formatMessage(M.udSubagentTokensFmt, formatNumber(session.ownTokens ?? session.totalTokens))} · ${requestsText(session.ownRequests ?? session.requests)}`,
					)}
				/>
			</row>,
		);
	}
	if (subagents) {
		if (subagents.count === 0) {
			rows.push(<text key="none" role="zeta.usage.subagents.none" spans={dim(M.udSubagentsNone)} />);
		} else {
			const count = formatMessage(M.udSubagentsCountFmt, formatNumber(subagents.count));
			const finished = subagents.completed + subagents.failed + subagents.aborted;
			const summary = [
				subagents.cost > 0
					? `${formatCost(subagents.cost)} · ${formatMessage(M.udSubagentsAvgCostFmt, formatCost(subagents.averageCost))}`
					: undefined,
				subagents.tokens > 0
					? formatMessage(M.udSubagentsAvgTokensFmt, formatNumber(Math.round(subagents.averageTokens)))
					: undefined,
				subagents.successRate !== undefined
					? formatMessage(
							M.udSuccessRateFmt,
							Math.round(subagents.successRate * 100),
							subagents.completed,
							finished,
						)
					: undefined,
			].filter((part): part is string => part !== undefined);
			rows.push(
				<row key="subagents-head" role="zeta.usage.subagents" gap="sm" align="baseline" wrap>
					<text spans={dim(`${M.udSubagentsTitle}:`)} />
					<text spans={[{ t: count }]} />
					{subagents.running > 0 && (
						<text
							spans={[{ s: "accent", t: `· ${subagents.running} ${M.transcriptOutcomeRunning.toLowerCase()}` }]}
						/>
					)}
					{summary.length > 0 && <text spans={dim(`· ${summary.join(" · ")}`)} truncate="end" />}
				</row>,
			);
			for (const row of subagents.rows) {
				const details = [
					subagentOutcomeLabel(row.outcome),
					row.cost > 0 ? formatCost(row.cost) : undefined,
					row.tokens > 0 ? formatMessage(M.udSubagentTokensFmt, formatNumber(row.tokens)) : undefined,
					row.speed !== undefined
						? formatMessage(M.udTokensPerSecFmt, formatNumber(Math.max(1, Math.round(row.speed))))
						: undefined,
					row.requests > 0 ? requestsText(row.requests) : undefined,
				]
					.filter((part): part is string => part !== undefined)
					.join(" · ");
				rows.push(
					<row
						key={`subagent:${row.id}`}
						role="zeta.usage.subagent"
						gap="sm"
						align="baseline"
						actions={{ click: `open-subagent:${row.id}` }}
						title={`${sanitizeDisplayLine(row.name)} · ${M.udSubagentOpenTip}`}
					>
						<text spans={[{ s: subagentOutcomeTone(row.outcome), t: "●" }]} />
						<text spans={[{ t: sanitizeDisplayLine(row.name) }]} truncate="end" />
						<text spans={dim(details)} truncate="end" />
					</row>,
				);
			}
		}
	}
	return (
		<col key="session-usage" role="zeta.usage.session" gap="xs">
			<SectionHead title={M.udSessionTitle} />
			{rows}
		</col>
	);
}

function Overview(props: { readonly model: UsageDashboardModel }): JSXNode {
	const { model } = props;
	const framed: ProviderCard[] = [];
	const untouched: ProviderCard[] = [];
	const unreported: ProviderCard[] = [];
	const unmetered: ProviderCard[] = [];
	for (const card of model.cards) {
		const shown = card.windows.length > 0 || card.resetCredits !== undefined || card.daybreakAccounts !== undefined;
		if (!shown) (card.unavailableAccounts.length > 0 ? unreported : unmetered).push(card);
		else (card.idle ? untouched : framed).push(card);
	}
	const notes: JSXNode[] = [];
	if (untouched.length > 0) notes.push(<Footnote id="idle" label={M.udUntouched} cards={untouched} />);
	if (unreported.length > 0) {
		const accounts = unreported.flatMap(card => card.unavailableAccounts.map(account => `${card.name} (${account})`));
		notes.push(
			<Footnote
				id="unreported"
				label={M.udNoUsageDataLabel}
				cards={unreported}
				title={formatMessage(M.udNoUsageReportTipFmt, accounts.join(", "))}
			/>,
		);
	}
	if (unmetered.length > 0) {
		const why = unmetered.flatMap(card => card.notes.map(note => `${card.name}: ${note}`));
		notes.push(
			<Footnote
				id="unmetered"
				label={M.udNoQuotasReported}
				cards={unmetered}
				title={why.length > 0 ? why.join(" • ") : M.udNoQuotaWindowsTip}
			/>,
		);
	}
	const points = model.activity;
	const calendar = points ? buildCalendar(points, CALENDAR_WEEKS, model.now()) : undefined;
	const figures = points && calendar ? activityFigures(points, calendar) : undefined;
	const sessionAiu = model.options.sessionAiu;
	const sessionAiuSummary = sessionAiu ? (
		<row key="session-aiu" role="zeta.usage.session-aiu" wrap>
			<StatTile
				id="session-aiu"
				label={M.udSessionCredits}
				value={[{ t: formatAiuCredits(sessionAiu, 4) }]}
				sub={dim(
					sessionAiu.unknownCalls > 0
						? formatMessage(
								sessionAiu.unknownCalls === 1 ? M.udSessionUnknownCallsOneFmt : M.udSessionUnknownCallsManyFmt,
								sessionAiu.unknownCalls.toLocaleString(),
							)
						: M.udSessionReported,
				)}
				title={
					sessionAiu.unknownCalls > 0
						? formatMessage(M.udSessionLowerBoundFmt, sessionAiu.unknownCalls.toLocaleString())
						: M.udSessionChargeTip
				}
			/>
		</row>
	) : null;
	const subagents = model.data.subagents;
	const hasSessionUsage = Boolean(model.data.session || subagents);
	const quiet = calendar !== undefined && calendar.totalCost <= 0 && calendar.totalRequests <= 0;
	if (
		framed.length === 0 &&
		quiet &&
		!model.activityError &&
		!model.syncError &&
		sessionAiu === undefined &&
		!hasSessionUsage
	) {
		return (
			<col key="empty" role="zeta.usage.empty" gap="sm" align="center">
				<icon key="icon" name="gauge" />
				<text role="zeta.usage.empty.title" spans={[{ t: M.udEmptyTitle }]} />
				<text
					role="zeta.usage.empty.body"
					spans={[
						{
							s: "muted",
							t: M.udEmptyBody,
						},
					]}
					wrap="word"
				/>
				{notes.length > 0 && (
					<col key="footnotes" gap="xs">
						{notes}
					</col>
				)}
			</col>
		);
	}
	const accounts = framed.reduce((sum, card) => sum + card.accounts, 0);
	const meta = [
		framed.length === 1 ? M.udProviderCountOneFmt : formatMessage(M.udProviderCountManyFmt, framed.length),
	];
	if (accounts > framed.length) meta.push(formatMessage(M.udAccountsCountFmt, accounts));
	return [
		<SessionUsage key="session-usage" session={model.data.session} subagents={subagents} />,
		<Stats key="stats" model={model} framed={framed} calendar={calendar} figures={figures} />,
		<col key="quotas" role="zeta.usage.quotas">
			<SectionHead title={M.udQuotasTitle}>
				{framed.length > 0 && (
					<text role="zeta.usage.section.meta" spans={dim(meta.join(" · "))} title={M.udQuotasNote} />
				)}
			</SectionHead>
			{sessionAiuSummary}
			{framed.map(card => (
				<Provider model={model} card={card} />
			))}
			{model.cards.length === 0 ? (
				<text role="zeta.usage.none" spans={[{ s: "muted", t: M.udNoUsageData }]} wrap="word" />
			) : (
				framed.length === 0 && (
					<text role="zeta.usage.none" spans={[{ s: "muted", t: M.udNothingUsed }]} wrap="word" />
				)
			)}
			{notes}
		</col>,
		<Activity model={model} calendar={calendar} figures={figures} />,
	];
}

/** Account name of a report in Details: email, account, project, else `account N`, with its org. */
function accountLabel(report: UsageReport, projectId: string | undefined, index: number): string {
	const metadata = report.metadata;
	const pick = (value: unknown) => (typeof value === "string" && value ? value : undefined);
	const identity =
		pick(metadata?.email) ??
		pick(metadata?.accountId) ??
		pick(metadata?.projectId) ??
		pick(projectId) ??
		formatMessage(M.udAccountFmt, index + 1);
	const org = pick(metadata?.orgName);
	return sanitizeDisplayLine(org && org !== identity ? `${identity} (${org})` : identity);
}

const LIMIT_COLUMN_IDS: readonly {
	readonly id: string;
	readonly head: "udColLimit" | "udColAccount" | "udColLeft" | "udColResets";
	readonly grow?: number;
	readonly truncate?: "middle";
	readonly align?: "end";
	readonly priority: number;
}[] = [
	{ id: "limit", head: "udColLimit", grow: 1, priority: 4 },
	{ id: "account", head: "udColAccount", truncate: "middle", priority: 1 },
	{ id: "left", head: "udColLeft", align: "end", priority: 3 },
	{ id: "reset", head: "udColResets", align: "end", priority: 2 },
];

function DetailReport(props: { readonly model: UsageDashboardModel; readonly card: ProviderCard }): JSXNode {
	const { model, card } = props;
	const nowMs = model.nowMs;
	const reports = collapseSharedUsageReports(model.data.reports).filter(report => report.provider === card.provider);
	const unavailable = card.unavailableAccounts;
	const facts: { k: TspText; v: TspText }[] = [];
	const notes = [...new Set(reports.flatMap(report => report.notes ?? []))];
	if (notes.length > 0) facts.push({ k: [{ s: "muted", t: M.udNotes }], v: sanitizeDisplayLine(notes.join(" • ")) });
	for (const [index, report] of reports.entries()) {
		const resets = summarizeUsageResetCredits(report.resetCredits, nowMs);
		if (!resets || resets.bankedCount <= 0) continue;
		const value: TspSpan[] = [
			{
				s: resets.redeemableCount > 0 ? "success" : "warning",
				t: formatMessage(
					resets.bankedCount === 1 ? M.udSavedResetOneFmt : M.udSavedResetManyFmt,
					resets.bankedCount,
				),
			},
		];
		if (resets.redeemableCount !== resets.bankedCount)
			value.push({ s: "muted", t: ` · ${formatMessage(M.udUsableNowFmt, resets.redeemableCount)}` });
		if (resets.soonestExpiry) {
			const remaining = Date.parse(resets.soonestExpiry) - nowMs;
			const date = resets.soonestExpiry.slice(0, 10);
			value.push({
				s: "muted",
				t:
					remaining > 0
						? ` · ${formatMessage(M.udExpiresInFmt, formatDuration(remaining))} (${date})`
						: ` · ${M.udExpired} (${date})`,
			});
		}
		if (resets.redeemableCount === 0 && resets.unavailableReason)
			value.push({
				s: "muted",
				t: ` · ${formatMessage(M.udUnavailableFmt, sanitizeDisplayLine(resets.unavailableReason))}`,
			});
		const first = report.limits[0];
		facts.push({
			k: [
				{
					s: "muted",
					t: formatMessage(M.udResetsFactFmt, accountLabel(report, first?.scope.projectId, index)),
				},
			],
			v: value,
		});
	}
	const buckets = new Map<string, { label: string; window?: string; rows: Record<string, TspText>[] }>();
	const limitNotes = new Set<string>();
	for (const [index, report] of reports.entries()) {
		for (const limit of report.limits) {
			const label = sanitizeDisplayLine(formatLimitTitle(limit));
			const key = bucketKey(label, limit);
			let bucket = buckets.get(key);
			if (!bucket) {
				const windowLabel = limit.window?.label ?? limit.window?.id ?? limit.scope.windowId;
				const named =
					!windowLabel ||
					windowLabel.toLowerCase() === "quota window" ||
					label.toLowerCase().includes(windowLabel.toLowerCase());
				bucket = { label, window: named ? undefined : sanitizeDisplayLine(windowLabel), rows: [] };
				buckets.set(key, bucket);
			}
			const fraction = resolveUsedFraction(limit);
			const resetsAt = limit.window?.resetsAt;
			const remaining = resetsAt !== undefined ? resetsAt - nowMs : 0;
			const resetText =
				resetsAt !== undefined && remaining > 0
					? limit.window?.resetLabel
						? `${limit.window.resetLabel} in ${formatDuration(remaining)}`
						: formatMessage(M.udResetsInFmt, formatDuration(remaining))
					: "";
			bucket.rows.push({
				account: [{ s: "muted", t: accountLabel(report, limit.scope.projectId, index) }],
				left:
					fraction === undefined
						? [
								{
									s: pressureTone(limit.status) ?? "muted",
									t: amountText(absoluteAmount([limit]), limit.status, true),
								},
							]
						: leftSpans(fraction, limit.status),
				reset: resetText ? dim(resetText) : "",
			});
			for (const note of limit.notes ?? []) limitNotes.add(sanitizeDisplayLine(note));
		}
	}
	const rows: { id: string; cells: Record<string, TspText> }[] = [];
	for (const bucket of buckets.values()) {
		for (const [index, cells] of bucket.rows.entries()) {
			const limit: TspSpan[] =
				index === 0 ? [{ t: bucket.label }, ...(bucket.window ? dim(` ${bucket.window}`) : [])] : [];
			rows.push({ id: `r${rows.length}`, cells: { limit, ...cells } });
		}
	}
	return (
		<col key={card.provider} role="zeta.usage.report" gap="sm">
			<row key="head" role="zeta.usage.report.head" gap="sm" align="baseline">
				<StatusDot status={cardStatus(card)} />
				<text role="zeta.usage.provider.name" spans={[{ t: card.name }]} truncate="end" />
				{card.accounts > 1 && (
					<text role="zeta.usage.provider.meta" spans={dim(formatMessage(M.udAccountsCountFmt, card.accounts))} />
				)}
			</row>
			{unavailable.map(label => (
				<text
					spans={[{ s: "muted", t: formatMessage(M.udNoUsageDataFmt, sanitizeDisplayLine(label)) }]}
					wrap="word"
				/>
			))}
			{facts.length > 0 && <kv key="facts" items={facts} layout="grid" role="zeta.usage.facts" />}
			{buckets.size > 0
				? [
						<table
							key="limits"
							cols={LIMIT_COLUMN_IDS.map(column => ({
								...column,
								head: M[column.head],
							}))}
							rows={rows}
							role="zeta.usage.limits"
						/>,
						[...limitNotes].map(note => <text spans={[{ s: "muted", t: note }]} wrap="word" />),
					]
				: unavailable.length === 0 && <text spans={[{ s: "muted", t: M.udNoQuotasReported }]} truncate="end" />}
		</col>
	);
}

function Details(props: { readonly model: UsageDashboardModel }): JSXNode {
	const { model } = props;
	if (model.cards.length === 0) return <text role="zeta.usage.none" spans={[{ s: "muted", t: M.udNoUsageData }]} />;
	return model.cards.map(card => <DetailReport model={model} card={card} />);
}

export function UsageDashboard(props: { readonly model: UsageDashboardModel }): JSXNode {
	const { model } = props;
	return () => {
		model.rev();
		return untrack(() => {
			const view = model.view;
			return (
				<col
					gap="lg"
					role={rowsRole("zeta.usage.dashboard")}
					term={{ model, rev: untrack(model.rev) }}
					onKey={key => model.key(key.id)}
					onAction={act => {
						if (act === "refresh") void model.refresh();
						else if (act === "close" || act === OVERLAY_CLOSE_ACTION) model.close();
						else if (act === "detail") model.setView("detail");
						else if (act === "overview") model.setView("overview");
						else if (act === "back") model.back();
						else if (act.startsWith("open-subagent:")) model.openSubagent(act.slice("open-subagent:".length));
					}}
					onSelect={(item, event) => {
						if (event.key.split("/").pop() === "tabs" && (item === "overview" || item === "detail"))
							if (item !== model.view) model.setView(item);
					}}
					onActivate={(item, event) => {
						if (event.key.split("/").pop() === "tabs" && (item === "overview" || item === "detail"))
							if (item !== model.view) model.setView(item);
					}}
				>
					<Head model={model} />
					<col key={view} role="zeta.usage.body" gap="lg">
						{view === "detail" ? <Details model={model} /> : <Overview model={model} />}
					</col>
					<ActionRow nodeKey="actions" variant="split">
						{view === "overview" ? (
							<ActionButton
								id="close"
								label={M.adCloseItem}
								title={`${M.adCloseItem}  ${keyTitle(actionKeyId("tui.select.cancel", "escape"))}`}
								keys={cancelKbd()}
							/>
						) : (
							<ActionButton id="close" label={M.adCloseItem} />
						)}
					</ActionRow>
				</col>
			);
		});
	};
}
