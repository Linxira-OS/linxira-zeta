import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as os from "node:os";
import * as path from "node:path";
import * as url from "node:url";
import {
	disposeTerminalTitleState,
	initTerminalTitleState,
	setSessionTerminalTitle,
	setTerminalSessionSource,
} from "@linxiraos/zeta/utils/title-generator";
import { setTerminalHeadless } from "@linxiraos/pi-utils";

const OSC7 = /\x1b\]7;([^\x07]*)\x07/g;

function expectedFileUrl(cwd: string): string {
	const fileUrl = url.pathToFileURL(path.resolve(cwd));
	if (fileUrl.hostname) return fileUrl.href;
	return `file://${os.hostname()}${fileUrl.pathname}`;
}

describe("setSessionTerminalTitle cwd OSC 7 reporting", () => {
	let writes = "";
	let stdoutSpy: { mockRestore(): void } | undefined;
	let prevHeadless = false;
	let ttyDescriptor: PropertyDescriptor | undefined;
	let prevTermProgram: string | undefined;

	function osc7Payloads(): string[] {
		return [...writes.matchAll(OSC7)].map(match => match[1]);
	}

	beforeEach(() => {
		prevHeadless = setTerminalHeadless(false);
		ttyDescriptor = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
		Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
		prevTermProgram = Bun.env.TERM_PROGRAM;
		Bun.env.TERM_PROGRAM = "xterm-256color";
		writes = "";
		stdoutSpy = spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
			writes += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk as Uint8Array);
			return true;
		});
		initTerminalTitleState();
		setSessionTerminalTitle(undefined);
		writes = "";
	});

	afterEach(() => {
		disposeTerminalTitleState();
		stdoutSpy?.mockRestore();
		stdoutSpy = undefined;
		if (ttyDescriptor) Object.defineProperty(process.stdout, "isTTY", ttyDescriptor);
		else Reflect.deleteProperty(process.stdout, "isTTY");
		if (prevTermProgram === undefined) delete Bun.env.TERM_PROGRAM;
		else Bun.env.TERM_PROGRAM = prevTermProgram;
		setTerminalHeadless(prevHeadless);
	});

	it("emits a percent-encoded file URL once per cwd change", () => {
		const dir = path.join(os.tmpdir(), "zeta cwd #1");
		const other = path.join(os.tmpdir(), "zeta-other");
		setSessionTerminalTitle("Project", dir);
		expect(osc7Payloads()).toEqual([expectedFileUrl(dir)]);
		const reported = osc7Payloads()[0] ?? "";
		expect(reported.startsWith("file://")).toBe(true);
		expect(reported).not.toContain("\\");
		if (process.platform === "win32") {
			expect(reported).toMatch(/^file:\/\/[^/]+\/[A-Za-z]:\//);
		}
		if (os.tmpdir().includes(" ")) expect(reported).toContain("%20");

		// Retitling in the same directory reports nothing new.
		writes = "";
		setSessionTerminalTitle("Project Renamed", dir);
		expect(osc7Payloads()).toEqual([]);

		// Changing directory emits once; repeating the same cwd dedupes.
		setSessionTerminalTitle("Project Renamed", other);
		expect(osc7Payloads()).toEqual([expectedFileUrl(other)]);
		writes = "";
		setSessionTerminalTitle("Project Renamed", other);
		expect(osc7Payloads()).toEqual([]);
	});

	it("uses the explicit cwd for attach/collab instead of a stale session source", () => {
		Bun.env.TERM_PROGRAM = "zetaterm";
		const stale = path.join(os.tmpdir(), "zeta-stale");
		const authoritative = path.join(os.tmpdir(), "zeta-authoritative");
		setTerminalSessionSource({ file: () => undefined, cwd: () => stale });
		writes = "";
		setSessionTerminalTitle("Remote session", authoritative);
		expect(osc7Payloads()).toEqual([expectedFileUrl(authoritative)]);
		writes = "";
		setSessionTerminalTitle("Remote session", authoritative);
		expect(osc7Payloads()).toEqual([]);
	});

	it("writes nothing after teardown, while headless, or without a TTY", () => {
		const dirA = path.join(os.tmpdir(), "zeta-a");
		const dirB = path.join(os.tmpdir(), "zeta-b");
		setSessionTerminalTitle("Shown", dirA);
		expect(osc7Payloads()).toEqual([expectedFileUrl(dirA)]);

		disposeTerminalTitleState();
		writes = "";
		setSessionTerminalTitle("Late async session", dirB);
		expect(writes).not.toContain("\x1b]7;");
		expect(writes).not.toContain("\x1b]0;");

		initTerminalTitleState();
		writes = "";
		setTerminalHeadless(true);
		setSessionTerminalTitle("Headless", dirB);
		expect(writes).not.toContain("\x1b]7;");
		setTerminalHeadless(false);

		Object.defineProperty(process.stdout, "isTTY", { value: false, configurable: true });
		writes = "";
		setSessionTerminalTitle("Piped", dirB);
		expect(writes).not.toContain("\x1b]7;");

		Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
		writes = "";
		setSessionTerminalTitle("Visible", dirB);
		expect(osc7Payloads()).toEqual([expectedFileUrl(dirB)]);
	});
});
