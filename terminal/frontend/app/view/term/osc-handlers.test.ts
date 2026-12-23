// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.
import { describe, expect, it } from "vitest";

import { isClaudeCodeCommand, parseOsc16162 } from "./osc-handlers";

describe("parseOsc16162", () => {
    it("parses Nushell metadata and boundaries", () => {
        expect(
            parseOsc16162(
                'M;{"shell":"nushell","shellversion":"0.116.1","uname":"linux x86_64","integration":true}'
            )
        ).toEqual({
            command: "M",
            data: {
                shell: "nushell",
                shellversion: "0.116.1",
                uname: "linux x86_64",
                integration: true,
            },
        });
        expect(parseOsc16162("A")).toEqual({ command: "A", data: {} });
        expect(parseOsc16162('C;{"cmd64":"ZWNobyBoaQ=="}')).toEqual({
            command: "C",
            data: { cmd64: "ZWNobyBoaQ==" },
        });
        expect(parseOsc16162('D;{"exitcode":3}')).toEqual({ command: "D", data: { exitcode: 3 } });
    });

    it("keeps semicolons inside JSON payloads", () => {
        expect(parseOsc16162('C;{"cmd64":"a;b"}')).toEqual({ command: "C", data: { cmd64: "a;b" } });
    });

    it("returns null for empty input and tolerates malformed JSON", () => {
        expect(parseOsc16162("")).toBeNull();
        expect(parseOsc16162("M;{not-json}")).toEqual({ command: "M", data: {} });
    });
});

describe("isClaudeCodeCommand", () => {
    it("matches direct Claude Code invocations", () => {
        expect(isClaudeCodeCommand("claude")).toBe(true);
        expect(isClaudeCodeCommand("claude --dangerously-skip-permissions")).toBe(true);
    });

    it("matches Claude Code invocations wrapped with env assignments", () => {
        expect(isClaudeCodeCommand('ANTHROPIC_API_KEY="test" claude')).toBe(true);
        expect(isClaudeCodeCommand("env FOO=bar claude --print")).toBe(true);
    });

    it("ignores other commands", () => {
        expect(isClaudeCodeCommand("claudes")).toBe(false);
        expect(isClaudeCodeCommand("echo claude")).toBe(false);
        expect(isClaudeCodeCommand("ls ~/claude")).toBe(false);
        expect(isClaudeCodeCommand("cat /logs/claude")).toBe(false);
        expect(isClaudeCodeCommand("")).toBe(false);
    });
});
