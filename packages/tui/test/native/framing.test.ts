import { describe, expect, it } from "bun:test";
import { defaultTspFraming } from "../../src/host";

describe("defaultTspFraming", () => {
	it("keeps APC in real Tern even on ConPTY", () => {
		expect(defaultTspFraming({ TERM_PROGRAM: "tern" }, true)).toBe("apc");
	});
	it("uses OSC 877 on other ConPTY hosts", () => {
		expect(defaultTspFraming({ TERM_PROGRAM: "vscode" }, true)).toBe("osc");
		expect(defaultTspFraming({}, true)).toBe("osc");
	});
	it("keeps OSC 877 in Zeta Terminal builds on ConPTY", () => {
		expect(defaultTspFraming({ TERM_PROGRAM: "tern", WAVETERM: "C:/zeta/ZetaTerminal.exe" }, true)).toBe("osc");
		expect(defaultTspFraming({ TERM_PROGRAM: "zetaterm" }, true)).toBe("osc");
		expect(defaultTspFraming({ ZETA_TERMINAL: "1" }, true)).toBe("osc");
	});
	it("uses APC without ConPTY", () => {
		expect(defaultTspFraming({ TERM_PROGRAM: "tern" }, false)).toBe("apc");
		expect(defaultTspFraming({}, false)).toBe("apc");
	});
});
