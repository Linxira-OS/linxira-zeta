/**
 * Native Token usage panel for Team Home.
 *
 * Reads the existing `usage.get` read model (`GET /api/usage/daily` through
 * the Pages Host) and renders headline totals, recent daily activity, the
 * model legend and today's hourly series. The read model is honest about
 * absence: `unavailableReason` is shown verbatim and never replaced with
 * fabricated zeros. The "Open statistics" action first probes
 * `stats.dashboard` and then asks the Host to open that exact loopback URL
 * through `usage.openDashboard`.
 *
 * Refresh is event-driven (`useHostInvalidation`), resumes immediately on
 * visibility return, and polls at a low frequency only while the page is
 * visible.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
	ConfigWriteResult,
	PagesClient,
	StatsDashboardReadModel,
	TokenUsageReadModel,
} from "@linxiraos/pages-contract";
import { hostErrorMessage, waitReceipt } from "./hostError";
import { createSingleFlight, useHostInvalidation, type SingleFlight } from "./hostEvents";
import { useI18n } from "./i18n";
import "./styles/usage.css";

/** Wire bucket id for models outside the year's top five. */
export const USAGE_OTHER_MODEL = "其他";
/** Calendar window for the recent-daily bars. */
export const USAGE_RECENT_DAYS = 14;
/** Low-frequency poll while the panel is visible. */
export const USAGE_POLL_MS = 30_000;
const USAGE_TONE_COUNT = 5;

export interface UsageModelTotal {
	readonly id: string;
	readonly tokens: number;
	readonly tone: string;
}

export interface UsageBarPoint {
	readonly key: string;
	readonly label: string;
	readonly totalTokens: number;
	/** 0 for a zero bucket, otherwise 4–100 relative to the series peak. */
	readonly heightPct: number;
}

export interface UsageSummary {
	readonly totalTokens: number;
	readonly todayTokens: number;
	readonly activeDays: number;
	readonly modelTotals: readonly UsageModelTotal[];
	readonly recentDays: readonly UsageBarPoint[];
	readonly hourly: readonly UsageBarPoint[];
}

function tokenValue(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function localDateKey(date: Date): string {
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

/** Model colour tone class; `other` has its own neutral tone. */
export function usageModelTone(modelId: string, orderedModelIds: readonly string[]): string {
	if (modelId === USAGE_OTHER_MODEL) return "usage-tone-other";
	const index = orderedModelIds.indexOf(modelId);
	return `usage-tone-${Math.max(0, index) % USAGE_TONE_COUNT}`;
}

/** Whether the read model carries no recorded series at all. */
export function isUsageEmpty(usage: TokenUsageReadModel): boolean {
	return usage.days.length === 0 && usage.byModel.length === 0 && usage.hours.length === 0;
}

/** Project the raw read model into chart-ready aggregates. */
export function summarizeUsage(usage: TokenUsageReadModel, now: Date = new Date()): UsageSummary {
	const dayTotals = new Map<string, number>();
	let totalTokens = 0;
	for (const day of usage.days) {
		const tokens = tokenValue(day.totalTokens);
		totalTokens += tokens;
		dayTotals.set(day.date, (dayTotals.get(day.date) ?? 0) + tokens);
	}
	let activeDays = 0;
	for (const tokens of dayTotals.values()) if (tokens > 0) activeDays += 1;
	const hourTotal = usage.hours.reduce((sum, row) => sum + tokenValue(row.tokens), 0);
	const todayKey = localDateKey(now);
	const todayTokens = Math.max(dayTotals.get(todayKey) ?? 0, hourTotal);

	const modelIds = [...new Set([...usage.models.map(model => model.id), ...usage.byModel.map(row => row.model)])];
	const modelSums = new Map<string, number>(modelIds.map(id => [id, 0]));
	for (const row of usage.byModel) {
		modelSums.set(row.model, (modelSums.get(row.model) ?? 0) + tokenValue(row.tokens));
	}
	const modelTotals = modelIds.map(id => ({
		id,
		tokens: modelSums.get(id) ?? 0,
		tone: usageModelTone(id, modelIds),
	}));
	const fallbackTotal = modelTotals.reduce((sum, model) => sum + model.tokens, 0);
	if (totalTokens === 0) totalTokens = Math.max(fallbackTotal, hourTotal);

	const recentWindow: { readonly date: string; readonly totalTokens: number }[] = [];
	for (let offset = USAGE_RECENT_DAYS - 1; offset >= 0; offset -= 1) {
		const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
		const date = localDateKey(day);
		recentWindow.push({ date, totalTokens: dayTotals.get(date) ?? 0 });
	}
	const maxDaily = Math.max(1, ...recentWindow.map(point => point.totalTokens));
	const recentDays = recentWindow.map(point => ({
		key: point.date,
		label: point.date.slice(5),
		totalTokens: point.totalTokens,
		heightPct: point.totalTokens > 0 ? Math.max(4, Math.round((point.totalTokens / maxDaily) * 100)) : 0,
	}));

	const hourBuckets = new Array<number>(24).fill(0);
	for (const row of usage.hours) {
		const hour = Math.trunc(row.hour);
		if (hour >= 0 && hour < 24) hourBuckets[hour] += tokenValue(row.tokens);
	}
	const maxHourly = Math.max(1, ...hourBuckets);
	const hourly = hourBuckets.map((tokens, hour) => ({
		key: `h${hour}`,
		label: `${String(hour).padStart(2, "0")}:00`,
		totalTokens: tokens,
		heightPct: tokens > 0 ? Math.max(4, Math.round((tokens / maxHourly) * 100)) : 0,
	}));

	return { totalTokens, todayTokens, activeDays, modelTotals, recentDays, hourly };
}

/** Locale-grouped integer tokens; never throws on an invalid locale token. */
export function formatTokenCount(value: number, locale: string): string {
	const rounded = Math.max(0, Math.round(Number.isFinite(value) ? value : 0));
	try {
		return new Intl.NumberFormat(locale).format(rounded);
	} catch {
		return String(rounded);
	}
}

function formatGeneratedAt(value: string, locale: string): string {
	const parsed = Date.parse(value);
	if (!Number.isFinite(parsed)) return value;
	try {
		return new Date(parsed).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
	} catch {
		return new Date(parsed).toISOString();
	}
}

export interface OpenStatisticsResult {
	readonly ok: boolean;
	readonly url?: string;
	readonly message?: string;
	readonly reason?: string;
}

/**
 * Probe the native statistics dashboard and ask the Host to open that exact
 * deep link. Uses `stats.dashboard` first so an unavailable dashboard returns
 * its real reason instead of a generic opener failure.
 */
export async function openStatisticsDashboard(client: PagesClient): Promise<OpenStatisticsResult> {
	let dashboard: StatsDashboardReadModel;
	try {
		dashboard = await client.query("stats.dashboard", {});
	} catch (cause) {
		return { ok: false, reason: cause instanceof Error ? cause.message : String(cause) };
	}
	if (!dashboard.available || dashboard.url === undefined) {
		return { ok: false, ...(dashboard.reason !== undefined ? { reason: dashboard.reason } : {}) };
	}
	try {
		const handle = await client.command("usage.openDashboard", {});
		const receipt = await waitReceipt<ConfigWriteResult>(client, handle.requestId);
		if (receipt.applied) {
			return {
				ok: true,
				url: dashboard.url,
				...(receipt.message !== undefined ? { message: receipt.message } : {}),
			};
		}
		const reason = receipt.message ?? dashboard.reason;
		return { ok: false, url: dashboard.url, ...(reason !== undefined ? { reason } : {}) };
	} catch (cause) {
		return {
			ok: false,
			url: dashboard.url,
			reason: cause instanceof Error ? cause.message : String(cause),
		};
	}
}

export interface UsagePanelViewProps {
	readonly usage: TokenUsageReadModel | null;
	readonly loading?: boolean;
	readonly error?: string;
	readonly opening?: boolean;
	readonly actionError?: string;
	readonly actionNotice?: string;
	readonly onOpenStatistics?: () => void;
	readonly onRetry?: () => void;
	/** Deterministic clock seam for render tests. */
	readonly now?: Date;
}

/** Presentational usage panel; all data arrives through props. */
export function UsagePanelView({
	usage,
	loading = false,
	error = "",
	opening = false,
	actionError = "",
	actionNotice = "",
	onOpenStatistics,
	onRetry,
	now,
}: UsagePanelViewProps) {
	const { t, locale } = useI18n();
	const summary = useMemo(
		() => (usage !== null && !usage.unavailableReason ? summarizeUsage(usage, now ?? new Date()) : null),
		[now, usage],
	);
	const unavailableReason = usage?.unavailableReason?.trim() ?? "";
	const empty = usage !== null && !unavailableReason && isUsageEmpty(usage);
	const showCharts = summary !== null && !empty && unavailableReason === "";

	return (
		<section className="usage-panel" aria-labelledby="usage-panel-title">
			<header className="usage-panel-head">
				<div className="usage-panel-heading">
					<h3 id="usage-panel-title" className="usage-panel-title">
						{t("usagePanel.title")}
					</h3>
					{usage !== null && usage.generatedAt !== "" ? (
						<span className="usage-panel-updated muted small">
							{t("usagePanel.updated", { time: formatGeneratedAt(usage.generatedAt, locale) })}
						</span>
					) : null}
				</div>
				<div className="usage-panel-actions">
					{onRetry !== undefined && (error !== "" || usage === null) ? (
						<button type="button" className="btn small outline" onClick={onRetry}>
							{t("usagePanel.retry")}
						</button>
					) : null}
					<button
						type="button"
						className="btn small primary"
						disabled={opening || onOpenStatistics === undefined}
						onClick={onOpenStatistics}
					>
						{opening ? t("usagePanel.openingStats") : t("usagePanel.openStats")}
					</button>
				</div>
			</header>

			{actionError !== "" ? (
				<div className="usage-panel-banner is-error" role="alert">
					{actionError}
				</div>
			) : null}
			{actionNotice !== "" ? (
				<div className="usage-panel-banner is-notice" role="status">
					{actionNotice}
				</div>
			) : null}
			{error !== "" && usage !== null ? (
				<div className="usage-panel-banner is-error" role="alert">
					{error}
				</div>
			) : null}

			<div className="usage-panel-body">
				{loading && usage === null ? (
					<p className="usage-panel-state muted">{t("usagePanel.loading")}</p>
				) : error !== "" && usage === null ? (
					<div className="usage-panel-state usage-panel-error" role="alert">
						<span>{error}</span>
						{onRetry !== undefined ? (
							<button type="button" className="btn small outline" onClick={onRetry}>
								{t("usagePanel.retry")}
							</button>
						) : null}
					</div>
				) : usage === null ? (
					<p className="usage-panel-state muted">{t("usagePanel.loading")}</p>
				) : unavailableReason !== "" ? (
					<div className="usage-panel-unavailable" role="status">
						{unavailableReason}
					</div>
				) : empty ? (
					<p className="usage-panel-empty muted">{t("usagePanel.empty")}</p>
				) : showCharts && summary !== null ? (
					<>
						<div className="usage-panel-totals">
							<div className="usage-total">
								<span>{t("usagePanel.total")}</span>
								<strong>{formatTokenCount(summary.totalTokens, locale)}</strong>
							</div>
							<div className="usage-total">
								<span>{t("usagePanel.today")}</span>
								<strong>{formatTokenCount(summary.todayTokens, locale)}</strong>
							</div>
							<div className="usage-total">
								<span>{t("usagePanel.activeDays")}</span>
								<strong>{summary.activeDays}</strong>
							</div>
						</div>

						<div className="usage-panel-grid">
							<section className="usage-panel-section usage-panel-daily" aria-label={t("usagePanel.recentDaily")}>
								<h4>{t("usagePanel.recentDaily")}</h4>
								<div className="usage-bars">
									{summary.recentDays.map(point => (
										<div
											key={point.key}
											className="usage-bar-slot"
											title={t("usagePanel.dayLabel", {
												date: point.key,
												tokens: formatTokenCount(point.totalTokens, locale),
											})}
										>
											<div className="usage-bar-track">
												{point.heightPct > 0 ? (
													<span className="usage-bar-fill" style={{ height: `${point.heightPct}%` }} />
												) : null}
											</div>
											<span className="usage-bar-label">{point.label}</span>
										</div>
									))}
								</div>
							</section>

							<section className="usage-panel-section usage-panel-models" aria-label={t("usagePanel.models")}>
								<h4>{t("usagePanel.models")}</h4>
								{summary.modelTotals.length === 0 ? (
									<p className="usage-panel-note muted">{t("usagePanel.noModels")}</p>
								) : (
									<ul className="usage-legend">
										{summary.modelTotals.map(model => (
											<li key={model.id} className="usage-legend-item">
												<span className={`usage-swatch ${model.tone}`} aria-hidden="true" />
												<span className="usage-legend-name mono">
													{model.id === USAGE_OTHER_MODEL ? t("usagePanel.other") : model.id}
												</span>
												<span className="usage-legend-value">
													{formatTokenCount(model.tokens, locale)}
												</span>
											</li>
										))}
									</ul>
								)}
							</section>

							<section className="usage-panel-section usage-panel-hourly" aria-label={t("usagePanel.todayHourly")}>
								<h4>{t("usagePanel.todayHourly")}</h4>
								{summary.hourly.every(point => point.totalTokens === 0) ? (
									<p className="usage-panel-note muted">{t("usagePanel.noHourly")}</p>
								) : (
									<div className="usage-bars usage-bars-hourly">
										{summary.hourly.map(point => (
											<div
												key={point.key}
												className="usage-bar-slot usage-hour-slot"
												title={t("usagePanel.hourLabel", {
													hour: point.label,
													tokens: formatTokenCount(point.totalTokens, locale),
												})}
											>
												<div className="usage-bar-track">
													{point.heightPct > 0 ? (
														<span className="usage-bar-fill" style={{ height: `${point.heightPct}%` }} />
													) : null}
												</div>
												{point.key === "h0" || point.key === "h6" || point.key === "h12" || point.key === "h18" ? (
													<span className="usage-bar-label">{point.label.slice(0, 2)}</span>
												) : (
													<span className="usage-bar-label" aria-hidden="true" />
												)}
											</div>
										))}
									</div>
								)}
							</section>
						</div>
					</>
				) : (
					<p className="usage-panel-empty muted">{t("usagePanel.empty")}</p>
				)}
			</div>
		</section>
	);
}

/** Live Team Home usage panel: loads, refreshes and owns the statistics action. */
export function UsagePanel({ client }: { client: PagesClient }) {
	const { t } = useI18n();
	const [usage, setUsage] = useState<TokenUsageReadModel | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [opening, setOpening] = useState(false);
	const [actionError, setActionError] = useState("");
	const [actionNotice, setActionNotice] = useState("");
	const flightRef = useRef<SingleFlight | null>(null);
	const flight = flightRef.current ?? (flightRef.current = createSingleFlight());

	const load = useCallback(async () => {
		await flight.run(async () => {
			setError("");
			try {
				const next = await client.query("usage.get", {});
				setUsage(next);
			} catch (cause) {
				setError(hostErrorMessage(cause, t("usagePanel.error")));
			} finally {
				setLoading(false);
			}
		});
	}, [client, flight, t]);

	useEffect(() => {
		if (typeof document === "undefined") return;
		let timer: ReturnType<typeof setInterval> | undefined;
		const hidden = () => document.visibilityState === "hidden";
		const stop = () => {
			if (timer !== undefined) {
				clearInterval(timer);
				timer = undefined;
			}
		};
		const start = () => {
			if (timer !== undefined || hidden()) return;
			timer = setInterval(() => {
				if (!hidden()) void load();
			}, USAGE_POLL_MS);
		};
		const onVisibility = () => {
			if (hidden()) {
				stop();
				return;
			}
			start();
			void load();
		};
		if (!hidden()) {
			start();
			void load();
		}
		document.addEventListener("visibilitychange", onVisibility);
		return () => {
			stop();
			document.removeEventListener("visibilitychange", onVisibility);
		};
	}, [load]);

	useHostInvalidation(client, () => {
		if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
		void load();
	});

	const openStatistics = useCallback(async () => {
		if (opening) return;
		setOpening(true);
		setActionError("");
		setActionNotice("");
		try {
			const result = await openStatisticsDashboard(client);
			if (result.ok) {
				setActionNotice(result.message ?? t("usagePanel.statsOpened"));
			} else {
				setActionError(result.reason ?? t("usagePanel.statsUnavailable"));
			}
		} catch (cause) {
			setActionError(hostErrorMessage(cause, t("usagePanel.statsUnavailable")));
		} finally {
			setOpening(false);
		}
	}, [client, opening, t]);

	return (
		<UsagePanelView
			usage={usage}
			loading={loading}
			error={error}
			opening={opening}
			actionError={actionError}
			actionNotice={actionNotice}
			onOpenStatistics={() => void openStatistics()}
			onRetry={() => void load()}
		/>
	);
}
