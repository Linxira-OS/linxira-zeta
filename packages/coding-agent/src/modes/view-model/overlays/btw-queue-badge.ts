/**
 * The unread side-question badge fact: a live count the status line's BTW
 * entry (or a side-region entry) can read without touching the interactive
 * mode. `BtwController` publishes it on every queue mutation and load; the
 * badge text helper keeps the formatting in one place.
 */
import { signal } from "@linxiraos/pi-tui";

/** Unread, undismissed side questions in the open session view (0 when none). */
export const btwQueueUnread = signal(0);

/** Publish a count; the signal only changes when the number does. */
export function publishBtwQueueUnread(count: number): void {
	const next = Math.max(0, Math.trunc(count));
	if (btwQueueUnread.peek() !== next) btwQueueUnread.set(next);
}

/** A compact badge (`?3`), or undefined when nothing is unread. */
export function btwQueueBadge(count: number): string | undefined {
	if (count <= 0) return undefined;
	return `?${count > 99 ? "99+" : count}`;
}
