/** @jsxImportSource @linxiraos/pi-tui */
/**
 * A completed turn's intermediate steps folded into one header row: the
 * assistant's tool calls, mid-turn user messages and intermediate replies
 * between the prompt and the turn's final answer. The header stays above the
 * answer; its click folds the steps out of (or back into) the transcript.
 *
 * Rendered as a `tool` node with the `turn` look, so the tool block's fold
 * machinery (header hit, toggle event, hover band) applies unchanged.
 */
import type { JSXNode, Signal } from "@linxiraos/pi-tui";

/** The header's state and what it reports. */
export interface TurnFoldModel {
	/** Whether the steps are folded away. */
	readonly folded: Signal<boolean>;
	/** The header text ("4 steps · 2 tools · 12s"), recomputed as the turn grows. */
	readonly label: Signal<string>;
	/** A click on the header: `folded` is its new state. */
	readonly onToggle: (folded: boolean) => void;
}

/** The transcript block of one folded turn. */
export function TurnFoldBlock(props: { readonly model: TurnFoldModel }): JSXNode {
	const model = props.model;
	return (
		<tool
			name="turn"
			role="zeta.tool.turn"
			title={() => model.label()}
			status="done"
			frame="inline"
			collapsible
			collapsed={() => model.folded()}
			term={() => ({ look: "turn", expanded: !model.folded() })}
			onToggle={collapsed => model.onToggle(collapsed)}
		/>
	);
}
