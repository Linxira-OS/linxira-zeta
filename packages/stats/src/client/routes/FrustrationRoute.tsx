import { errorMessage } from "@linxiraos/pi-utils/type-guards";
import { Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	cancelFrustrationRun,
	getFrustrationDashboardStats,
	getFrustrationEstimate,
	startFrustrationRun,
} from "../api";
import { BarList, Chart, type ChartSeries, Legend, TimeChart, useHiddenSeries } from "../charts";
import { t } from "../i18n";
import { SERIES_COLORS } from "../data/colors";
import { formatCost, formatInteger, formatPercent } from "../data/formatters";
import { useQuery } from "../data/query";
import { bucketAxis, rangeMeta } from "../data/range";
import type {
	FrustrationCounts,
	FrustrationEstimate,
	FrustrationJobStatus,
	FrustrationModelStats,
	ModelSideCounts,
	ModelSideModelStats,
	ModelSideSessionStats,
	ModelSideTimeSeriesPoint,
	TimeRange,
} from "../types";
import {
	Badge,
	Card,
	ChartSkeleton,
	type Column,
	Dot,
	EmptyState,
	KeyValues,
	Modal,
	PageHeader,
	QueryView,
	Segmented,
	Stat,
	StatGrid,
	Table,
	TableSkeleton,
} from "../ui";
import "./frustration.css";

export interface FrustrationRouteProps {
	active: boolean;
	range: TimeRange;
}

/** While a judge run is active every poll re-renders with the verdicts landed so far. */
const RUNNING_POLL_MS = 1_000;
/** Rows under this many messages are too noisy to compare; hidden unless asked for. */
const MIN_MESSAGES = 50;
/** Below this judged share a row is mostly classified by the regex fallback. */
const MIN_JUDGED_SHARE = 0.5;
/** Segmented-control value for "every model class". */
const ALL_CLASSES = "*";

export function FrustrationRoute({ active, range }: FrustrationRouteProps) {
	const [running, setRunning] = useState(false);
	const stats = useQuery(["frustration", range], ({ signal }) => getFrustrationDashboardStats(range, signal), {
		enabled: active,
		pollMs: running ? RUNNING_POLL_MS : undefined,
	});
	const meta = rangeMeta(range);

	const jobState = stats.data?.job.state;
	useEffect(() => {
		if (jobState !== undefined) setRunning(jobState === "running");
	}, [jobState]);

	const { refetch } = stats;
	const handleRunStarted = useCallback(() => {
		setRunning(true);
		refetch();
	}, [refetch]);

	return (
		<div className="page">
			<PageHeader
				title={t("frustration.title")}
				description={t("frustration.description", { window: t(meta.windowKey) })}
			/>

			<QueryView query={stats} skeleton={<ChartSkeleton height={96} />}>
				{data => (
					<div data-stale={stats.stale}>
						<FrustrationSummary overall={data.overall} />
					</div>
				)}
			</QueryView>

			<QueryView
				query={stats}
				skeleton={
					<Card index={1} title={t("frustration.quality-radar")}>
						<ChartSkeleton height={260} />
					</Card>
				}
			>
				{data => <QualityRadarCard overall={data.overall} stale={stats.stale} />}
			</QueryView>

			<QueryView query={stats} skeleton={<ChartSkeleton height={120} />}>
				{data => (
					<JudgePanel
						active={active}
						range={range}
						judgeAvailable={data.judgeAvailable}
						job={data.job}
						onRunStarted={handleRunStarted}
						onRunChanged={refetch}
					/>
				)}
			</QueryView>

			<QueryView
				query={stats}
				skeleton={
					<Card index={2} title={t("frustration.by-model")}>
						<ChartSkeleton height={340} />
						<TableSkeleton rows={6} />
					</Card>
				}
			>
				{data => <FrustrationModelsSection models={data.byModel} stale={stats.stale} />}
			</QueryView>

			{/* Model side: the same page, second section. Its signals are
			    language-neutral lexicons computed at ingest, so it needs no
			    judge run and appears immediately. */}
			<QueryView query={stats} skeleton={<ChartSkeleton height={96} />}>
				{data => (
					<div className="frustration-model-summary" data-stale={stats.stale}>
						<ModelSideSummary overall={data.modelSide.overall} window={t(meta.windowKey)} />
					</div>
				)}
			</QueryView>

			<QueryView
				query={stats}
				skeleton={
					<Card index={4} title={t("frustration.model-by-model")}>
						<ChartSkeleton height={300} />
						<TableSkeleton rows={5} />
					</Card>
				}
			>
				{data => (
					<ModelSideModels
						models={data.modelSide.byModel}
						series={data.modelSide.series}
						range={range}
						stale={stats.stale}
					/>
				)}
			</QueryView>

			<QueryView
				query={stats}
				skeleton={
					<Card index={7} title={t("frustration.model-sessions")}>
						<TableSkeleton rows={5} />
					</Card>
				}
			>
				{data => <ModelSideSessions sessions={data.modelSide.bySession} stale={stats.stale} />}
			</QueryView>
		</div>
	);
}

/** `part / whole` as a percentage string; `–` when there is nothing to divide. */
function rate(part: number, whole: number): string {
	return whole > 0 ? formatPercent(part / whole) : "–";
}

function formatElapsed(ms: number): string {
	const totalSeconds = Math.max(0, Math.floor(ms / 1000));
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, "0")}s` : `${seconds}s`;
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

function FrustrationSummary({ overall }: { overall: FrustrationCounts }) {
	const regex = overall.messages - overall.judged;
	const unscored =
		overall.unscored > 0 ? t("frustration.coverage-unscored", { count: formatInteger(overall.unscored) }) : "";
	const stability = overall.messages > 0 ? Math.max(0, Math.min(1, 1 - overall.annoyed / overall.messages)) : null;
	const needsRest =
		overall.messages > 0 && (overall.annoyed / overall.messages >= 0.25 || overall.angry / overall.messages >= 0.08);
	return (
		<>
			<StatGrid min={150}>
				<Stat
					label={t("frustration.user-messages")}
					title={t("frustration.user-messages-title")}
					value={formatInteger(overall.messages)}
				/>
				<Stat
					label={t("frustration.text-quality")}
					title={t("frustration.text-quality-title")}
					value={overall.qualityMean === null ? "–" : `${overall.qualityMean.toFixed(2)} / 3`}
					hint={t("frustration.quality-hint", { count: formatInteger(overall.qualityJudged) })}
				/>
				<Stat
					label={t("frustration.stability")}
					title={t("frustration.stability-title")}
					value={stability === null ? "–" : formatPercent(stability)}
					hint={t("frustration.stability-hint")}
				/>
				<Stat
					label={t("frustration.judge-coverage")}
					title={t("frustration.judge-coverage-title")}
					value={rate(overall.judged, overall.messages)}
					hint={`${t("frustration.coverage-hint", { judged: formatInteger(overall.judged), regex: formatInteger(regex) })}${unscored}`}
				/>
				<Stat
					label={t("frustration.annoyed")}
					title={t("frustration.annoyed-title")}
					value={rate(overall.annoyed, overall.messages)}
					hint={t("frustration.messages-n", { count: formatInteger(overall.annoyed) })}
				/>
				<Stat
					label={t("frustration.at-assistant")}
					title={t("frustration.at-assistant-title")}
					value={rate(overall.atAssistant, overall.messages)}
					hint={t("frustration.messages-n", { count: formatInteger(overall.atAssistant) })}
				/>
				<Stat
					label={t("frustration.angry")}
					title={t("frustration.angry-title")}
					value={rate(overall.angry, overall.messages)}
					hint={t("frustration.messages-n", { count: formatInteger(overall.angry) })}
				/>
			</StatGrid>
			<p className="micro frustration-stability-note" data-rest={needsRest}>
				{t("frustration.stability-note")}{" "}
				{needsRest ? t("frustration.stability-rest") : t("frustration.stability-rest-calm")}
			</p>
			{overall.unscored > 0 && (
				<p className="micro dim">{t("frustration.unscored-line", { count: formatInteger(overall.unscored) })}</p>
			)}
		</>
	);
}

// ---------------------------------------------------------------------------
// Prompt quality radar
// ---------------------------------------------------------------------------

const RADAR_AXES = [
	{ key: "qualityGoalMean", labelKey: "frustration.radar-goal" },
	{ key: "qualityContextMean", labelKey: "frustration.radar-context" },
	{ key: "qualityConstraintsMean", labelKey: "frustration.radar-constraints" },
	{ key: "qualityVerifiabilityMean", labelKey: "frustration.radar-verifiability" },
	{ key: "qualityActionMean", labelKey: "frustration.radar-action" },
] as const satisfies readonly { key: keyof FrustrationCounts; labelKey: Parameters<typeof t>[0] }[];

const RADAR_CX = 180;
const RADAR_CY = 132;
const RADAR_R = 82;

function radarPoint(index: number, fraction: number): readonly [number, number] {
	const angle = -Math.PI / 2 + (index * 2 * Math.PI) / RADAR_AXES.length;
	const radius = RADAR_R * fraction;
	return [RADAR_CX + Math.cos(angle) * radius, RADAR_CY + Math.sin(angle) * radius];
}

function radarPolygon(values: readonly number[]): string {
	return values
		.map((value, index) => {
			const [x, y] = radarPoint(index, Math.max(0, Math.min(1, value / 3)));
			return `${x.toFixed(1)},${y.toFixed(1)}`;
		})
		.join(" ");
}

function QualityRadarCard({ overall, stale }: { overall: FrustrationCounts; stale: boolean }) {
	if (overall.qualityJudged === 0) {
		return (
			<Card index={1} title={t("frustration.quality-radar")} stale={stale}>
				<EmptyState title={t("frustration.radar-empty")} hint={t("frustration.radar-empty-hint")} />
			</Card>
		);
	}
	const values = RADAR_AXES.map(axis => overall[axis.key]);
	const rings = [0.25, 0.5, 0.75, 1];
	return (
		<Card
			index={1}
			title={t("frustration.quality-radar")}
			description={t("frustration.quality-radar-description")}
			stale={stale}
		>
			<div className="frustration-eval-grid">
				<svg
					className="frustration-radar"
					viewBox="0 0 360 270"
					role="img"
					aria-label={t("frustration.quality-radar")}
				>
					{rings.map(ring => (
						<polygon
							key={ring}
							className="frustration-radar-grid"
							points={radarPolygon(RADAR_AXES.map(() => ring * 3))}
						/>
					))}
					{RADAR_AXES.map((axis, index) => {
						const [x, y] = radarPoint(index, 1);
						return (
							<line
								key={axis.key}
								className="frustration-radar-axis"
								x1={RADAR_CX}
								y1={RADAR_CY}
								x2={x}
								y2={y}
							/>
						);
					})}
					<polygon className="frustration-radar-shape" points={radarPolygon(values.map(value => value ?? 0))} />
					{RADAR_AXES.map((axis, index) => {
						const [x, y] = radarPoint(index, (values[index] ?? 0) / 3);
						return <circle key={axis.key} className="frustration-radar-dot" cx={x} cy={y} r={2.8} />;
					})}
					{RADAR_AXES.map((axis, index) => {
						const [x, y] = radarPoint(index, 1.28);
						const anchor = x > RADAR_CX + 20 ? "start" : x < RADAR_CX - 20 ? "end" : "middle";
						return (
							<text key={axis.key} className="frustration-radar-label" x={x} y={y} textAnchor={anchor}>
								{t(axis.labelKey)}
							</text>
						);
					})}
				</svg>
				<div className="frustration-radar-legend">
					{RADAR_AXES.map((axis, index) => {
						const value = values[index];
						const pct = value === null ? 0 : Math.max(0, Math.min(100, (value / 3) * 100));
						return (
							<div className="frustration-radar-row" key={axis.key}>
								<span>{t(axis.labelKey)}</span>
								<span className="num">{value === null ? "–" : `${value.toFixed(2)} / 3`}</span>
								<span className="frustration-radar-track">
									<span className="frustration-radar-fill" style={{ width: `${pct}%` }} />
								</span>
							</div>
						);
					})}
				</div>
			</div>
		</Card>
	);
}

// ---------------------------------------------------------------------------
// Judge control
// ---------------------------------------------------------------------------

type EstimateState =
	| { status: "loading" }
	| { status: "error"; message: string }
	| { status: "ready"; estimate: FrustrationEstimate; range: TimeRange };

interface JudgePanelProps {
	active: boolean;
	range: TimeRange;
	judgeAvailable: boolean;
	job: FrustrationJobStatus;
	onRunStarted: () => void;
	onRunChanged: () => void;
}

const UNAVAILABLE_HINT =
	"Judging needs the zeta host process: open the dashboard with zetacode stats and configure a judge model. Until then messages are classified by regex signals.";

function JudgePanel({ active, range, judgeAvailable, job, onRunStarted, onRunChanged }: JudgePanelProps) {
	const [modalOpen, setModalOpen] = useState(false);
	const [estimate, setEstimate] = useState<EstimateState>({ status: "loading" });
	const [starting, setStarting] = useState(false);
	const [startError, setStartError] = useState<string | null>(null);
	const [cancelling, setCancelling] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const estimateAbortRef = useRef<AbortController | null>(null);

	const running = job.state === "running";

	const closeModal = useCallback(() => {
		estimateAbortRef.current?.abort();
		estimateAbortRef.current = null;
		setModalOpen(false);
	}, []);

	// A hidden route must not leave a dialog (portalled to <body>) on screen.
	useEffect(() => {
		if (!active) closeModal();
	}, [active, closeModal]);
	useEffect(() => () => estimateAbortRef.current?.abort(), []);

	const openEstimate = () => {
		estimateAbortRef.current?.abort();
		const controller = new AbortController();
		estimateAbortRef.current = controller;
		const quotedRange = range;
		setEstimate({ status: "loading" });
		setStartError(null);
		setActionError(null);
		setModalOpen(true);
		getFrustrationEstimate(quotedRange, controller.signal).then(
			result => {
				if (!controller.signal.aborted) setEstimate({ status: "ready", estimate: result, range: quotedRange });
			},
			(err: unknown) => {
				if (!controller.signal.aborted) setEstimate({ status: "error", message: errorMessage(err) });
			},
		);
	};

	const proceed = async () => {
		if (estimate.status !== "ready") return;
		setStarting(true);
		setStartError(null);
		try {
			// Judge exactly the range that was quoted, even if the picker moved meanwhile.
			await startFrustrationRun(estimate.range);
			closeModal();
			onRunStarted();
		} catch (err) {
			setStartError(errorMessage(err));
		} finally {
			setStarting(false);
		}
	};

	const cancelRun = async () => {
		setCancelling(true);
		setActionError(null);
		try {
			await cancelFrustrationRun();
			onRunChanged();
		} catch (err) {
			setActionError(errorMessage(err));
		} finally {
			setCancelling(false);
		}
	};

	const quote = estimate.status === "ready" ? estimate.estimate : null;
	const primaryAction =
		estimate.status === "loading"
			? { label: "Proceed", onClick: proceed, disabled: true }
			: quote?.available
				? {
						label: starting ? "Starting…" : "Proceed",
						onClick: proceed,
						disabled: starting || quote.messages === 0,
					}
				: undefined;

	return (
		<Card
			index={1}
			title={
				<>
					{t("frustration.judge-panel")} <JobBadge job={job} judgeAvailable={judgeAvailable} />
				</>
			}
			description={t("frustration.judge-description")}
			actions={
				<button
					type="button"
					className="btn"
					data-variant="accent"
					data-size="sm"
					onClick={openEstimate}
					disabled={!judgeAvailable || running}
					title={
						!judgeAvailable
							? UNAVAILABLE_HINT
							: running
								? t("frustration.judge-running")
								: t("frustration.quote-title")
					}
				>
					<Sparkles size={13} /> {t("frustration.classify")}
				</button>
			}
		>
			<div className="stack frustration-judge">
				{running ? (
					<JudgeProgress job={job} cancelling={cancelling} onCancel={cancelRun} />
				) : (
					<JudgeResultLine job={job} />
				)}
				{!judgeAvailable && <p className="micro dim">{UNAVAILABLE_HINT}</p>}
				{actionError && (
					<p className="micro tone-bad" role="alert">
						{actionError}
					</p>
				)}
			</div>

			<Modal open={modalOpen} title={t("frustration.classify")} onClose={closeModal} primaryAction={primaryAction}>
				<EstimateBody estimate={estimate} />
				{startError && (
					<p className="micro tone-bad" role="alert">
						{startError}
					</p>
				)}
			</Modal>
		</Card>
	);
}

function JobBadge({ job, judgeAvailable }: { job: FrustrationJobStatus; judgeAvailable: boolean }) {
	switch (job.state) {
		case "running":
			return (
				<Badge tone="ok">
					<Dot tone="live" pulse /> {t("frustration.running")}
				</Badge>
			);
		case "done":
			return <Badge tone="ok">{t("frustration.last-run-done")}</Badge>;
		case "cancelled":
			return <Badge tone="warn">{t("frustration.last-run-cancelled")}</Badge>;
		case "failed":
			return <Badge tone="bad">{t("frustration.last-run-failed")}</Badge>;
		case "idle":
			return <Badge>{judgeAvailable ? t("frustration.not-run-yet") : t("frustration.regex-only")}</Badge>;
	}
}

function EstimateBody({ estimate }: { estimate: EstimateState }) {
	if (estimate.status === "loading") return <p className="muted">{t("frustration.estimating")}</p>;
	if (estimate.status === "error") return <p className="tone-bad">{estimate.message}</p>;
	const quote = estimate.estimate;
	if (!quote.available) return <p>{quote.reason}</p>;
	if (quote.messages === 0) {
		return <p>{t("frustration.all-judged")}</p>;
	}
	return (
		<>
			<div className="frustration-quote">
				<span className="dim micro">{t("frustration.estimated-cost")}</span>
				<span className="num frustration-quote-value">≈ {formatCost(quote.cost)}</span>
			</div>
			<KeyValues
				items={[
					{ key: "messages", label: t("frustration.unjudged-messages"), value: formatInteger(quote.messages) },
					{ key: "chars", label: t("frustration.prose-chars"), value: formatInteger(quote.chars) },
					{ key: "tokens", label: t("frustration.input-tokens"), value: formatInteger(quote.inputTokens) },
					{ key: "judge", label: t("frustration.judge-model"), value: quote.judge },
				]}
			/>
			<p className="micro dim">{t("frustration.estimate-note")}</p>
		</>
	);
}

function JudgeProgress({
	job,
	cancelling,
	onCancel,
}: {
	job: FrustrationJobStatus;
	cancelling: boolean;
	onCancel: () => void;
}) {
	const finished = job.done + job.failed;
	const share = job.total > 0 ? Math.min(1, finished / job.total) : 0;
	return (
		<div className="stack frustration-progress">
			<div className="row frustration-progress-head">
				<span className="num">
					{formatInteger(job.done)}/{formatInteger(job.total)} judged
				</span>
				<span className="num dim">{formatPercent(share)}</span>
				<span className="frustration-spacer" />
				<button
					type="button"
					className="btn"
					data-variant="danger"
					data-size="sm"
					onClick={onCancel}
					disabled={cancelling}
				>
					{cancelling ? t("frustration.cancelling") : t("frustration.cancel-run")}
				</button>
			</div>
			<div
				className="meter frustration-progress-track"
				role="progressbar"
				aria-valuemin={0}
				aria-valuemax={job.total}
				aria-valuenow={finished}
			>
				<div className="meter-fill frustration-progress-fill" style={{ width: `${share * 100}%` }} />
			</div>
			<div className="row micro muted frustration-progress-meta">
				<span className={job.failed > 0 ? "tone-bad" : undefined}>
					{t("frustration.failed-n", { count: formatInteger(job.failed) })}
				</span>
				<span>
					{t("frustration.cost-so-far")} <span className="num">{formatCost(job.cost)}</span>
				</span>
				{job.judge && <span className="mono">{job.judge}</span>}
				{job.startedAt !== null && (
					<span>{t("frustration.elapsed", { time: formatElapsed(Date.now() - job.startedAt) })}</span>
				)}
				{job.startedAt !== null && job.done > 0 && (
					<span className="num">{(job.done / Math.max(1, (Date.now() - job.startedAt) / 1000)).toFixed(0)}/s</span>
				)}
				{job.concurrency > 0 && (
					<span className="num">{t("frustration.in-flight", { count: formatInteger(job.concurrency) })}</span>
				)}
			</div>
		</div>
	);
}

function JudgeResultLine({ job }: { job: FrustrationJobStatus }) {
	const progress = t("frustration.messages-progress", {
		done: formatInteger(job.done),
		total: formatInteger(job.total),
	});
	const failed = job.failed > 0 ? t("frustration.failed-suffix", { count: formatInteger(job.failed) }) : "";
	const judge = job.judge ? t("frustration.judge-with", { judge: job.judge }) : "";
	const elapsed =
		job.startedAt !== null && job.finishedAt !== null
			? t("frustration.in-time", { time: formatElapsed(job.finishedAt - job.startedAt) })
			: "";
	switch (job.state) {
		case "idle":
			return <p className="muted">{t("frustration.no-run-yet")}</p>;
		case "running":
			return null;
		case "done":
			return (
				<p className="muted">
					{t("frustration.run-done-line", {
						progress,
						failed,
						judge,
						elapsed,
						cost: formatCost(job.cost),
					})}
				</p>
			);
		case "cancelled":
			return (
				<p className="muted">
					{t("frustration.run-cancelled-line", { progress, failed, cost: formatCost(job.cost) })}
				</p>
			);
		case "failed":
			return (
				<p className="muted">
					{t("frustration.run-failed-line", {
						progress,
						failed,
						error: job.error ?? t("frustration.unknown-error"),
						cost: formatCost(job.cost),
					})}
				</p>
			);
	}
}

// ---------------------------------------------------------------------------
// Per-model chart + table
// ---------------------------------------------------------------------------

/** Chart/filter identity of a model family: `class/family`. */
function familyKey(row: { modelClass: string; family: string | null }): string {
	return `${row.modelClass}/${row.family ?? "unclassified"}`;
}

function isMostlyRegex(row: FrustrationModelStats): boolean {
	return row.messages > 0 && row.judged / row.messages < MIN_JUDGED_SHARE;
}

/** FNV-1a: a stable preferred palette slot per family, independent of range. */
function hashString(value: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < value.length; i++) {
		hash ^= value.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

/**
 * Deterministic family → palette color. Each family starts at its hashed slot
 * and probes forward past taken slots, so families present together stay
 * distinct (until the palette runs out) and keep their hue across ranges.
 */
function assignFamilyColors(models: readonly { modelClass: string; family: string | null }[]): Map<string, string> {
	const keys = [...new Set(models.map(familyKey))].sort();
	const taken = new Set<number>();
	const colors = new Map<string, string>();
	for (const key of keys) {
		let slot = hashString(key) % SERIES_COLORS.length;
		for (let probe = 0; probe < SERIES_COLORS.length && taken.has(slot); probe++) {
			slot = (slot + 1) % SERIES_COLORS.length;
		}
		taken.add(slot);
		colors.set(key, SERIES_COLORS[slot]);
	}
	return colors;
}

/**
 * Shades of one family hue for the three stacked layers. `color-mix` keeps
 * the faint layer see-through on both themes.
 */
function layerColor(hue: string, layer: Layer): string {
	if (layer === "angry") return `color-mix(in srgb, ${hue} 55%, black)`;
	if (layer === "other") return `color-mix(in srgb, ${hue} 32%, transparent)`;
	return hue;
}

/**
 * Stack layers, bottom first. `annoyed ⊇ atAssistant ⊇ angry`, so stacking the
 * differences draws each bar to the `annoyed` height with the subsets inside.
 */
const LAYERS = [
	{ key: "angry", label: "Angry at assistant" },
	{ key: "assistant", label: "At assistant, not angry" },
	{ key: "other", label: "Annoyed at other targets" },
] as const;
type Layer = (typeof LAYERS)[number]["key"];

function layerCount(row: FrustrationModelStats, layer: Layer): number {
	if (layer === "angry") return row.angry;
	if (layer === "assistant") return row.atAssistant - row.angry;
	return row.annoyed - row.atAssistant;
}

function percent(part: number, whole: number): number {
	return whole > 0 ? (part / whole) * 100 : 0;
}

interface FamilyOption {
	key: string;
	label: string;
	messages: number;
}

function FrustrationModelsSection({ models, stale }: { models: FrustrationModelStats[]; stale: boolean }) {
	const [selectedClass, setSelectedClass] = useState<string | null>(null);
	const [hiddenFamilies, toggleFamily] = useHiddenSeries();
	const [showSmall, setShowSmall] = useState(false);
	const [hideRegex, setHideRegex] = useState(false);

	const familyColors = useMemo(() => assignFamilyColors(models), [models]);

	const classes = useMemo(() => {
		const totals = new Map<string, number>();
		for (const row of models) totals.set(row.modelClass, (totals.get(row.modelClass) ?? 0) + row.messages);
		return totals;
	}, [models]);

	const defaultClass = useMemo(() => {
		let best: string | null = null;
		let bestMessages = -1;
		for (const [modelClass, messages] of classes) {
			if (messages > bestMessages) {
				best = modelClass;
				bestMessages = messages;
			}
		}
		return best ?? ALL_CLASSES;
	}, [classes]);

	const activeClass =
		selectedClass !== null && (selectedClass === ALL_CLASSES || classes.has(selectedClass))
			? selectedClass
			: defaultClass;

	const classOptions = useMemo(
		() => [
			{ value: ALL_CLASSES, label: "All", title: "Every model class" },
			...[...classes].map(([modelClass, messages]) => ({
				value: modelClass,
				label: modelClass,
				title: `${formatInteger(messages)} messages`,
			})),
		],
		[classes],
	);

	const inClass = useMemo(
		() => (activeClass === ALL_CLASSES ? models : models.filter(row => row.modelClass === activeClass)),
		[models, activeClass],
	);

	const families = useMemo(() => {
		const byKey = new Map<string, FamilyOption>();
		for (const row of inClass) {
			const key = familyKey(row);
			const existing = byKey.get(key);
			if (existing) {
				existing.messages += row.messages;
				continue;
			}
			const family = row.family ?? "unclassified";
			byKey.set(key, {
				key,
				label: activeClass === ALL_CLASSES ? `${row.modelClass} · ${family}` : family,
				messages: row.messages,
			});
		}
		return [...byKey.values()];
	}, [inClass, activeClass]);

	const visibleFamilies = useMemo(
		() => inClass.filter(row => !hiddenFamilies.has(familyKey(row))),
		[inClass, hiddenFamilies],
	);
	const smallCount = visibleFamilies.filter(row => row.messages < MIN_MESSAGES).length;
	const regexCount = visibleFamilies.filter(isMostlyRegex).length;
	const rows = useMemo(
		() =>
			visibleFamilies.filter(
				row => (showSmall || row.messages >= MIN_MESSAGES) && !(hideRegex && isMostlyRegex(row)),
			),
		[visibleFamilies, showSmall, hideRegex],
	);

	if (models.length === 0) {
		return (
			<Card index={2} title={t("frustration.by-model")} stale={stale}>
				<EmptyState title={t("frustration.no-messages")} hint={t("frustration.try-longer-range")} />
			</Card>
		);
	}

	const hasRegexRows = rows.some(isMostlyRegex);

	return (
		<>
			<Card
				index={2}
				title={t("frustration.by-model")}
				description={t("frustration.by-model-description")}
				stale={stale}
			>
				<div className="stack frustration-chart-body">
					<div className="frustration-classes">
						<Segmented
							size="sm"
							aria-label={t("frustration.model-class")}
							options={classOptions}
							value={activeClass}
							onChange={setSelectedClass}
						/>
					</div>
					<div className="row frustration-filters">
						<Legend
							items={families.map(family => ({
								key: family.key,
								label: family.label,
								color: familyColors.get(family.key) ?? SERIES_COLORS[0],
								value: formatInteger(family.messages),
							}))}
							hidden={hiddenFamilies}
							onToggle={toggleFamily}
						/>
						<span className="frustration-spacer" />
						<label className="check" title={t("frustration.small-models-title", { count: MIN_MESSAGES })}>
							<input type="checkbox" checked={showSmall} onChange={e => setShowSmall(e.target.checked)} />
							{t("frustration.include-small", { count: MIN_MESSAGES })}
							{smallCount > 0 ? ` (${smallCount})` : ""}
						</label>
						<label className="check" title={t("frustration.hide-regex-title", { share: MIN_JUDGED_SHARE * 100 })}>
							<input type="checkbox" checked={hideRegex} onChange={e => setHideRegex(e.target.checked)} />
							Hide mostly regex{regexCount > 0 ? ` (${regexCount})` : ""}
						</label>
					</div>
					<EncodingKey hasRegexRows={hasRegexRows} />
					<FrustrationChart rows={rows} familyColors={familyColors} />
				</div>
			</Card>
			<FrustrationTable rows={rows} familyColors={familyColors} stale={stale} />
		</>
	);
}

/** What the marks mean: layer shades, hatching and the trend line (hue = family). */
function EncodingKey({ hasRegexRows }: { hasRegexRows: boolean }) {
	return (
		<div className="legend frustration-key">
			<span className="legend-item">
				<span className="swatch frustration-key-swatch" data-variant="angry" />
				Angry at assistant
			</span>
			<span className="legend-item">
				<span className="swatch frustration-key-swatch" data-variant="assistant" />
				At assistant
			</span>
			<span className="legend-item">
				<span className="swatch frustration-key-swatch" data-variant="other" />
				Annoyed at other targets
			</span>
			<span className="legend-item">
				<span className="frustration-key-line" />
				{t("frustration.legend-trend")}
			</span>
			<span
				className="legend-item frustration-key-wide"
				title={t("frustration.hatch-title", { share: MIN_JUDGED_SHARE * 100 })}
			>
				<span className="swatch frustration-key-swatch" data-variant="hatch" />
				{hasRegexRows ? t("frustration.legend-hatched-run") : t("frustration.legend-hatched")}
			</span>
			<span className="legend-item dim">{t("frustration.legend-hue")}</span>
		</div>
	);
}

function FrustrationChart({
	rows,
	familyColors,
}: {
	rows: FrustrationModelStats[];
	familyColors: Map<string, string>;
}) {
	const series = useMemo((): ChartSeries[] => {
		// Bars take their family's hue, so every (layer, family, judged|regex)
		// combination is its own series with values only in that family's slots.
		const groups = new Map<string, { family: string; regex: boolean; slots: number[] }>();
		rows.forEach((row, i) => {
			const family = familyKey(row);
			const regex = isMostlyRegex(row);
			const id = `${family}|${regex ? "regex" : "judged"}`;
			const group = groups.get(id);
			if (group) group.slots.push(i);
			else groups.set(id, { family, regex, slots: [i] });
		});
		const out: ChartSeries[] = [];
		for (const layer of LAYERS) {
			for (const [id, group] of groups) {
				const values: (number | null)[] = rows.map(() => null);
				for (const i of group.slots) values[i] = percent(layerCount(rows[i], layer.key), rows[i].messages);
				out.push({
					key: `${layer.key}|${id}`,
					label: layer.label,
					color: layerColor(familyColors.get(group.family) ?? SERIES_COLORS[0], layer.key),
					values,
					pattern: group.regex ? "hatch" : undefined,
				});
			}
		}
		out.push({
			key: "trend",
			label: "At assistant (total)",
			color: "var(--ink-1)",
			values: rows.map(row => percent(row.atAssistant, row.messages)),
			kind: "line",
			// Repeats the two at-assistant bar layers; the tooltip already lists them.
			tooltip: false,
		});
		return out;
	}, [rows, familyColors]);

	if (rows.length === 0) {
		return (
			<div className="frustration-chart-empty">
				<EmptyState title={t("frustration.no-model-match")} />
			</div>
		);
	}

	return (
		<Chart
			slots={rows.length}
			tickLabel={i => rows[i].label}
			series={series}
			height={340}
			format={v => `${v}%`}
			formatTooltip={v => `${v.toFixed(1)}%`}
			showTotal={false}
			emptyLabel="No frustrated messages for these models"
			tooltipExtra={i => {
				const row = rows[i];
				return (
					<div className="frustration-tooltip-extra">
						<div className="chart-tooltip-row chart-tooltip-total">
							<span className="chart-tooltip-label">{t("frustration.legend-annoyed-any")}</span>
							<span className="chart-tooltip-value">{rate(row.annoyed, row.messages)}</span>
						</div>
						<div className="micro dim">
							{formatInteger(row.messages)} messages · judged {formatInteger(row.judged)} (
							{rate(row.judged, row.messages)}){isMostlyRegex(row) ? t("frustration.row-mostly-regex") : ""}
						</div>
					</div>
				);
			}}
		/>
	);
}

function FrustrationTable({
	rows,
	familyColors,
	stale,
}: {
	rows: FrustrationModelStats[];
	familyColors: Map<string, string>;
	stale: boolean;
}) {
	const columns = useMemo(
		(): Column<FrustrationModelStats>[] => [
			{
				key: "model",
				header: t("common.model"),
				sort: row => row.label,
				render: row => (
					<span className="row" title={row.key}>
						<span
							className="swatch"
							style={{ background: familyColors.get(familyKey(row)) ?? SERIES_COLORS[0] }}
						/>
						<span className="cell-primary">{row.label}</span>
					</span>
				),
			},
			{
				key: "ids",
				header: t("frustration.column-model-ids"),
				wrap: true,
				render: row => <span className="mono micro dim">{row.models.join(", ")}</span>,
			},
			{
				key: "messages",
				header: t("frustration.column-messages"),
				align: "right",
				sort: row => row.messages,
				render: row => <span className="num">{formatInteger(row.messages)}</span>,
			},
			{
				key: "judged",
				header: t("frustration.column-judged"),
				align: "right",
				sort: row => (row.messages > 0 ? row.judged / row.messages : 0),
				render: row =>
					isMostlyRegex(row) ? (
						<span className="row frustration-judged" title={t("frustration.mostly-regex")}>
							<Badge tone="warn">{t("frustration.regex-badge")}</Badge>
							<span className="num dim">{rate(row.judged, row.messages)}</span>
						</span>
					) : (
						<span className="num">{rate(row.judged, row.messages)}</span>
					),
			},
			{
				key: "quality",
				header: t("frustration.column-quality"),
				align: "right",
				sort: row => row.qualityMean ?? -1,
				render: row => (
					<span className="num" title={t("frustration.quality-hint", { count: formatInteger(row.qualityJudged) })}>
						{row.qualityMean === null ? "–" : row.qualityMean.toFixed(2)}
					</span>
				),
			},
			{
				key: "annoyed",
				header: t("frustration.annoyed"),
				align: "right",
				sort: row => percent(row.annoyed, row.messages),
				render: row => (
					<span className="num" title={t("frustration.messages-n", { count: formatInteger(row.annoyed) })}>
						{rate(row.annoyed, row.messages)}
					</span>
				),
			},
			{
				key: "atAssistant",
				header: t("frustration.at-assistant"),
				align: "right",
				sort: row => percent(row.atAssistant, row.messages),
				render: row => (
					<span className="num" title={t("frustration.messages-n", { count: formatInteger(row.atAssistant) })}>
						{rate(row.atAssistant, row.messages)}
					</span>
				),
			},
			{
				key: "angry",
				header: t("frustration.angry"),
				align: "right",
				sort: row => percent(row.angry, row.messages),
				render: row => (
					<span
						className={row.angry > 0 ? "num tone-bad" : "num"}
						title={t("frustration.messages-n", { count: formatInteger(row.angry) })}
					>
						{rate(row.angry, row.messages)}
					</span>
				),
			},
		],
		[familyColors],
	);

	return (
		<Card
			index={3}
			title={t("frustration.model-versions")}
			description={t("frustration.table-description")}
			flush
			stale={stale}
		>
			<Table
				rows={rows}
				rowKey={row => row.key}
				columns={columns}
				dense
				empty={<EmptyState title={t("frustration.no-model-match")} />}
			/>
		</Card>
	);
}

// ---------------------------------------------------------------------------
// Model side (AI breakdown)
// ---------------------------------------------------------------------------

function ModelSideSummary({ overall, window }: { overall: ModelSideCounts; window: string }) {
	const mean = overall.messages > 0 ? (overall.collapse / overall.messages).toFixed(2) : "–";
	return (
		<>
			<div className="card-titles">
				<h2 className="page-title">{t("frustration.model-side-title")}</h2>
				<p className="page-description">{t("frustration.model-side-description", { window })}</p>
			</div>
			<div className="frustration-model-notes">
				<StatGrid min={170}>
					<Stat
						label={t("frustration.model-turns")}
						title={t("frustration.model-turns-title")}
						value={formatInteger(overall.messages)}
					/>
					<Stat
						label={t("frustration.model-breakdown")}
						title={t("frustration.model-breakdown-title")}
						value={rate(overall.breakdown, overall.messages)}
						hint={t("frustration.turns-n", { count: formatInteger(overall.breakdown) })}
					/>
					<Stat
						label={t("frustration.model-mean")}
						title={t("frustration.model-mean-title")}
						value={mean}
						hint={t("frustration.model-hint-mean", { value: mean })}
					/>
					<Stat
						label={t("frustration.model-self-blame")}
						title={t("frustration.model-self-blame-title")}
						value={rate(overall.blamed, overall.messages)}
					/>
					<Stat
						label={t("frustration.model-hedge")}
						title={t("frustration.model-hedge-title")}
						value={rate(overall.hedged, overall.messages)}
					/>
					<Stat
						label={t("frustration.model-spiral")}
						title={t("frustration.model-spiral-title")}
						value={rate(overall.spiraled, overall.messages)}
					/>
				</StatGrid>
				{overall.unscored > 0 && (
					<p className="micro dim">
						{t("frustration.model-unscored-line", { count: formatInteger(overall.unscored) })}
					</p>
				)}
			</div>
		</>
	);
}

/** Share of turns carrying a signal, as the 0..100 value a chart axis wants. */
function signalShare(part: number, whole: number): number {
	return whole > 0 ? (part / whole) * 100 : 0;
}

function ModelSideModels({
	models,
	series,
	range,
	stale,
}: {
	models: ModelSideModelStats[];
	series: ModelSideTimeSeriesPoint[];
	range: TimeRange;
	stale: boolean;
}) {
	const meta = rangeMeta(range);
	const familyColors = useMemo(() => assignFamilyColors(models), [models]);
	const buckets = useMemo(
		() =>
			bucketAxis(
				range,
				series.map(point => point.timestamp),
				meta.bucketMs,
			),
		[series, range, meta.bucketMs],
	);
	const byBucket = useMemo(() => new Map(series.map(point => [point.timestamp, point])), [series]);
	const chartSeries = useMemo(
		(): ChartSeries[] => [
			{
				key: "breakdown",
				label: t("frustration.model-legend-breakdown"),
				color: "var(--chart-primary)",
				values: buckets.map(bucket => {
					const point = byBucket.get(bucket);
					// A bucket without turns is a gap, not a calm 0%.
					return point && point.messages > 0 ? signalShare(point.breakdown, point.messages) : null;
				}),
			},
		],
		[buckets, byBucket],
	);
	const ranked = useMemo(
		() =>
			[...models]
				.sort(
					(a, b) =>
						signalShare(b.breakdown, b.messages) - signalShare(a.breakdown, a.messages) ||
						b.messages - a.messages,
				)
				.slice(0, 12),
		[models],
	);

	if (models.length === 0) {
		return (
			<Card index={4} title={t("frustration.model-by-model")} stale={stale}>
				<EmptyState title={t("frustration.model-no-turns")} hint={t("frustration.model-try-longer-range")} />
			</Card>
		);
	}

	return (
		<>
			<Card
				index={4}
				title={t("frustration.model-by-model")}
				description={t("frustration.model-by-model-description")}
				stale={stale}
			>
				<BarList
					max={100}
					items={ranked.map(row => ({
						key: row.key,
						label: row.label,
						value: signalShare(row.breakdown, row.messages),
						display: rate(row.breakdown, row.messages),
						color: familyColors.get(familyKey(row)) ?? SERIES_COLORS[0],
					}))}
				/>
			</Card>

			<Card
				index={5}
				title={t("frustration.model-over-time")}
				description={t("frustration.model-over-time-description")}
				actions={
					<Legend
						items={chartSeries.map(entry => ({
							key: entry.key,
							label: entry.label,
							color: entry.color,
						}))}
					/>
				}
				stale={stale}
			>
				<TimeChart
					buckets={buckets}
					bucketMs={meta.bucketMs}
					series={chartSeries}
					height={260}
					yMax={100}
					format={value => `${value}%`}
					formatTooltip={value => `${value.toFixed(1)}%`}
					emptyLabel={t("frustration.model-no-turns")}
				/>
			</Card>

			<ModelSideTable rows={models} familyColors={familyColors} stale={stale} />
		</>
	);
}

function ModelSideTable({
	rows,
	familyColors,
	stale,
}: {
	rows: ModelSideModelStats[];
	familyColors: Map<string, string>;
	stale: boolean;
}) {
	const columns = useMemo(
		(): Column<ModelSideModelStats>[] => [
			{
				key: "model",
				header: t("common.model"),
				sort: row => row.label,
				render: row => (
					<span className="row" title={row.key}>
						<span
							className="swatch"
							style={{ background: familyColors.get(familyKey(row)) ?? SERIES_COLORS[0] }}
						/>
						<span className="cell-primary">{row.label}</span>
					</span>
				),
			},
			{
				key: "ids",
				header: t("frustration.column-model-ids"),
				wrap: true,
				render: row => <span className="mono micro dim">{row.models.join(", ")}</span>,
			},
			{
				key: "turns",
				header: t("frustration.column-turns"),
				align: "right",
				sort: row => row.messages,
				render: row => <span className="num">{formatInteger(row.messages)}</span>,
			},
			{
				key: "selfBlame",
				header: t("frustration.model-self-blame"),
				align: "right",
				sort: row => signalShare(row.blamed, row.messages),
				render: row => (
					<span className="num" title={t("frustration.turns-n", { count: formatInteger(row.blamed) })}>
						{rate(row.blamed, row.messages)}
					</span>
				),
			},
			{
				key: "restatement",
				header: t("frustration.model-restatement"),
				title: t("frustration.model-restatement-title"),
				align: "right",
				sort: row => signalShare(row.restated, row.messages),
				render: row => (
					<span className="num" title={t("frustration.turns-n", { count: formatInteger(row.restated) })}>
						{rate(row.restated, row.messages)}
					</span>
				),
			},
			{
				key: "hedge",
				header: t("frustration.model-hedge"),
				align: "right",
				sort: row => signalShare(row.hedged, row.messages),
				render: row => (
					<span className="num" title={t("frustration.turns-n", { count: formatInteger(row.hedged) })}>
						{rate(row.hedged, row.messages)}
					</span>
				),
			},
			{
				key: "rambling",
				header: t("frustration.model-rambling"),
				title: t("frustration.model-rambling-title"),
				align: "right",
				sort: row => signalShare(row.verbose, row.messages),
				render: row => (
					<span className="num" title={t("frustration.turns-n", { count: formatInteger(row.verbose) })}>
						{rate(row.verbose, row.messages)}
					</span>
				),
			},
			{
				key: "spiral",
				header: t("frustration.model-spiral"),
				align: "right",
				sort: row => signalShare(row.spiraled, row.messages),
				render: row => (
					<span className="num" title={t("frustration.turns-n", { count: formatInteger(row.spiraled) })}>
						{rate(row.spiraled, row.messages)}
					</span>
				),
			},
			{
				key: "breakdown",
				header: t("frustration.model-breakdown"),
				align: "right",
				sort: row => signalShare(row.breakdown, row.messages),
				render: row => (
					<span className="num" title={t("frustration.turns-n", { count: formatInteger(row.breakdown) })}>
						{rate(row.breakdown, row.messages)}
					</span>
				),
			},
			{
				key: "mean",
				header: t("frustration.column-mean"),
				align: "right",
				sort: row => (row.messages > 0 ? row.collapse / row.messages : 0),
				render: row => (
					<span className="num">{row.messages > 0 ? (row.collapse / row.messages).toFixed(2) : "–"}</span>
				),
			},
		],
		[familyColors],
	);

	return (
		<Card
			index={6}
			title={t("frustration.model-table-title")}
			description={t("frustration.model-table-description")}
			flush
			stale={stale}
		>
			<Table
				rows={rows}
				rowKey={row => row.key}
				columns={columns}
				dense
				empty={<EmptyState title={t("frustration.model-no-turns")} />}
			/>
		</Card>
	);
}

function ModelSideSessions({ sessions, stale }: { sessions: ModelSideSessionStats[]; stale: boolean }) {
	const columns = useMemo(
		(): Column<ModelSideSessionStats>[] => [
			{
				key: "session",
				header: t("frustration.column-session"),
				render: row => (
					<span className="stack" title={row.sessionFile}>
						<span className="cell-primary mono micro">
							{row.sessionFile.split(/[\\/]/).pop() ?? row.sessionFile}
						</span>
						<span className="micro dim truncate">{row.folder}</span>
					</span>
				),
			},
			{
				key: "models",
				header: t("common.model"),
				wrap: true,
				render: row => <span className="mono micro dim">{row.models.join(", ")}</span>,
			},
			{
				key: "turns",
				header: t("frustration.column-turns"),
				align: "right",
				sort: row => row.messages,
				render: row => <span className="num">{formatInteger(row.messages)}</span>,
			},
			{
				key: "breakdown",
				header: t("frustration.model-breakdown"),
				align: "right",
				sort: row => signalShare(row.breakdown, row.messages),
				render: row => (
					<span className="num" title={t("frustration.turns-n", { count: formatInteger(row.breakdown) })}>
						{rate(row.breakdown, row.messages)}
					</span>
				),
			},
			{
				key: "mean",
				header: t("frustration.column-mean"),
				align: "right",
				sort: row => (row.messages > 0 ? row.collapse / row.messages : 0),
				render: row => (
					<span className="num">{row.messages > 0 ? (row.collapse / row.messages).toFixed(2) : "–"}</span>
				),
			},
			{
				key: "toolErrors",
				header: t("frustration.column-tool-errors"),
				align: "right",
				sort: row => row.toolErrors,
				render: row => (
					<span className={row.toolErrors > 0 ? "num tone-bad" : "num"}>{formatInteger(row.toolErrors)}</span>
				),
			},
		],
		[],
	);

	return (
		<Card
			index={7}
			title={t("frustration.model-sessions")}
			description={t("frustration.model-sessions-description")}
			flush
			stale={stale}
		>
			<Table
				rows={sessions}
				rowKey={row => row.sessionFile}
				columns={columns}
				dense
				empty={<EmptyState title={t("frustration.model-no-turns")} />}
			/>
		</Card>
	);
}
