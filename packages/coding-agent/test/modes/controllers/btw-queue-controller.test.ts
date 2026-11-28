import { afterEach, beforeAll, describe, expect, it, type Mock, vi } from "bun:test";
import type { AssistantMessage, Usage } from "@linxiraos/pi-ai";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { KeybindingsManager } from "@linxiraos/zeta/config/keybindings/keybindings";
import { Settings } from "@linxiraos/zeta/config/settings";
import { BtwController } from "@linxiraos/zeta/modes/controllers/btw-controller";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";
import { BtwQuestionQueue } from "@linxiraos/zeta/session/btw-queue";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { BtwQueueModel } from "@linxiraos/zeta/ui/overlays/panels/btw-queue-panel-model";
import { Shell } from "@linxiraos/zeta/ui/shell/index";
import { btwShellMembers, historySheet } from "../../helpers/btw-ui";
import { keyEvent } from "../../helpers/input-harness";

const usage: Usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function assistant(text: string): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		usage,
		stopReason: "stop",
		timestamp: Date.now(),
	};
}

interface QueueTestContext extends InteractiveModeContext {
	readonly setText: Mock<(text: string) => void>;
}

function makeCtx(directory: string): QueueTestContext {
	const setText = vi.fn();
	const ctx = {
		...btwShellMembers(new Shell()),
		keybindings: KeybindingsManager.inMemory(),
		session: {
			model: { provider: "anthropic", id: "claude-sonnet-4-5" },
			isStreaming: false,
			messages: [],
			runEphemeralTurn: async () => ({
				replyText: "The config changed.",
				assistantMessage: assistant("The config changed."),
			}),
		},
		settings: Settings.isolated({}),
		sessionManager: SessionManager.create(directory, directory),
		composer: {
			text: () => "",
			setText,
		},
		showStatus: vi.fn(),
		showError: vi.fn(),
		handleBtwBranch: vi.fn(async () => {}),
		handleImagePaste: vi.fn(async () => false),
		handleImagePathPaste: vi.fn(async () => {}),
		dictationSpaceHold: () => ({ enabled: () => false, onStart: () => {}, onEnd: () => {} }),
		setText,
	} as unknown as QueueTestContext;
	return ctx;
}

async function settle(controller: BtwController, done: () => boolean = () => false): Promise<void> {
	for (let attempt = 0; attempt < 6; attempt++) {
		await controller.flush();
		if (done()) return;
		await Promise.resolve();
	}
	await controller.flush();
}

function findQueueModel(node: { children(): readonly unknown[]; props(): unknown }): BtwQueueModel | undefined {
	const model = (node.props() as { term?: { model?: BtwQueueModel } }).term?.model;
	if (model) return model;
	for (const child of node.children()) {
		const found = findQueueModel(child as typeof node);
		if (found) return found;
	}
	return undefined;
}

function drawerModel(shell: Shell): BtwQueueModel {
	const handle = shell.overlays.top();
	if (!handle) throw new Error("Expected the side-question drawer");
	const model = findQueueModel(handle.node);
	if (!model) throw new Error("Expected the drawer's model");
	return model;
}

async function withController(
	run: (ctx: QueueTestContext, controller: BtwController, directory: string) => Promise<void>,
): Promise<void> {
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-btw-queue-controller-"));
	const ctx = makeCtx(directory);
	const controller = new BtwController(ctx);
	try {
		await run(ctx, controller, directory);
	} finally {
		await controller.dispose();
		await fs.rm(directory, { recursive: true, force: true });
	}
}

describe("BtwController side-question drawer", () => {
	beforeAll(async () => {
		await Settings.init({ inMemory: true });
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("lists a completed side question and puts its bounded context in the draft on i", async () => {
		await withController(async (ctx, controller) => {
			await controller.start("Which config changed?");
			await settle(controller, () => controller.unreadSideQuestionCount() === 1);
			expect(controller.unreadSideQuestionCount()).toBe(1);

			expect(await controller.start("queue")).toBe(true);
			const model = drawerModel(ctx.shell);
			expect(model.items).toHaveLength(1);
			expect(model.items[0]).toMatchObject({
				question: "Which config changed?",
				answer: "The config changed.",
				unread: true,
				sessionId: ctx.sessionManager.getSessionId(),
			});

			const handle = ctx.shell.overlays.top()!;
			expect(handle.node.handlers.onKey?.(keyEvent("i"))).toBe(true);
			expect(handle.closed).toBe(true);
			expect(ctx.setText).toHaveBeenCalledTimes(1);
			const draft = String(ctx.setText.mock.calls[0]?.[0]);
			expect(draft).toContain("<side-question id=");
			expect(draft).toContain("Which config changed?");
			expect(draft).toContain("The config changed.");
			expect(Buffer.byteLength(draft, "utf8")).toBeLessThanOrEqual(4 * 1024);
			expect(ctx.showStatus).toHaveBeenCalledWith(expect.stringContaining("draft"), { dim: true });
			await settle(controller, () => controller.unreadSideQuestionCount() === 0);
			expect(controller.unreadSideQuestionCount()).toBe(0);

			const saved = await BtwQuestionQueue.open(ctx.sessionManager.getArtifactsDir()!);
			expect(saved.getItems()[0]).toMatchObject({ unread: false, dismissed: false });
		});
	});

	it("dismisses the selected question from the drawer and keeps it dismissed after reload", async () => {
		await withController(async (ctx, controller) => {
			await controller.start("What should I dismiss?");
			await settle(controller, () => controller.unreadSideQuestionCount() === 1);
			await controller.start("queue");
			const handle = ctx.shell.overlays.top()!;
			expect(handle.node.handlers.onKey?.(keyEvent("x"))).toBe(true);
			expect(handle.closed).toBe(false);
			expect(drawerModel(ctx.shell).items).toHaveLength(0);
			await settle(controller, () => controller.unreadSideQuestionCount() === 0);

			const saved = await BtwQuestionQueue.open(ctx.sessionManager.getArtifactsDir()!);
			expect(saved.getVisibleItems()).toHaveLength(0);
			expect(saved.getItems()[0]).toMatchObject({ dismissed: true });

			expect(handle.node.handlers.onKey?.(keyEvent("escape"))).toBe(true);
			expect(handle.closed).toBe(true);
		});
	});

	it("opens a question by id in BTW history and marks it read", async () => {
		await withController(async (ctx, controller) => {
			await controller.start("What should I open?");
			await settle(controller, () => controller.unreadSideQuestionCount() === 1);
			const saved = await BtwQuestionQueue.open(ctx.sessionManager.getArtifactsDir()!);
			const id = saved.getItems()[0]!.id;
			expect(await controller.start(`open ${id}`)).toBe(true);
			expect(historySheet(ctx.shell).model.records.map(record => record.question)).toEqual(["What should I open?"]);
			await settle(controller, () => controller.unreadSideQuestionCount() === 0);
			expect(controller.unreadSideQuestionCount()).toBe(0);
		});
	});

	it("opens and dismisses by id without treating them as side questions", async () => {
		await withController(async (ctx, controller) => {
			await controller.start("Dismiss by id?");
			await settle(controller, () => controller.unreadSideQuestionCount() === 1);
			const saved = await BtwQuestionQueue.open(ctx.sessionManager.getArtifactsDir()!);
			const id = saved.getItems()[0]!.id;
			expect(await controller.start(`dismiss ${id}`)).toBe(true);
			const dismissed = await BtwQuestionQueue.open(ctx.sessionManager.getArtifactsDir()!);
			expect(dismissed.getItems()[0]).toMatchObject({ id, dismissed: true });
			expect(ctx.showStatus).toHaveBeenCalledWith(expect.stringContaining("dismissed"), { dim: true });
		});
	});
});
