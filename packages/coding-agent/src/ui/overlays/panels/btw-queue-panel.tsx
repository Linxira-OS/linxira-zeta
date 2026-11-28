/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The side-question drawer: unread and recent questions (newest first), each
 * with its time, status and a one-line answer preview. Enter opens the
 * selected question's BTW answer, `i` puts a bounded context pack in the
 * composer, `x` dismisses it from the drawer, Escape closes. Nothing is
 * inserted into the main transcript.
 *
 * Tern draws it inside a medium sheet; terminal rows get the same tree and
 * the painter in `styles/panels/btw-queue-panel.ts` draws the box.
 */
import { type JSXNode, untrack } from "@linxiraos/pi-tui";
import type { TspSpan } from "@linxiraos/pi-wire";
import type { BtwQueueItem } from "../../../session/btw-queue";
import { M } from "../../../i18n";
import { keyTitle } from "../../styles/panels/common";
import "../../styles/panels/btw-queue-panel";
import { actionKeyId, kbdOf } from "../../keys/hints";
import { rowsRole, type SheetAttributes } from "../sheet";
import { ActionButton } from "./common";
import { answerPreview, type BtwQueueModel, queueItemLabel } from "./btw-queue-panel-model";
import { BTW_STATUS } from "./btw-history-panel-model";

/** Tern's sheet: a medium centered drawer; the transcript stays visible behind it. */
export const BTW_QUEUE_SHEET: SheetAttributes = {
	role: "zeta.overlay.btwQueue",
	anchor: "center",
	size: "md",
	head: M.btwQueueTitle,
	modal: true,
};

function Button(props: {
	readonly label: string;
	readonly act: string;
	readonly shortcut?: string;
	readonly accent?: boolean;
}): JSXNode {
	const keys = props.shortcut === undefined ? undefined : kbdOf(props.shortcut);
	return (
		<ActionButton
			id={props.act}
			label={props.label}
			title={props.shortcut ? `${props.label}  ${keyTitle(props.shortcut)}` : props.label}
			keys={keys}
			tone={props.accent ? "accent" : undefined}
		/>
	);
}

function statusSpans(item: BtwQueueItem): TspSpan[] {
	const status = BTW_STATUS[item.status];
	return [{ s: status.color, t: status.label }];
}

function QueueList(props: { readonly model: BtwQueueModel }): JSXNode {
	const { model } = props;
	return (
		<list
			key="items"
			role="zeta.btwQueue.list"
			selected={model.selectedId ?? null}
			onSelect={item => model.pick(item, false)}
			onActivate={item => model.pick(item, true)}
		>
			{model.items.map(item => {
				const label: TspSpan[] = [];
				if (item.unread) label.push({ s: "accent", t: "● " });
				label.push({ t: queueItemLabel(item) });
				const detail: TspSpan[] = [
					{ s: "mono", t: model.stamp(item) },
					{ t: " · " },
					{ s: "dim", t: answerPreview(item) },
				];
				return <item key={item.id} label={label} detail={detail} value={statusSpans(item)} />;
			})}
		</list>
	);
}

export function BtwQueuePanel(props: { readonly model: BtwQueueModel }): JSXNode {
	const { model } = props;
	return () => {
		model.rev();
		return untrack(() => {
			const unread = model.unread();
			return (
				<col
					key="queue"
					gap="sm"
					role={rowsRole("zeta.btwQueue.sheet")}
					term={() => ({ model, rev: untrack(model.rev) })}
					onKey={key => model.key(key)}
					onAction={act => model.action(act)}
				>
					<text
						key="summary"
						role="zeta.btwQueue.summary"
						spans={[
							{ s: "strong", t: unread > 0 ? M.btwQueueUnreadFmt(unread) : M.btwQueueNoUnread },
							{ s: "dim", t: ` · ${model.items.length} recent` },
						]}
					/>
					{model.items.length === 0 ? (
						<md
							key="empty"
							role="zeta.btwQueue.empty"
							text={
								"No side questions yet.\n\nAsk one with `/btw <question>`; the answer stays out of the main conversation."
							}
						/>
					) : (
						<QueueList model={model} />
					)}
					<text
						key="hint"
						role="zeta.btwQueue.hint"
						spans={[{ s: "dim", t: "Enter open · i add context to the draft · x dismiss · Esc close" }]}
					/>
					<row key="actions" role="zeta.actions" align="center" gap="sm">
						<spacer grow={1} />
						<Button label={M.btwQueueClose} act="close" shortcut={actionKeyId("tui.select.cancel", "escape")} />
						<Button label={M.btwQueueDismiss} act="dismiss" shortcut="x" />
						<Button label={M.btwQueueInject} act="inject" shortcut="i" />
						<Button
							label={M.btwQueueOpen}
							act="open"
							shortcut={actionKeyId("tui.select.confirm", "enter")}
							accent
						/>
					</row>
				</col>
			);
		});
	};
}
