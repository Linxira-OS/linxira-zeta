import { afterEach, describe, expect, it } from "bun:test";
import { attachCommand, resumeCommand } from "@linxiraos/zeta/utils/resume-command";
import { CLI_BIN_NAME, getActiveProfile, setProfile } from "@linxiraos/pi-utils/dirs";

describe("resumeCommand", () => {
	const originalProfile = getActiveProfile();

	afterEach(() => {
		setProfile(originalProfile);
	});

	it("omits the profile flag in the default profile", () => {
		setProfile(undefined);
		expect(resumeCommand("abc123")).toBe("zeta --resume abc123");
	});

	it("carries the active profile so the emitted hint is runnable verbatim", () => {
		// Profile sessions live in ~/.zeta/profiles/<name>/agent, so a resume hint
		// without --profile fails with "Session not found" (issue #9018).
		setProfile("personal");
		expect(resumeCommand("abc123")).toBe("zeta --profile personal --resume abc123");
	});
	it("uses an attach command for a backend-owned session", () => {
		setProfile(undefined);
		expect(attachCommand("backend-1")).toBe(`${CLI_BIN_NAME} --attach-session backend-1`);
	});

	it("carries the profile in the attach command too", () => {
		setProfile("personal");
		expect(attachCommand("backend-1")).toBe(`${CLI_BIN_NAME} --profile personal --attach-session backend-1`);
	});
});
