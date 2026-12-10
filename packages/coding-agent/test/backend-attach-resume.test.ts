import { describe, expect, test } from "bun:test";
import { backendAttachIntent } from "../src/backend/attach-intent";

function intent(args: Record<string, unknown>, backendEnabled = true) {
	return backendAttachIntent(args as never, [], { interactive: true, backendEnabled });
}

describe("backend attach intent", () => {
	test("--resume <id> names the session instead of the newest cwd session", () => {
		expect(intent({ resume: "01a25622-08bd-7214" })).toMatchObject({
			sessionId: "01a25622-08bd-7214",
			newSession: false,
		});
	});

	test("--resume without an id still attaches to the cwd owner", () => {
		expect(intent({ resume: true })).toMatchObject({ newSession: false });
		expect(intent({ resume: true })?.sessionId).toBeUndefined();
	});

	test("--backend still creates a new session unless a session is named", () => {
		expect(intent({ backend: true })).toMatchObject({ newSession: true });
		expect(intent({ backend: true, resume: "01a" })).toMatchObject({ sessionId: "01a", newSession: false });
	});

	test("--standalone keeps the local process", () => {
		expect(intent({ standalone: true, resume: "01a" })).toBeUndefined();
	});

	test("backend mode off without an attach flag keeps the local process", () => {
		expect(intent({ resume: "01a" }, false)).toBeUndefined();
	});
});
