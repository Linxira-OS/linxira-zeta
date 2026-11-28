/**
 * State of the side-question drawer: unread and recent questions (newest
 * first), the selected row, and what Enter / `i` / `x` / Escape do to it.
 *
 * The drawer is a read/inject surface, not a transcript: opening one shows
 * its BTW answer, `i` puts a bounded context pack in the composer, and `x`
 * dismisses it from the drawer while the BTW history keeps the topic.
 */
import { type KeyEvent, signal } from "@linxiraos/pi-tui";
import { matchesSelectCancel, selectKeyId } from "../../../config/keybindings/matchers";
import { sanitizeDisplayText } from "../../../extensibility/inventory/display-text";
import type { BtwQueueItem } from "../../../session/btw-queue";
import { truncate } from "@linxiraos/pi-tui/text/width";
import { listStamp } from "./btw-history-panel-model";

export interface BtwQueueOptions {
	readonly items: readonly BtwQueueItem[];
	readonly onClose: () => void;
	/** Open the selected question's BTW answer. */
	readonly onOpen: (item: BtwQueueItem) => void;
	/** Put the bounded context pack in the composer. */
	readonly onInject: (item: BtwQueueItem) => void;
	/** Hide the selected question from the drawer. */
	readonly onDismiss: (item: BtwQueueItem) => void;
	/** Terminal rows the drawer takes. */
	readonly terminalRows: () => number;
	readonly now?: () => number;
}

/** The drawer's heading: the topic title, else the question. */
export function queueItemLabel(item: BtwQueueItem): string {
	return item.title ?? item.question;
}

/** A one-line answer preview for the row. */
export function answerPreview(item: BtwQueueItem, width = 96): string {
	const line = sanitizeDisplayText(item.answer)
		.split(/\r?\n/)
		.map(part => part.trim())
		.find(part => part.length > 0);
	if (!line) return item.status === "running" ? "Answering…" : "No answer yet";
	return truncate(line, Math.max(1, width), "…");
}

export class BtwQueueModel {
	/** Bumped on every change either face shows. */
	readonly rev = signal(0);
	items: readonly BtwQueueItem[];
	selectedId: string | undefined;
	/** Terminal geometry, written by the painter and read by paging. */
	height = 1;

	constructor(readonly options: BtwQueueOptions) {
		this.items = options.items;
		this.selectedId = options.items[0]?.id;
	}

	now(): number {
		return this.options.now?.() ?? Date.now();
	}

	touch(): void {
		this.rev.set(this.rev.peek() + 1);
	}

	update(items: readonly BtwQueueItem[]): void {
		this.items = items;
		if (!items.some(item => item.id === this.selectedId)) this.selectedId = items[0]?.id;
		this.touch();
	}

	selectedIndex(): number {
		return Math.max(
			0,
			this.items.findIndex(item => item.id === this.selectedId),
		);
	}

	selected(): BtwQueueItem | undefined {
		return this.items[this.selectedIndex()];
	}

	unread(): number {
		return this.items.filter(item => item.unread).length;
	}

	/** Select the row at `index` (clamped); false when it was already selected. */
	select(index: number): boolean {
		const item = this.items[Math.max(0, Math.min(index, this.items.length - 1))];
		if (!item || item.id === this.selectedId) return false;
		this.selectedId = item.id;
		this.touch();
		return true;
	}

	/** Select (and optionally open) a row picked in the native list. */
	pick(id: string, activate: boolean): void {
		const index = this.items.findIndex(item => item.id === id);
		if (index === -1) return;
		this.selectedId = id;
		this.touch();
		if (activate) this.openSelected();
	}

	openSelected(): void {
		const item = this.selected();
		if (item) this.options.onOpen(item);
	}

	injectSelected(): void {
		const item = this.selected();
		if (item) this.options.onInject(item);
	}

	dismissSelected(): void {
		const item = this.selected();
		if (item) this.options.onDismiss(item);
	}

	/** Terminal keys; true when handled. */
	key(key: KeyEvent): boolean {
		if (matchesSelectCancel(key)) {
			this.options.onClose();
			return true;
		}
		const id = selectKeyId(key);
		switch (id) {
			case "enter":
				this.openSelected();
				return true;
			case "i":
				this.injectSelected();
				return true;
			case "x":
				this.dismissSelected();
				return true;
			case "up":
				this.select(this.selectedIndex() - 1);
				return true;
			case "down":
				this.select(this.selectedIndex() + 1);
				return true;
			case "pageUp":
				this.select(this.selectedIndex() - Math.max(1, this.height - 1));
				return true;
			case "pageDown":
				this.select(this.selectedIndex() + Math.max(1, this.height - 1));
				return true;
			case "home":
				this.select(0);
				return true;
			case "end":
				this.select(this.items.length - 1);
				return true;
			default:
				return false;
		}
	}

	/** Native footer buttons. */
	action(act: string): void {
		switch (act) {
			case "open":
				this.openSelected();
				return;
			case "inject":
				this.injectSelected();
				return;
			case "dismiss":
				this.dismissSelected();
				return;
			case "close":
				this.options.onClose();
				return;
			default:
				return;
		}
	}

	/** The row's time stamp (`12:04`, or its date when not today). */
	stamp(item: BtwQueueItem): string {
		return listStamp(item.createdAt, this.now());
	}
}
