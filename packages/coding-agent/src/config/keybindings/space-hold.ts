import type { KeyEvent } from "@linxiraos/pi-tui";

/** Consecutive steady auto-repeat gaps that confirm a held key and start recording. A key's
 *  first repeat follows its keyboard repeat delay; later repeats arrive at the repeat rate, so
 *  jittery typing and deliberate taps never reach this count. */
export const SPACE_HOLD_MECHANICAL_RUN = 2;

/** What a recognized push-to-talk hold drives — the start and stop callbacks. */
export interface SpaceHoldHandler {
	/** Gate for the gesture. Returns false to let matching keys behave normally. */
	enabled(): boolean;
	/** A sustained hold was recognized; any safely typed candidate text has already been deleted. */
	onStart(): void;
	/** The held key was released (an idle gap with no further repeats, or any other key). */
	onEnd(): void;
}

/** Max gap (ms) between two presses of the key for the later one to count as OS auto-repeat. */
export const SPACE_REPEAT_MAX_GAP_MS = 120;
/** Absolute jitter two consecutive auto-repeat gaps may differ by. */
export const SPACE_REPEAT_JITTER_MS = 18;
/** Jitter, as a share of the smaller gap, slower repeat rates may show. */
export const SPACE_REPEAT_JITTER_RATIO = 0.35;
/** First repeat after at least this pause is the OS auto-repeat delay, not human typing. */
export const SPACE_HOLD_REPEAT_DELAY_MIN_MS = 250;
/** The delay before the first repeat is clamped here; a longer pause is ordinary typing. */
export const SPACE_HOLD_REPEAT_DELAY_MAX_MS = 1_500;
/** Max gap once a delayed auto-repeat has started (Windows repeat-rate setting). */
export const SPACE_HOLD_REPEAT_MAX_GAP_MS = 500;
/** Idle gap (ms) after the last repeat that counts as the key's release. */
export const SPACE_HOLD_RELEASE_MS = 500;
/** A release timer this late (ms) means the event loop stalled; wait one more window before ending. */
export const SPACE_HOLD_STALL_SLACK_MS = 100;

/** What the composer does with a key after {@link SpaceHoldGesture.process}: handle it, type its text now, or drop it. */
export type SpaceHoldStep = "pass" | "type" | "swallow";

/**
 * Text a push-to-talk candidate key types: a plain or shifted single character, or Space;
 * undefined for chords and non-printable keys (the gesture reserves those instead).
 */
export function holdText(key: KeyEvent): string | undefined {
	const base = key.id.startsWith("shift+") ? key.id.slice("shift+".length) : key.id;
	if (base !== "space" && [...base].length !== 1) return undefined;
	if (base === "space") return key.text === " " ? " " : undefined;
	return key.text;
}

/**
 * Push-to-talk on a held key. A held key auto-repeats at a steady cadence after the keyboard's
 * repeat delay; the gesture watches the gaps between presses of a configured key and recognizes
 * a hold once {@link SPACE_HOLD_MECHANICAL_RUN} steady repeat gaps arrive. Deliberate taps and
 * irregular typing stay typed; only the text typed during the recognized run is deleted.
 * The hold ends at the first other key or once repeats stop for {@link SPACE_HOLD_RELEASE_MS}.
 */
export class SpaceHoldGesture {
	/** Configured key ids; alternatives never combine into one run. */
	keys: readonly string[] = ["space"];
	/** Unset keeps the keys typing normally. */
	handler: SpaceHoldHandler | undefined;
	readonly #deleteTyped: (count: number) => void;
	readonly #allowed: () => boolean;
	/** Units typed during the current run (deleted when it turns into a hold). */
	#typed = 0;
	#runKey: string | undefined;
	#steady = 0;
	#prevGap: number | undefined;
	#lastAt: number | undefined;
	/** The hold's first repeat may arrive after the OS auto-repeat delay (Windows 250-1000 ms). */
	#delayed = false;
	#activeKey: string | undefined;
	#releaseTimer: NodeJS.Timeout | undefined;

	constructor(deleteTyped: (count: number) => void, allowed: () => boolean = () => true) {
		this.#deleteTyped = deleteTyped;
		this.#allowed = allowed;
	}

	/** Feed one key press; `typedLength` is the length of the text it would type (0: not printable). */
	process(key: string, typedLength: number): SpaceHoldStep {
		const handler = this.handler;
		if (!handler?.enabled() || !this.#allowed()) {
			if (this.#activeKey !== undefined) this.#end();
			else this.#resetRun();
			return "pass";
		}
		const candidate = this.keys.includes(key) ? key : undefined;
		if (this.#activeKey !== undefined) {
			if (candidate === this.#activeKey) {
				this.#armRelease();
				return "swallow";
			}
			this.#end();
		}
		if (candidate === undefined) {
			this.#resetRun();
			return "pass";
		}
		if (this.#runKey !== undefined && candidate !== this.#runKey) this.#resetRun();
		const now = performance.now();
		const previousAt = this.#lastAt;
		this.#lastAt = now;
		this.#runKey = candidate;
		const step: SpaceHoldStep = typedLength > 0 ? "type" : "swallow";
		if (previousAt === undefined) {
			this.#steady = 0;
			this.#typed = 0;
			return step;
		}
		const gap = now - previousAt;
		if (this.#delayed) {
			if (gap > SPACE_HOLD_REPEAT_MAX_GAP_MS) {
				this.#resetRun();
				return step;
			}
			return this.#countRepeat(gap, candidate, step, handler);
		}
		const prevGap = this.#prevGap;
		if (prevGap === undefined) {
			if (gap <= SPACE_REPEAT_MAX_GAP_MS) {
				this.#prevGap = gap;
				return step;
			}
			// Windows waits for its keyboard repeat delay before the first repeat. A pause this
			// long is not human double-typing at a steady cadence, so later steady repeats start
			// the hold; anything longer is ordinary typing.
			if (gap >= SPACE_HOLD_REPEAT_DELAY_MIN_MS && gap <= SPACE_HOLD_REPEAT_DELAY_MAX_MS) {
				this.#delayed = true;
				this.#steady = 0;
				return step;
			}
			this.#resetRun();
			return step;
		}
		if (gap > SPACE_REPEAT_MAX_GAP_MS) {
			this.#resetRun();
			return step;
		}
		return this.#countRepeat(gap, candidate, step, handler);
	}

	/** Count one steady repeat interval; start the hold once the mechanical run is reached. */
	#countRepeat(gap: number, candidate: string, step: SpaceHoldStep, handler: SpaceHoldHandler): SpaceHoldStep {
		const prevGap = this.#prevGap;
		if (prevGap === undefined) {
			// The first repeat after the OS delay.
			this.#prevGap = gap;
			this.#steady = 1;
			return step;
		}
		const tolerance = Math.max(SPACE_REPEAT_JITTER_MS, Math.min(gap, prevGap) * SPACE_REPEAT_JITTER_RATIO);
		if (Math.abs(gap - prevGap) > tolerance) {
			// A jittery repeat does not confirm a hold, but it is still one repeat of this run.
			this.#prevGap = gap;
			this.#steady = 1;
			return step;
		}
		this.#prevGap = gap;
		if (++this.#steady < SPACE_HOLD_MECHANICAL_RUN) return step;
		this.#deleteTyped(this.#typed);
		this.#resetRun();
		this.#activeKey = candidate;
		try {
			handler.onStart();
		} finally {
			// Arm only once onStart returns: a synchronous start (opening the microphone) can block the
			// loop past the release window, and that block is not an idle gap between repeats (#16121).
			if (this.#activeKey === candidate) this.#armRelease();
		}
		return "swallow";
	}

	/** Record the length the composer actually typed for the preceding `"type"` step. */
	recordTyped(length: number): void {
		this.#typed += Math.max(0, length);
	}

	/** End any hold and stop its timer. */
	dispose(): void {
		this.#end();
		this.handler = undefined;
	}

	#resetRun(): void {
		this.#typed = 0;
		this.#runKey = undefined;
		this.#steady = 0;
		this.#prevGap = undefined;
		this.#lastAt = undefined;
		this.#delayed = false;
	}

	#armRelease(): void {
		clearTimeout(this.#releaseTimer);
		const armedAt = performance.now();
		this.#releaseTimer = setTimeout(() => {
			this.#releaseTimer = undefined;
			if (performance.now() - armedAt > SPACE_HOLD_RELEASE_MS + SPACE_HOLD_STALL_SLACK_MS) this.#armRelease();
			else this.#end();
		}, SPACE_HOLD_RELEASE_MS);
		this.#releaseTimer.unref?.();
	}

	#end(): void {
		if (this.#activeKey === undefined) return;
		this.#activeKey = undefined;
		this.#resetRun();
		clearTimeout(this.#releaseTimer);
		this.#releaseTimer = undefined;
		this.handler?.onEnd();
	}
}
