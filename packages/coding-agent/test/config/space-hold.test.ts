import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import {
	SPACE_HOLD_MECHANICAL_RUN,
	SPACE_HOLD_RELEASE_MS,
	SPACE_REPEAT_MAX_GAP_MS,
	type SpaceHoldHandler,
	SpaceHoldGesture,
} from "@linxiraos/zeta/config/keybindings/space-hold";

const REPEAT_GAP_MS = 33;

describe("SpaceHoldGesture", () => {
	let clock = 0;
	const advance = (ms: number) => {
		clock += ms;
		vi.advanceTimersByTime(ms);
	};
	const harness = (overrides: Partial<SpaceHoldHandler> = {}) => {
		const events: string[] = [];
		const gesture = new SpaceHoldGesture(() => {});
		gesture.handler = {
			enabled: () => true,
			onStart: () => events.push("start"),
			onEnd: () => events.push("end"),
			...overrides,
		};
		return { gesture, events };
	};
	const press = (gesture: SpaceHoldGesture, gap = 0, typed = 1) => {
		advance(gap);
		return gesture.process("space", typed);
	};

	beforeEach(() => {
		clock = 0;
		vi.useFakeTimers();
		vi.spyOn(performance, "now").mockImplementation(() => clock);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("recognizes a hold whose first repeat follows the Windows keyboard repeat delay", () => {
		const { gesture, events } = harness();
		// Windows repeat delay 500 ms, repeat rate 33 ms. The first four presses type spaces;
		// the first repeat (after the delay) plus two steady repeats start the hold.
		press(gesture);
		press(gesture, 500);
		expect(events).toEqual([]);
		press(gesture, REPEAT_GAP_MS);
		press(gesture, REPEAT_GAP_MS);
		expect(events).toEqual(["start"]);
		press(gesture, REPEAT_GAP_MS);
		expect(events).toEqual(["start"]);
		advance(SPACE_HOLD_RELEASE_MS + 1);
		expect(events).toEqual(["start", "end"]);
	});

	it("recognizes a hold whose first repeat is near the slowest allowed delay", () => {
		const { gesture, events } = harness();
		press(gesture);
		press(gesture, 1_000);
		press(gesture, 250);
		press(gesture, 250);
		expect(events).toEqual(["start"]);
	});

	it("keeps ordinary typing with pauses under the auto-repeat delay", () => {
		const { gesture, events } = harness();
		press(gesture);
		for (const gap of [150, 200, 180, 220, 170]) expect(press(gesture, gap)).toBe("type");
		expect(events).toEqual([]);
	});

	it("does not start a hold on two deliberate double-spaces", () => {
		const { gesture, events } = harness();
		press(gesture);
		press(gesture, 120);
		press(gesture, 600);
		press(gesture, 120);
		expect(events).toEqual([]);
	});

	it("deletes only the spaces typed during the recognized run", () => {
		const deleted: number[] = [];
		const gesture = new SpaceHoldGesture(count => deleted.push(count));
		gesture.handler = { enabled: () => true, onStart() {}, onEnd() {} };
		press(gesture, 0, 1);
		gesture.recordTyped(1);
		press(gesture, 500, 1);
		gesture.recordTyped(1);
		press(gesture, REPEAT_GAP_MS, 1);
		gesture.recordTyped(1);
		// The fourth press starts the hold before it types, so the three earlier spaces go.
		press(gesture, REPEAT_GAP_MS, 1);
		expect(deleted).toEqual([3]);
	});

	it("keeps the hold when starting it blocks the loop just past the release window", () => {
		const events: string[] = [];
		const gesture = new SpaceHoldGesture(() => {});
		gesture.handler = {
			enabled: () => true,
			onStart() {
				events.push("start");
				// Opening the microphone blocks synchronously; due timers run before the queued repeats.
				advance(SPACE_HOLD_RELEASE_MS + 30);
			},
			onEnd() {
				events.push("end");
			},
		};
		const fast = () => {
			gesture.process("space", 1);
			advance(REPEAT_GAP_MS);
		};
		for (let i = 0; i < SPACE_HOLD_MECHANICAL_RUN + 2; i++) fast();
		expect(events).toEqual(["start"]);
		for (let i = 0; i < 5; i++) fast();
		expect(events).toEqual(["start"]);
		advance(SPACE_HOLD_RELEASE_MS + 1);
		expect(events).toEqual(["start", "end"]);
	});

	it("clears the delayed-repeat state when a run ends", () => {
		const { gesture, events } = harness();
		press(gesture);
		press(gesture, 500);
		press(gesture, REPEAT_GAP_MS);
		press(gesture, REPEAT_GAP_MS);
		expect(events).toEqual(["start"]);
		advance(SPACE_HOLD_RELEASE_MS + 1);
		expect(events).toEqual(["start", "end"]);

		// Two quick spaces after the hold must type normally, not join the old delayed run.
		expect(press(gesture, 0)).toBe("type");
		expect(press(gesture, SPACE_REPEAT_MAX_GAP_MS)).toBe("type");
		expect(events).toEqual(["start", "end"]);
	});
});
