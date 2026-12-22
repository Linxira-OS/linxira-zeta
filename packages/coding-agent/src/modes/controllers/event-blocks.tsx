/** @jsxImportSource @linxiraos/pi-tui */
/** Transcript blocks the event controller mounts for session events (recap, TTSR, todo reminder). */
import type { JSXNode, Reactive } from "@linxiraos/pi-tui";
import type { NotificationRule } from "../../session/transcript/ttsr-notification";
import { Recap, type ReminderTodo, TodoReminder, TtsrNotice } from "../../ui/transcript/messages/notices";

/** The idle recap line. */
export function recapBlock(recap: string): JSXNode {
	return <Recap recap={recap} />;
}

/**
 * Rules a stream rewind injected; `rules` grows while the block is the live tail.
 * Tool activity: hidden while `visible` is false.
 */
export function ttsrBlock(
	rules: Reactive<readonly NotificationRule[]>,
	expanded: Reactive<boolean>,
	visible: Reactive<boolean>,
): JSXNode {
	return <TtsrNotice rules={rules} expanded={expanded} visible={visible} />;
}

/** The agent stopped with open todos. Tool activity: hidden while `visible` is false. */
export function todoReminderBlock(
	todos: readonly ReminderTodo[],
	attempt: number,
	maxAttempts: number,
	visible: Reactive<boolean>,
): JSXNode {
	return <TodoReminder todos={todos} attempt={attempt} maxAttempts={maxAttempts} visible={visible} />;
}
