/** @jsxImportSource @linxiraos/pi-tui */
/**
 * History-collapse points: compaction, handoff and branch summaries. Each is
 * a collapsible `section` headed by its label with the summary under it; a
 * text terminal draws a slim labeled rule with the expansion hint and,
 * expanded, the summary in a filled box below it.
 *
 * Terminal look: `zeta.compaction` / `zeta.handoff` / `zeta.branch`
 * (`src/ui/styles/messages/summary.ts`).
 */
import { type JSXNode, type Reactive, read } from "@linxiraos/pi-tui";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { formatNumber } from "@linxiraos/pi-utils";
import type { TspSpan } from "@linxiraos/pi-wire";
import { formatMessage, M } from "../../../i18n";
import { cardExpansion } from "../expansion";
import { Notice } from "./notices";

/** What a summary divider shows in a text terminal. */
export interface SummaryTerm {
	/** Symbol key of the label's glyph. */
	readonly glyph: string;
	readonly label: string;
	/** A warning glyph ends the label. */
	readonly warning?: boolean;
	/** The expanded detail, as Markdown. */
	readonly detail: string;
}

/** A collapsible history-collapse summary. */
export function SummaryDivider(props: {
	role: string;
	head: readonly TspSpan[];
	expanded: Reactive<boolean>;
	term: Reactive<SummaryTerm>;
	onToggle?: (expanded: boolean) => void;
	children: JSXNode;
}): JSXNode {
	const { expanded, toggle } = cardExpansion(props.expanded, props.onToggle);
	return (
		<section
			role={props.role}
			head={props.head}
			collapsible
			collapsed={() => !expanded()}
			term={() => ({ ...read(props.term) })}
			onToggle={toggle}
		>
			{props.children}
		</section>
	);
}

/** A compaction entry. */
export interface CompactionSummary {
	readonly summary: string;
	readonly tokensBefore: number;
	readonly tokensAfter?: number;
	readonly method?: string;
	readonly warning?: string;
	readonly images?: readonly unknown[];
}

/** Divider label for a compaction method; unknown or legacy methods read "compacted". */
function methodLabel(method: string | undefined): string {
	switch (method) {
		case "remote":
			return M.csLabelRemoteCompacted;
		case "soft":
			return M.csLabelSoftCompacted;
		case "handoff":
			return M.csLabelHandoff;
		case "snapcompact":
			return M.csLabelSnapCompacted;
		case "shake":
			return M.csLabelShaken;
		default:
			return M.csLabelCompacted;
	}
}

function compactionDetail(message: CompactionSummary): string {
	const before = message.tokensBefore.toLocaleString();
	const after = message.tokensAfter?.toLocaleString();
	const tokenLine =
		message.tokensBefore > 0
			? after !== undefined
				? formatMessage(M.compactionFromToTokensFmt, before, after)
				: formatMessage(M.compactionFromTokensFmt, before)
			: after !== undefined
				? formatMessage(M.compactionToTokensFmt, after)
				: M.compactionContextLabel;
	const frames = message.images?.length ?? 0;
	const frameNote = frames > 0 ? `\n\n${formatMessage(M.csFramesAttachedFmt, frames, frames === 1 ? "" : "s")}` : "";
	const warning = message.warning
		? `\n\n${currentTheme().symbols.icon("status.warning")} ${formatMessage(M.csWarningFmt, message.warning)}`
		: "";
	return `**${tokenLine}**${warning}\n\n${message.summary}${frameNote}`;
}

/** A compaction point: the method that fired and the before → after amounts. */
export function CompactionSummaryBlock(props: {
	message: CompactionSummary;
	expanded: Reactive<boolean>;
	onToggle?: (expanded: boolean) => void;
}): JSXNode {
	const message = props.message;
	const name = methodLabel(message.method);
	const amounts = message.tokensAfter !== undefined && message.tokensBefore > 0;
	const head: TspSpan[] = [{ t: `${name[0]!.toUpperCase()}${name.slice(1)}`, s: "muted" }];
	if (amounts) {
		head.push(
			{ t: ` · ${formatNumber(message.tokensBefore)}`, s: "muted mono" },
			{ t: " → ", s: "dim" },
			{ t: `${formatNumber(message.tokensAfter!)} tokens`, s: "muted mono" },
		);
	}
	if (message.warning)
		head.push({
			t: ` ${currentTheme().symbols.icon("status.warning")}`,
			s: "warning",
		});
	const frames = message.images?.length ?? 0;
	const caption =
		frames > 0 ? formatMessage(M.csSummaryFramesFmt, frames, frames === 1 ? "" : "s") : M.csSummaryDefault;
	const label = amounts
		? `${name} · ${formatNumber(message.tokensBefore)}→${formatNumber(message.tokensAfter!)}`
		: name;
	return (
		<SummaryDivider
			role="zeta.compaction"
			head={head}
			expanded={props.expanded}
			onToggle={props.onToggle}
			term={() => ({
				glyph: "icon.camera",
				label,
				warning: !!message.warning,
				detail: compactionDetail(message),
			})}
		>
			<text propKey="caption" role="zeta.compaction.caption" spans={[{ t: caption, s: "dim" }]} />
			{message.warning && <Notice tone="warning" nodeKey="warning" message={message.warning} />}
			<md propKey="summary" text={message.summary} />
		</SummaryDivider>
	);
}

/** The text of a custom message's content (text parts joined by newlines). */
function contentText(content: string | readonly { readonly type: string; readonly text?: string }[]): string {
	if (typeof content === "string") return content;
	return content.flatMap(part => (part.type === "text" && part.text !== undefined ? [part.text] : [])).join("\n");
}

/** The document between `<handoff-context>` tags (the whole text when untagged). */
function handoffDocument(text: string): string {
	const open = "<handoff-context>";
	const at = text.indexOf(open);
	if (at === -1) return text.trim();
	const start = at + open.length;
	const end = text.indexOf("</handoff-context>", start);
	return (end === -1 ? text.slice(start) : text.slice(start, end)).trim();
}

/** A handoff (a compaction persisted as a custom message for the model's context). */
export function HandoffSummaryBlock(props: {
	content: string | readonly { readonly type: string; readonly text?: string }[];
	expanded: Reactive<boolean>;
	onToggle?: (expanded: boolean) => void;
}): JSXNode {
	const detail = `${M.csHandoffContext}\n\n${handoffDocument(contentText(props.content)) || M.csNoHandoffContent}`;
	return (
		<SummaryDivider
			role="zeta.handoff"
			head={[{ t: M.csHeadHandoff, s: "muted" }]}
			expanded={props.expanded}
			onToggle={props.onToggle}
			term={{ glyph: "icon.context", label: M.csLabelHandoff, detail }}
		>
			<md text={detail} />
		</SummaryDivider>
	);
}

/** A side branch collapsed back into the main line. */
export function BranchSummaryBlock(props: {
	summary: string;
	expanded: Reactive<boolean>;
	onToggle?: (expanded: boolean) => void;
}): JSXNode {
	const detail = `${M.csBranchSummary}\n\n${props.summary}`;
	return (
		<SummaryDivider
			role="zeta.branch"
			head={[{ t: M.csHeadBranch, s: "muted" }]}
			expanded={props.expanded}
			onToggle={props.onToggle}
			term={{ glyph: "icon.branch", label: M.csLabelBranch, detail }}
		>
			<md text={detail} />
		</SummaryDivider>
	);
}
