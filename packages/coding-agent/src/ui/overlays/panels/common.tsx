/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Building blocks the overlay panels share: the semantic controls (`button`
 * role `zeta.ui.button`, `zeta.ui.icon`/`.set`, `zeta.ui.close`, `buttons`
 * role `zeta.ui.actions`), key hints (a `kbd` beside a muted label) and the
 * hint strip (`zeta.overlay.hints`). Each control emits its one contract
 * role; its look lives in `ui/styles/components/`, never here.
 */
import {
	type JSXNode,
	type KeyEvent,
	nativeSupports,
	type PasteEvent,
	type Reactive,
	read,
	type Signal,
	signal,
	type TextEdit,
	type UiNode,
} from "@linxiraos/pi-tui";
import { type WidgetContext, widgetFor, widgetState } from "@linxiraos/pi-tui/term/widgets";
import type { TspMark, TspSpan, TspTone } from "@linxiraos/pi-wire";
import { M } from "../../../i18n";

/** What an {@link ActionButton} takes. */
export interface ActionButtonProps {
	/** The action a click sends. */
	readonly id: string;
	readonly label: Reactive<string>;
	/** Native key: defaults to the action id. */
	readonly nodeKey?: string;
	/** Tooltip: defaults to the label. */
	readonly title?: Reactive<string | undefined>;
	readonly tone?: Reactive<TspTone | undefined>;
	/** Shortcut keycap (`kbd`). */
	readonly keys?: readonly string[];
	/** Target of an `open` action (URL or `file://` path). */
	readonly href?: Reactive<string | undefined>;
	/** Icon beside the label. */
	readonly icon?: string;
	/** Why the action cannot run now: the button dims and its title carries the reason. */
	readonly disabled?: string;
	/** The button's work is running: a spinner leads the label. */
	readonly busy?: boolean;
	/** How a dialog's choice marks the button (`pick`, `drop`). */
	readonly mark?: Reactive<TspMark | undefined>;
}

/**
 * A clickable action (role `zeta.ui.button`): a `button` in its variant's
 * color; a disabled button shows the reason as its title and a busy one
 * carries a spinner in the icon slot.
 */
export function ActionButton(props: ActionButtonProps): JSXNode {
	const key = props.nodeKey ?? props.id;
	const title = props.title ?? props.label;
	const disabled = props.disabled;
	const tone = (): TspTone | undefined => (disabled === undefined ? read(props.tone) : "muted");
	const keycap = props.keys && props.keys.length > 0 ? props.keys : undefined;
	return () => (
		<button
			key={key}
			role="zeta.ui.button"
			text={props.label}
			actions={{ click: props.id }}
			title={disabled ?? read(title)}
			keys={keycap}
			icon={props.icon}
			variant={() => (tone() === "accent" ? "primary" : tone() === "error" ? "danger" : undefined)}
			tone={tone}
			disabled={disabled === undefined ? undefined : disabled || true}
			busy={props.busy || undefined}
			href={props.href}
			mark={props.mark}
		/>
	);
}

/**
 * The quiet `×` a page puts in its corner (role `zeta.ui.close`): a click
 * sends `act` (default `close`), and Escape runs the same action through the
 * page's key map. The tooltip names the key.
 */
export function EscCloseButton(props: { readonly act?: string; readonly nodeKey?: string }): JSXNode {
	const key = props.nodeKey ?? "esc-close";
	const actions = { click: props.act ?? "close" };
	const label = M.adCloseItem;
	return () => (
		<button
			key={key}
			role="zeta.ui.close"
			variant="quiet"
			icon="x"
			actions={actions}
			title={`${label}  esc`}
			aria={label}
		/>
	);
}

/**
 * A quiet icon-only button (role `zeta.ui.icon`, `.set` while a toggle is
 * on): always a `button`, so both hosts give it the same hit, hover band and
 * pressed frame; `aria` (default: the title) names it.
 */
export function IconButton(props: {
	readonly name: string;
	readonly act: string;
	readonly title: string;
	/** Accessible name: defaults to the title. */
	readonly aria?: string;
	/** A toggle that is on. */
	readonly on?: boolean;
	readonly nodeKey?: string;
}): JSXNode {
	const role = props.on ? "zeta.ui.icon.set" : "zeta.ui.icon";
	const aria = props.aria ?? props.title;
	const actions = { click: props.act };
	return () => (
		<button
			key={props.nodeKey}
			role={role}
			variant="quiet"
			icon={props.name}
			title={props.title}
			aria={aria}
			actions={actions}
			on={props.on ? true : undefined}
		/>
	);
}

/**
 * A quiet small text button (role `zeta.ui.button`, variant `quiet`) keyed by
 * its action.
 */
export function QuietButton(props: { readonly label: string; readonly act: string; readonly title: string }): JSXNode {
	const actions = { click: props.act };
	return () => (
		<button
			key={props.act}
			role="zeta.ui.button"
			variant="quiet"
			size="sm"
			text={props.label}
			actions={actions}
			title={props.title}
		/>
	);
}

/**
 * A row of actions (role `zeta.ui.actions`, kind `buttons`): the children sit
 * side by side at the variant's gap, each keeping its own hit and states.
 */
export function ActionRow(props: {
	readonly children?: JSXNode;
	readonly variant?: "joined" | "split" | "toolbar";
	/** Accessible name of the group. */
	readonly label?: string;
	readonly nodeKey?: string;
}): JSXNode {
	return () => (
		<buttons key={props.nodeKey ?? "actions"} role="zeta.ui.actions" variant={props.variant} label={props.label}>
			{props.children}
		</buttons>
	);
}

/** The `variant` of a segmented `tabs` control: `segmented` where the terminal draws it, else unset (styled by role). */
export function segmentedVariant(): "segmented" | undefined {
	return nativeSupports("button") ? "segmented" : undefined;
}

/** One key hint: the key(s) and what they do; `act` runs the same action as the key. */
export interface KeyHint {
	readonly keys: readonly string[];
	readonly label: string;
	/** Action id a click dispatches to the overlay; absent for an informational hint. */
	readonly act?: string;
}

/** A key hint: `kbd` beside a muted label; an actionable hint is clickable. */
export function Hint(props: {
	readonly keys: readonly string[];
	readonly label: string;
	readonly act?: string;
	readonly nodeKey?: string;
}) {
	const actions = props.act === undefined ? undefined : { click: props.act };
	return (
		<row key={props.nodeKey} align="center" gap="xs" actions={actions}>
			<kbd keys={props.keys} />
			<text spans={[{ s: "muted", t: props.label }] satisfies TspSpan[]} />
		</row>
	);
}

/** The hint strip under a panel. */
export function Hints(props: { readonly hints: Reactive<readonly KeyHint[]>; readonly nodeKey?: string }): JSXNode {
	const hints = () => (typeof props.hints === "function" ? props.hints() : props.hints);
	return (
		<row key={props.nodeKey ?? "hints"} role="zeta.overlay.hints" gap="md" wrap>
			{() => hints().map(hint => <Hint keys={hint.keys} label={hint.label} act={hint.act} />)}
		</row>
	);
}

/** Muted spans of `text`. */
export function muted(text: string): TspSpan[] {
	return [{ s: "muted", t: text }];
}

/** A line and its caret (UTF-16 offset). */
export interface LineValue {
	readonly text: string;
	readonly cursor: number;
}

/** `edit` applied to `line`; undefined when the edit is stale (it was made against other text). */
export function applyEdit(line: LineValue, edit: TextEdit): LineValue | undefined {
	if (edit.len !== line.text.length) return undefined;
	return { text: `${line.text.slice(0, edit.from)}${edit.text}${line.text.slice(edit.to)}`, cursor: edit.cursor };
}

/**
 * `edit` applied to a secret value shown as one bullet per character: the
 * edit's offsets count bullets, so they index the value's characters.
 */
export function applyMaskedEdit(line: LineValue, edit: TextEdit): LineValue | undefined {
	const chars = Array.from(line.text);
	if (edit.len !== chars.length) return undefined;
	chars.splice(edit.from, edit.to - edit.from, ...Array.from(edit.text));
	return { text: chars.join(""), cursor: edit.cursor };
}

/** A hint drawn as keycaps (one `kbd` per key combination) beside its muted label; no keys: the label alone. */
export interface KeycapHint {
	readonly keys: readonly (readonly string[])[];
	readonly label: string;
	/** Action id a click dispatches to the overlay; absent for an informational hint. */
	readonly act?: string;
}

/** A hint strip (`zeta.overlay.hints`) of {@link KeycapHint}s; actionable hints are clickable. */
export function KeycapHints(props: { readonly nodeKey: string; readonly hints: () => readonly KeycapHint[] }): JSXNode {
	return (
		<row key={props.nodeKey} role="zeta.overlay.hints" gap="md" wrap>
			{() =>
				props.hints().map(hint => (
					<row align="center" gap="xs" actions={hint.act === undefined ? undefined : { click: hint.act }}>
						{hint.keys.map(keys => (
							<kbd keys={keys} />
						))}
						<text spans={muted(hint.label)} />
					</row>
				))
			}
		</row>
	);
}

/**
 * Hand a key or paste a screen did not use to the field behaviour of an
 * `editor`/`input` it draws itself (the field never holds the focus):
 * the field's edits go to `onEdit`.
 */
export function feedField(
	field: UiNode,
	input: { readonly key: KeyEvent } | { readonly paste: PasteEvent },
	onEdit: (edit: TextEdit) => void,
): void {
	const cx: WidgetContext = {
		emit: event => {
			if (event.type === "edit") onEdit(event);
		},
		state: <T,>(name: string, init: () => T): Signal<T> => {
			const map = widgetState(field);
			let value = map.get(name) as Signal<T> | undefined;
			if (!value) {
				value = signal(init());
				map.set(name, value as Signal<unknown>);
			}
			return value;
		},
		keypath: "",
		focus: () => {},
		pageRows: 10,
	};
	const widget = widgetFor(field);
	if ("key" in input) widget?.key?.(field, input.key, cx);
	else widget?.paste?.(field, input.paste, cx);
}
