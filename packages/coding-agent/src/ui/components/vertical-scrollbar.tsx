/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Reusable internal vertical scrollbar for TUI panels. It renders its own
 * glyph column (never the terminal's native scrollback), tracks a viewport
 * over `total` rows, supports wheel scrolling and click-to-jump, and can be
 * placed beside any overflowing message history or list.
 */
import type { JSXNode } from "@linxiraos/pi-tui";
import type { MouseEvent } from "@linxiraos/pi-tui/driver/contract";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";

export interface VerticalScrollbarProps {
	readonly total: number;
	readonly visible: number;
	/** First visible row from the top of the content. */
	readonly offset: number;
	/** Scrollbar height in rows; defaults to the viewport height. */
	readonly height?: number;
	readonly role?: string;
	/** Mouse-wheel delta in rows: negative toward the top, positive toward the bottom. */
	readonly onScroll?: (delta: number) => void;
	/** Click-to-jump target offset from the top. */
	readonly onJump?: (offset: number) => void;
	readonly term?: Readonly<Record<string, unknown>>;
}

/** Scrollbar cells for a `height`-row viewport over `total` rows at `offset`. */
export function verticalScrollbarRows(
	theme: Theme,
	total: number,
	visible: number,
	offset: number,
	height = Math.max(1, Math.floor(visible)),
): string[] {
	const rows = Math.max(1, Math.floor(height));
	const track = theme.fg("dim", theme.symbols.box.vertical);
	if (total <= visible || visible <= 0) return Array.from({ length: rows }, () => track);
	const max = Math.max(1, total - visible);
	const clamped = Math.max(0, Math.min(offset, max));
	const thumb = Math.max(1, Math.min(rows, Math.floor((rows * visible) / total)));
	const travel = Math.max(0, rows - thumb);
	const start = Math.min(travel, Math.round((clamped / max) * travel));
	return Array.from({ length: rows }, (_, row) =>
		row >= start && row < start + thumb ? theme.fg("accent", "█") : track,
	);
}

export function VerticalScrollbar(props: VerticalScrollbarProps): JSXNode {
	const height = Math.max(1, Math.floor(props.height ?? props.visible));
	const canJump = props.onJump !== undefined && props.total > props.visible;
	return (
		<canvas
			role={props.role ?? "zeta.scroll.vertical"}
			basis={1}
			shrink={0}
			{...(props.term ? { term: props.term } : {})}
			paint={width =>
				width <= 0 ? [] : verticalScrollbarRows(currentTheme(), props.total, props.visible, props.offset, height)
			}
			onMouse={(mouse: MouseEvent) => {
				if (mouse.action !== "press") return false;
				if (mouse.button === "wheel-up" || mouse.button === "wheel-down") {
					if (!props.onScroll) return false;
					props.onScroll(mouse.button === "wheel-up" ? -3 : 3);
					return true;
				}
				if (mouse.button === "left" && canJump && props.onJump) {
					const max = Math.max(1, props.total - props.visible);
					const fraction = height <= 1 ? 0 : Math.max(0, Math.min(1, mouse.row / (height - 1)));
					props.onJump(Math.round(fraction * max));
					return true;
				}
				return false;
			}}
		/>
	);
}
