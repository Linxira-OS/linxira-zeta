/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The Agent Hub's transcript viewer: the agent's meta (status, kind, model)
 * and Close, its transcript, a send failure, the message draft (revive or
 * steer the agent; advisors are read-only), its progress and the key hints.
 *
 * The terminal fills the screen (`styles/panels/agent-transcript-viewer.ts`):
 * rules around the header and the footer, the transcript scrolled between
 * them (j/k, g/G, PgUp/PgDn, the wheel) and following its end.
 */
import { For, type JSXNode, untrack } from "@linxiraos/pi-tui";
import { formatDuration, formatNumber } from "@linxiraos/pi-utils";
import type { TspSpan, TspTone } from "@linxiraos/pi-wire";
import { formatMessage, M } from "../../../i18n";
import { sanitizeErrorLine } from "../../../modes/view-model/chrome/error-block";
import { formatContextUsage } from "../../status/format";
import "../../styles/panels/agent-transcript-viewer";
import { AssistantMessageBlock } from "../../transcript/messages/assistant-message";
import { ParentIrcMessage } from "../../transcript/messages/async-cards";
import { TranscriptBlocks } from "../../transcript/messages/panel";
import { BranchSummaryBlock, CompactionSummaryBlock } from "../../transcript/messages/summaries";
import { SyntheticMessage, UserMessage } from "../../transcript/messages/user-message";
import { ToolBlock } from "../../transcript/tool-block";
import type {
	AgentTranscriptViewerModel,
	ViewerAgentStatus,
	ViewerBlock,
	ViewerDetails,
	ViewerOutcome,
} from "./agent-transcript-viewer-model";
import { localDateTime } from "../pickers/agent-hub-model";
import { OVERLAY_CLOSE_ACTION } from "../../components/actions";
import { applyEdit, EscCloseButton, Hints, type KeyHint } from "./common";
import { actionKbd } from "../../keys/hints";

/** Width native terminals truncate notices at themselves (within the native truncate's range). */
const NATIVE_LINE_WIDTH = 0x7fff_ffff;
const SEP = " · ";

export const STATUS_TONE: Readonly<Record<ViewerAgentStatus, TspTone>> = {
	running: "success",
	idle: "accent",
	parked: "muted",
	aborted: "error",
};

function Block(props: { readonly model: AgentTranscriptViewerModel; readonly block: ViewerBlock }): JSXNode {
	const { model, block } = props;
	// The session's transcript controls: shown (and run) as on the session's own blocks.
	const actions = model.deps.actions;
	switch (block.kind) {
		case "user":
			return block.synthetic ? (
				<SyntheticMessage text={block.text} expanded={model.expanded} />
			) : (
				<UserMessage
					model={{
						text: block.text,
						images: block.images,
						liveSteered: block.liveSteered,
						timestamp: block.timestamp,
						hour12: model.deps.hour12,
						actions: actions !== undefined,
						onAction: act => actions?.prompt(act, block.text, block.timestamp),
					}}
				/>
			);
		case "parentIrc":
			return <ParentIrcMessage parentIrc={block.parentIrc} timestamp={block.timestamp} expanded={model.expanded} />;
		case "assistant":
			return (
				<AssistantMessageBlock
					model={{
						message: block.message,
						finalized: true,
						expandThinking: model.expanded,
						turnUsage: block.usage,
						actions: actions !== undefined,
						onAction: (act, copyText) => actions?.reply(act, block.message, copyText),
					}}
				/>
			);
		case "tool":
			return <ToolBlock call={block.call} />;
		case "compaction":
			return (
				<CompactionSummaryBlock
					message={{ summary: block.summary, tokensBefore: block.tokensBefore }}
					expanded={model.expanded}
				/>
			);
		case "branch":
			return <BranchSummaryBlock summary={block.summary} expanded={model.expanded} />;
	}
}

/** Outcome label shared by the details view. */
function outcomeLabel(outcome: ViewerOutcome): string {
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

/** The stats row: context use as a bar, then tokens, speed, time and cost; click opens details. */
function Stats(props: { readonly model: AgentTranscriptViewerModel }): JSXNode {
	const metrics = props.model.metrics();
	const windowed =
		!!metrics.contextTokens && metrics.contextTokens > 0 && !!metrics.contextWindow && metrics.contextWindow > 0;
	const spans: TspSpan[] = [];
	const push = (span: TspSpan) => {
		if (spans.length > 0) spans.push({ s: "dim", t: SEP });
		spans.push(span);
	};
	if (metrics.tokens > 0) push({ s: "dim", t: formatMessage(M.udSubagentTokensFmt, formatNumber(metrics.tokens)) });
	if (metrics.speed !== undefined)
		push({
			s: "dim",
			t: formatMessage(M.udTokensPerSecFmt, formatNumber(Math.max(1, Math.round(metrics.speed)))),
		});
	if (metrics.durationMs > 0) push({ s: "dim", t: formatDuration(metrics.durationMs) });
	if (metrics.cost > 0) push({ s: "statusLineCost", t: `$${metrics.cost.toFixed(2)}` });
	if (!windowed && spans.length === 0) return null;
	const fraction = windowed ? metrics.contextTokens! / metrics.contextWindow! : 0;
	return (
		<row
			key="stats"
			role="zeta.hub.transcript.stats"
			gap="md"
			align="center"
			actions={{ click: "details" }}
			title={M.transcriptDetailsTitle}
		>
			{windowed && (
				<progress
					value={Math.min(1, fraction)}
					label={formatContextUsage(fraction * 100, metrics.contextWindow!, metrics.contextTokens!)}
					max={{ w: "24ch" }}
				/>
			)}
			{spans.length > 0 && <text spans={spans} truncate="end" />}
		</row>
	);
}

/** The per-subagent details behind a stats click: identity, outcome, usage, times and artifacts. */
function Details(props: { readonly model: AgentTranscriptViewerModel }): JSXNode {
	const details: ViewerDetails = props.model.details();
	const metrics = details.metrics;
	const rows: JSXNode[] = [];
	const add = (id: string, label: string, value: string) => {
		rows.push(
			<text
				key={id}
				role="zeta.hub.transcript.detail"
				spans={[{ s: "muted", t: `${label}: ` }, { t: value }]}
				truncate="end"
			/>,
		);
	};
	add("status", M.transcriptDetailsStatus, details.status);
	add("kind", M.transcriptDetailsKind, details.parent ? `${details.kind} ${SEP} ${details.parent}` : details.kind);
	if (details.role) add("role", M.transcriptDetailsRole, details.role);
	if (details.model) add("model", M.transcriptDetailsModel, details.model);
	add("outcome", M.transcriptDetailsOutcome, outcomeLabel(details.outcome));
	const breakdown =
		metrics.inputTokens + metrics.outputTokens + metrics.cacheRead + metrics.cacheWrite > 0
			? ` (${formatMessage(
					M.transcriptDetailsBreakdownFmt,
					formatNumber(metrics.inputTokens),
					formatNumber(metrics.outputTokens),
					formatNumber(metrics.cacheWrite),
					formatNumber(metrics.cacheRead),
				)})`
			: "";
	add(
		"tokens",
		M.transcriptDetailsTokens,
		`${formatMessage(M.udSubagentTokensFmt, formatNumber(metrics.tokens))}${breakdown}`,
	);
	if (metrics.speed !== undefined)
		add(
			"speed",
			M.transcriptDetailsSpeed,
			formatMessage(M.udTokensPerSecFmt, formatNumber(Math.max(1, Math.round(metrics.speed)))),
		);
	add("requests", M.transcriptDetailsRequests, formatNumber(metrics.requests));
	add("tools", M.transcriptDetailsTools, formatNumber(metrics.tools));
	add("cost", M.transcriptDetailsCost, `$${metrics.cost.toFixed(4)}`);
	if (metrics.durationMs > 0) add("duration", M.transcriptDetailsDuration, formatDuration(metrics.durationMs));
	if (metrics.contextTokens !== undefined && metrics.contextTokens > 0) {
		const context =
			metrics.contextWindow !== undefined && metrics.contextWindow > 0
				? `${formatNumber(metrics.contextTokens)} / ${formatNumber(metrics.contextWindow)} (${((metrics.contextTokens / metrics.contextWindow) * 100).toFixed(1)}%)`
				: formatNumber(metrics.contextTokens);
		add("context", M.transcriptDetailsContext, context);
	}
	if (details.children > 0) add("children", M.transcriptDetailsChildren, String(details.children));
	if (details.createdAt !== undefined)
		add("registered", M.transcriptDetailsRegistered, localDateTime(details.createdAt));
	if (details.acceptedAt !== undefined)
		add("accepted", M.transcriptDetailsAccepted, localDateTime(details.acceptedAt));
	if (details.terminalAt !== undefined)
		add("terminal", M.transcriptDetailsTerminal, localDateTime(details.terminalAt));
	if (details.artifacts.length > 0) add("artifacts", M.transcriptDetailsArtifacts, details.artifacts.join(SEP));
	return (
		<col key="details" role="zeta.hub.transcript.details" gap="xs">
			<text
				key="title"
				role="zeta.hub.transcript.details.title"
				spans={[{ s: "accent", t: `${M.transcriptDetailsTitle}${SEP}${details.name}` }]}
			/>
			{rows}
		</col>
	);
}

export function AgentTranscriptViewer(props: { readonly model: AgentTranscriptViewerModel }): JSXNode {
	const { model } = props;
	const id = model.deps.agentId;
	const transcript = (
		<col key="transcript" grow={1}>
			<TranscriptBlocks>
				<For each={model.blocks}>{block => <Block model={model} block={block} />}</For>
			</TranscriptBlocks>
		</col>
	);
	const editor = (
		<editor
			key="input"
			text={() => (model.rev(), model.draft.text)}
			cursor={() => (model.rev(), model.draft.cursor)}
			maxLines={4}
			sendable={false}
			onEdit={event => {
				const next = applyEdit(model.draft, event);
				if (!next) return;
				model.draft = next;
				model.touch();
			}}
		/>
	);
	const field = <col role="zeta.field">{editor}</col>;
	/** A part of the card rebuilt whenever the model changes. */
	const part = (build: () => JSXNode) => () => {
		model.rev();
		return untrack(build);
	};
	return (
		<card
			role="zeta.hub.transcript"
			head={[
				{ s: "accent", t: "Agent Hub" },
				{ s: "dim", t: ` ${SEP} ` },
				{ s: "accent", t: id },
			]}
			closeAction={OVERLAY_CLOSE_ACTION}
			term={() => ({ model, rev: model.rev() })}
			onKey={key => model.key(key.id, key.text)}
			onAction={act => {
				if (act === "close" || act === OVERLAY_CLOSE_ACTION) model.escape();
				else if (act === "back") model.back();
				else if (act === "expand") model.toggleExpanded();
				else if (act === "send") model.submit();
				else if (act === "details") model.showStats();
				else if (act === "main-usage") model.openMainUsage();
				else if (act === "top") model.scrollToTop();
				else if (act === "bottom") model.scrollToBottom();
			}}
		>
			{part(() => {
				const ref = model.ref();
				return (
					<row key="top" gap="md" align="center">
						{ref ? (
							<row key="meta" gap="sm" align="center" grow={1} min={{ w: 0 }}>
								<text spans={[{ s: "strong", t: id }]} />
								<badge text={ref.status} tone={STATUS_TONE[ref.status]} />
								<text
									spans={[{ s: "dim", t: ref.parentId ? `${ref.kind} ${SEP} of ${ref.parentId}` : ref.kind }]}
									truncate="end"
								/>
								{model.model && <text spans={[{ s: "muted", t: model.model }]} truncate="end" />}
							</row>
						) : (
							<spacer grow={1} />
						)}
						<EscCloseButton act={OVERLAY_CLOSE_ACTION} />
					</row>
				);
			})}
			{part(() => {
				if (model.view() === "stats") return <Details model={model} />;
				return model.blocks().length > 0 ? (
					transcript
				) : (
					<text
						key="placeholder"
						spans={[{ s: "dim", t: sanitizeErrorLine(model.placeholder(), NATIVE_LINE_WIDTH) }]}
						wrap="word"
					/>
				);
			})}
			{part(() => {
				if (model.view() === "stats") return null;
				const notice = model.shownNotice();
				return (
					notice && (
						<text key="notice" text={sanitizeErrorLine(notice, NATIVE_LINE_WIDTH)} tone="error" truncate="end" />
					)
				);
			})}
			{part(() => (model.view() === "stats" || !model.sendable ? null : field))}
			{part(() => (model.view() === "stats" ? null : <Stats model={model} />))}
			{part(() => {
				if (model.view() === "stats") {
					const hints: KeyHint[] = [{ keys: ["esc"], label: M.adBack.toLowerCase(), act: "back" }];
					if (model.deps.onOpenMainUsage)
						hints.push({ keys: ["u"], label: M.transcriptDetailsMainUsage, act: "main-usage" });
					return <Hints hints={hints} />;
				}
				const hints: KeyHint[] = [];
				if (model.sendable)
					hints.push({ keys: actionKbd("tui.input.submit", "enter"), label: M.btwActSend, act: "send" });
				hints.push({ keys: ["esc"], label: M.btwActClose, act: "close" });
				hints.push({
					keys: (model.deps.expandKeys[0] ?? "ctrl+o").split("+"),
					label: model.expanded() ? M.askCollapseWord : M.askExpandWord,
					act: "expand",
				});
				hints.push({ keys: ["j", "k"], label: M.btwActScroll });
				hints.push({ keys: ["g"], label: M.transcriptTopWord, act: "top" });
				hints.push({ keys: ["shift+g"], label: M.transcriptBottomWord, act: "bottom" });
				return <Hints hints={hints} />;
			})}
		</card>
	);
}
