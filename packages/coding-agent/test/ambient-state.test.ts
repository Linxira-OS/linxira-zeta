import { describe, expect, it } from "bun:test";
import { AMBIENT_STATE_ROLE, AmbientStateSignal } from "../src/ui/shell/ambient";

describe("ambient state signal", () => {
	it("is blank until the conversation has a message, an error or tool activity", () => {
		const signal = new AmbientStateSignal();
		const node = signal.createNode();
		const props = () => node.props() as Record<string, unknown>;

		expect(signal.enabled()).toBe(false);
		expect(props()).toMatchObject({
			role: AMBIENT_STATE_ROLE,
			hidden: true,
			blank: true,
			messages: 0,
			error: false,
			tools: false,
		});

		signal.update({ messages: 2, error: false, tools: false });
		expect(signal.blank()).toBe(false);
		expect(props()).toMatchObject({ blank: false, messages: 2, error: false, tools: false });

		signal.reset();
		expect(props()).toMatchObject({ blank: true, messages: 0, error: false, tools: false });

		signal.update({ messages: 0, error: true, tools: false });
		expect(props()).toMatchObject({ blank: false, messages: 0, error: true, tools: false });

		signal.reset();
		signal.update({ messages: 0, error: false, tools: true });
		expect(props()).toMatchObject({ blank: false, messages: 0, error: false, tools: true });
	});

	it("keeps a fallback or other pre-message activity non-blank until a reset", () => {
		const signal = new AmbientStateSignal();
		const node = signal.createNode();
		const props = () => node.props() as Record<string, unknown>;

		signal.touch();
		expect(signal.blank()).toBe(false);
		// A later empty report cannot make the conversation pristine again.
		signal.update({ messages: 0, error: false, tools: false });
		expect(props()).toMatchObject({ blank: false, messages: 0, error: false, tools: false });

		signal.reset();
		expect(props()).toMatchObject({ blank: true, messages: 0, error: false, tools: false });
		signal.enable();
		expect(signal.enabled()).toBe(true);
	});
});
