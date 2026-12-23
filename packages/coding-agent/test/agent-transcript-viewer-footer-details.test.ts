/**
 * Contract: the transcript viewer's stats row and footer are clickable, and the
 * stats click opens the per-subagent details behind the same model.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { agentTranscriptSource } from "@linxiraos/zeta/modes/agent-hub-runtime";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";
import { formatMessage, M, setLanguage } from "../src/i18n";
import { wireTuiTexts } from "../src/i18n/wire-tui";
import { removeSyncWithRetries } from "@linxiraos/pi-utils";
import { AgentTranscriptViewer } from "../src/ui/overlays/panels/agent-transcript-viewer";
import { AgentTranscriptViewerModel } from "../src/ui/overlays/panels/agent-transcript-viewer-model";
import { type LayerTerminal, mountLayer } from "./helpers/layer-terminal";

const AGENT_ID = "Main/worker";
const TS = new Date(0).toISOString();
const usage = {
	input: 100,
	output: 50,
	cacheRead: 20,
	cacheWrite: 10,
	totalTokens: 180,
	cost: { input: 0.05, output: 0.05, cacheRead: 0.01, cacheWrite: 0.0134, total: 0.1234 },
};

function transcriptFile(): { dir: string; file: string } {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transcript-details-"));
	const file = path.join(dir, "worker.jsonl");
	const lines = [
		JSON.stringify({ type: "session", version: 3, id: AGENT_ID, timestamp: TS }),
		JSON.stringify({
			type: "message",
			id: "u0",
			parentId: null,
			timestamp: TS,
			message: { role: "user", content: "do the task", timestamp: 0 },
		}),
		JSON.stringify({
			type: "message",
			id: "a0",
			parentId: null,
			timestamp: TS,
			message: {
				role: "assistant",
				content: [{ type: "text", text: "done" }],
				api: "anthropic-messages",
				provider: "anthropic",
				model: "claude-test",
				usage,
				stopReason: "stop",
				timestamp: 1,
			},
		}),
	];
	fs.writeFileSync(file, `${lines.join("\n")}\n`);
	return { dir, file };
}

interface Mounted {
	readonly viewer: LayerTerminal;
	readonly model: AgentTranscriptViewerModel;
	readonly onClose: ReturnType<typeof vi.fn<() => void>>;
	readonly onOpenMainUsage: ReturnType<typeof vi.fn<() => void>>;
	readonly dir: string;
}

function mountViewer(): Mounted {
	const { dir, file } = transcriptFile();
	const agents = new AgentRegistry();
	agents.register({
		id: AGENT_ID,
		displayName: "Worker",
		kind: "sub",
		parentId: "Main",
		session: null,
		sessionFile: file,
		status: "parked",
		history: { modelRole: "coder", resolvedModel: "anthropic/claude-test" },
		lifecycle: { acceptedAt: 1000, terminalAt: 2000 },
	});
	const onClose = vi.fn<() => void>();
	const onOpenMainUsage = vi.fn<() => void>();
	const model = new AgentTranscriptViewerModel({
		transcript: agentTranscriptSource,
		agentId: AGENT_ID,
		registry: agents,
		observers: {
			getSession: () => ({
				status: "completed",
				progress: {
					tokens: 160,
					requests: 1,
					toolCount: 1,
					cost: 0.1234,
					durationMs: 2_000,
					contextTokens: 1_000,
					contextWindow: 2_000,
				},
			}),
		},
		terminalRows: () => 24,
		expandKeys: ["ctrl+o"],
		hubKeys: ["ctrl+s"],
		onClose,
		onHubClose: () => {},
		onOpenMainUsage,
		pollMs: 3_600_000,
	});
	const viewer = mountLayer(() => AgentTranscriptViewer({ model }), { columns: 100, rows: 24 });
	return { viewer, model, onClose, onOpenMainUsage, dir };
}

function click(viewer: LayerTerminal, label: string): void {
	const lines = viewer.lines(100);
	const row = lines.findIndex(line => line.includes(label));
	if (row < 0) throw new Error(`No row contains ${JSON.stringify(label)}:\n${lines.join("\n")}`);
	const col = lines[row]!.indexOf(label);
	viewer.term.mouse({ row, col, button: "left", action: "press", mods: [] });
	viewer.render(100);
}

describe("transcript viewer clickable footer and stats details", () => {
	beforeAll(async () => {
		resetSettingsForTest();
		await Settings.init({ inMemory: true });
	});
	afterAll(() => {
		setLanguage("en");
		setTuiTexts();
		resetSettingsForTest();
	});
	beforeEach(() => {
		setLanguage("en");
		wireTuiTexts();
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	function setTuiTexts() {
		// Importing wireTuiTexts registers the active dictionary once; switching back to English mirrors the locale default.
		wireTuiTexts();
	}

	it("shows token usage, speed and cost, then opens per-subagent details and links back", () => {
		const mounted = mountViewer();
		try {
			mounted.viewer.render(100);
			const text = mounted.viewer.text(100);
			expect(text).toContain(formatMessage(M.udSubagentTokensFmt, "160"));
			expect(text).toContain(formatMessage(M.udTokensPerSecFmt, "80"));
			expect(text).toContain("$0.12");
			expect(text).toContain(`${M.btwActClose}`);

			click(mounted.viewer, formatMessage(M.udSubagentTokensFmt, "160"));
			expect(mounted.model.view()).toBe("stats");
			const details = mounted.viewer.text(100);
			expect(details).toContain(M.transcriptDetailsTitle);
			expect(details).toContain("Worker");
			expect(details).toContain("completed");
			expect(details).toContain("$0.1234");
			expect(details).toContain(formatMessage(M.transcriptDetailsBreakdownFmt, "100", "50", "10", "20"));
			expect(details).toContain(M.transcriptDetailsMainUsage);

			click(mounted.viewer, M.transcriptDetailsMainUsage);
			expect(mounted.onOpenMainUsage).toHaveBeenCalledTimes(1);

			mounted.viewer.press("escape");
			mounted.viewer.render(100);
			expect(mounted.model.view()).toBe("transcript");
		} finally {
			mounted.viewer.dispose();
			mounted.model.dispose();
			removeSyncWithRetries(mounted.dir);
		}
	});

	it("clicks expand/collapse, top/bottom and close from the localized footer", () => {
		const mounted = mountViewer();
		try {
			mounted.viewer.render(100);
			expect(mounted.viewer.text(100)).toContain(M.askExpandWord);
			click(mounted.viewer, M.askExpandWord);
			expect(mounted.model.expanded()).toBe(true);
			expect(mounted.viewer.text(100)).toContain(M.askCollapseWord);
			click(mounted.viewer, M.askCollapseWord);
			expect(mounted.model.expanded()).toBe(false);

			click(mounted.viewer, M.transcriptBottomWord);
			click(mounted.viewer, M.transcriptTopWord);
			click(mounted.viewer, M.btwActClose);
			expect(mounted.onClose).toHaveBeenCalledTimes(1);
		} finally {
			mounted.viewer.dispose();
			mounted.model.dispose();
			removeSyncWithRetries(mounted.dir);
		}
	});
});
