/**
 * `@agent` addressing: a leading agent mention parses as an address, shows the composer's
 * addressee chip, routes submit to that agent without moving the view, reports unknown or
 * duplicate names, clears on Esc, and leaves a `zeta.fleet.sent` transcript row.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { ImageContent } from "@linxiraos/pi-ai";
import { isUiNode, type JSXNode, type UiNode } from "@linxiraos/pi-tui";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InputController } from "@linxiraos/zeta/modes/controllers/input-controller";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";
import type { AddresseeResolution } from "../../src/ui/composer/address";
import { addressTo, draftAddress } from "../../src/ui/composer/address";
import { Composer } from "../../src/ui/composer/composer";
import { FleetSent } from "../../src/ui/fleet/thread";

function nodes(value: JSXNode): UiNode[] {
	if (value === undefined || value === null || typeof value === "boolean" || value === "") return [];
	if (Array.isArray(value)) return value.flatMap(item => nodes(item as JSXNode));
	if (typeof value === "function") return nodes(value());
	if (!isUiNode(value)) return [];
	return [value, ...value.children().flatMap(child => nodes(child))];
}

function byRole(value: JSXNode, role: string): UiNode[] {
	return nodes(value).filter(node => node.props().role === role);
}

function textOf(node: UiNode): string {
	const props = node.props() as Readonly<Record<string, unknown>>;
	if (typeof props.text === "string") return props.text;
	const spans = props.spans;
	return Array.isArray(spans)
		? spans.map(span => (typeof span === "object" && span !== null && "t" in span ? String(span.t) : "")).join("")
		: "";
}

function createContext(resolution: AddresseeResolution = { ok: true, id: "UxDialogs" }) {
	const sendToAgent = vi.fn(async (_id: string, _text: string, _images?: readonly ImageContent[]) => {});
	const prompt = vi.fn(async () => true);
	const resolveAddressee = vi.fn(() => resolution);
	const ctx = {
		composer: new Composer(),
		session: {
			isStreaming: false,
			isCompacting: false,
			extensionRunner: undefined,
			messages: [],
			prompt,
		},
		viewSession: { isStreaming: false, prompt },
		focusedAgentId: undefined,
		approvalOwnsComposer: false,
		isBtwFocused: false,
		resolveAddressee,
		sendToAgent,
		showWarning: vi.fn(),
		showError: vi.fn(),
		sessionManager: { getSessionId: () => "s", putBlob: vi.fn() },
		locallySubmittedUserSignatures: new Set<string>(),
	} as unknown as InteractiveModeContext;
	return { ctx, sendToAgent, prompt, resolveAddressee };
}

beforeEach(async () => {
	await Settings.init({ inMemory: true });
});

afterEach(() => {
	vi.restoreAllMocks();
	resetSettingsForTest();
});

describe("draft address", () => {
	it("reads a leading local agent mention and rewrites the address in place", () => {
		expect(draftAddress("agent://UxDialogs tighten the radius")).toEqual({ id: "UxDialogs", bodyFrom: 18 });
		expect(draftAddress("  agent://UxDialogs")).toEqual({ id: "UxDialogs", bodyFrom: 19 });
		expect(draftAddress("ask agent://UxDialogs")).toBeUndefined();
		expect(draftAddress("agent://4242/Worker hi")).toBeUndefined();
		expect(draftAddress("agent://all hi")).toBeUndefined();
		expect(addressTo("agent://UxMenus fix it", "UxDialogs")).toBe("agent://UxDialogs fix it");
		expect(addressTo("  fix it", "UxDialogs")).toBe("agent://UxDialogs fix it");
	});
});

describe("composer addressee", () => {
	it("shows the addressed agent's id and state, resolves a display-name id, and clears it", () => {
		const composer = new Composer();
		composer.setAddressee(id =>
			id === "UxDialogs" || id === "uxdialogs"
				? { id: "UxDialogs", status: "running", doing: "running · Edit dialog.css" }
				: undefined,
		);
		composer.setText("agent://UxDialogs tighten the radius");
		expect(composer.address()).toMatchObject({ id: "UxDialogs", status: "running", bodyFrom: 18 });
		const part = byRole(composer.node, "zeta.composer.to")[0]!;
		expect(part.props()).toMatchObject({ ref: "UxDialogs", status: "running" });
		expect(byRole(composer.node, "zeta.composer.to.name").map(textOf)).toEqual(["UxDialogs"]);
		expect(byRole(composer.node, "zeta.composer.to.doing").map(textOf)).toEqual(["running · Edit dialog.css"]);

		composer.setText("agent://uxdialogs tighten the radius");
		expect(composer.address()).toMatchObject({ id: "UxDialogs" });

		composer.setText("agent://UxDialogs tighten the radius");
		expect(composer.clearAddress()).toBe(true);
		expect(composer.expandedText()).toBe("tighten the radius");
		expect(composer.clearAddress()).toBe(false);

		composer.setText("agent://Nobody hi");
		expect(composer.address()).toBeUndefined();
		expect(byRole(composer.node, "zeta.composer.to")).toHaveLength(0);
	});

	it("clears the address from its Main button, keeping the message", () => {
		const composer = new Composer();
		composer.setAddressee(() => ({ status: "done", doing: "" }));
		composer.setText("agent://UxDialogs tighten the radius");
		expect(byRole(composer.node, "zeta.composer.to")).toHaveLength(1);
		composer.node.handlers.onAction?.("composer.to.clear", {
			type: "action",
			key: "",
			act: "composer.to.clear",
			mods: [],
		});
		expect(composer.expandedText()).toBe("tighten the radius");
	});
});

describe("addressed submit", () => {
	it("sends to the addressed agent without prompting the viewed session", async () => {
		const { ctx, sendToAgent, prompt } = createContext();
		const controller = new InputController(ctx);
		controller.setupEditorSubmitHandler();

		ctx.composer.onSubmit?.("agent://UxDialogs tighten the radius");
		await controller.waitForSubmissionDispatches();

		expect(sendToAgent).toHaveBeenCalledWith("UxDialogs", "tighten the radius", undefined);
		expect(prompt).not.toHaveBeenCalled();
	});

	it("keeps a bare address for the message to come, sending nothing", async () => {
		const { ctx, sendToAgent } = createContext();
		const controller = new InputController(ctx);
		controller.setupEditorSubmitHandler();

		ctx.composer.onSubmit?.("agent://UxDialogs ");
		await controller.waitForSubmissionDispatches();

		expect(sendToAgent).not.toHaveBeenCalled();
		expect(ctx.composer.expandedText()).toBe("agent://UxDialogs ");
	});

	it("reports an unknown name and keeps the draft instead of falling back", async () => {
		const { ctx, sendToAgent, prompt } = createContext({ ok: false, reason: "unknown", ids: [] });
		const controller = new InputController(ctx);
		controller.setupEditorSubmitHandler();

		ctx.composer.onSubmit?.("agent://Nobody hi");
		await controller.waitForSubmissionDispatches();

		expect(sendToAgent).not.toHaveBeenCalled();
		expect(prompt).not.toHaveBeenCalled();
		expect(ctx.showWarning).toHaveBeenCalledWith(expect.stringContaining('No agent named "Nobody"'));
		expect(ctx.composer.expandedText()).toBe("agent://Nobody hi");
	});

	it("reports a duplicate name with the ids it matched, keeping the draft", async () => {
		const { ctx, sendToAgent, prompt } = createContext({
			ok: false,
			reason: "duplicate",
			ids: ["UxDialogs", "UxDialogs-2"],
		});
		const controller = new InputController(ctx);
		controller.setupEditorSubmitHandler();

		ctx.composer.onSubmit?.("agent://UxDialogs hi");
		await controller.waitForSubmissionDispatches();

		expect(sendToAgent).not.toHaveBeenCalled();
		expect(prompt).not.toHaveBeenCalled();
		expect(ctx.showWarning).toHaveBeenCalledWith(expect.stringContaining("UxDialogs, UxDialogs-2"));
		expect(ctx.composer.expandedText()).toBe("agent://UxDialogs hi");
	});

	it("reports two leading mentions instead of sending to either", async () => {
		const { ctx, sendToAgent, resolveAddressee } = createContext();
		const controller = new InputController(ctx);
		controller.setupEditorSubmitHandler();

		ctx.composer.onSubmit?.("agent://UxDialogs agent://UxMenus hi");
		await controller.waitForSubmissionDispatches();

		expect(resolveAddressee).not.toHaveBeenCalled();
		expect(sendToAgent).not.toHaveBeenCalled();
		expect(ctx.showWarning).toHaveBeenCalledWith(expect.stringContaining("Address one agent at a time"));
	});
});

describe("sent row", () => {
	it("draws the addressed agent and message as a transcript row", () => {
		const row = FleetSent({ details: { fleetId: "sent:1", ref: "UxDialogs", text: "tighten the radius" } });
		const sent = byRole(row, "zeta.fleet.sent")[0]!;
		expect(sent.props()).toMatchObject({ ref: "UxDialogs" });
		expect(byRole(row, "zeta.fleet.sent.to").map(textOf)).toEqual(["You → UxDialogs:"]);
		expect(nodes(row).map(textOf)).toContain("tighten the radius");
	});
});
