import { describe, expect, it } from "bun:test";
import type {
	ExtensionFormDialogResult,
	ExtensionFormDismissal,
	ExtensionUIDialogOptions,
} from "../../src/extensibility/extensions/types";
import { elicitHandler, type MCPElicitContext } from "../../src/mcp/elicitation";
import type { MCPElicitRequest, MCPElicitResult } from "../../src/mcp/protocol";
import { defaultFormData, type HtmlFormData, textValue } from "../../src/tools/html-form/data";
import { type ChoiceField, parseHtmlForm } from "../../src/tools/html-form/parse";

type Answer = ExtensionFormDialogResult | ExtensionFormDismissal;
type Dialog = (html: string, options?: ExtensionUIDialogOptions) => Promise<Answer>;

/** Fills the form as a host would: its defaults with `answers` typed over them. */
function filled(html: string, answers: Record<string, string | string[]>): HtmlFormData {
	const form = parseHtmlForm(html);
	const data = defaultFormData(form);
	for (const field of form.fields) {
		const answer = answers[field.name];
		if (answer !== undefined) data[field.name] = field.kind === "text" ? textValue(field, String(answer)) : answer;
	}
	return data;
}

/** A declinable host answering each opened form in turn; records every form shown. */
function host(...answers: ((html: string) => Answer)[]): { dialog: Dialog; forms: string[] } {
	const forms: string[] = [];
	return {
		forms,
		dialog: async (html, options) => {
			forms.push(html);
			const answer = answers[forms.length - 1];
			if (!answer) throw new Error(`unexpected form #${forms.length}`);
			options?.signal?.throwIfAborted();
			return answer(html);
		},
	};
}

function ask(
	request: MCPElicitRequest,
	ui: MCPElicitContext["ui"],
	extra: Pick<MCPElicitContext, "toolCall"> = {},
	signal?: AbortSignal,
): Promise<MCPElicitResult> {
	const handler = elicitHandler({ hasUI: true, ui, ...extra });
	if (!handler) throw new Error("expected an elicitation handler");
	return handler("deploy-server", request, signal);
}

const request = (properties: MCPElicitRequest["requestedSchema"]["properties"], required?: string[]) =>
	({
		message: "Deploy?",
		requestedSchema: { type: "object", properties, ...(required ? { required } : {}) },
	}) as MCPElicitRequest;

const APPROVAL = request({ approve: { type: "boolean" } }, ["approve"]);

describe("MCP elicitation through the session UI", () => {
	it("types each answer as the schema declares and offers choices only as the schema's values", async () => {
		const { dialog, forms } = host(html => ({
			data: filled(html, {
				name: "v2",
				replicas: "3",
				ratio: "0.5",
				notify: "true",
				env: "prod",
				regions: ["us", "ap"],
			}),
		}));
		const result = await ask(
			request(
				{
					name: { type: "string" },
					replicas: { type: "integer", minimum: 1 },
					ratio: { type: "number" },
					notify: { type: "boolean" },
					env: { type: "string", oneOf: [{ const: "stg" }, { const: "prod", title: "Production" }] },
					regions: { type: "array", items: { enum: ["us", "eu", "ap"] } },
					nickname: { type: "string" },
				},
				["name", "env"],
			),
			{ declinableFormDialog: dialog },
		);

		expect(result).toEqual({
			action: "accept",
			content: { name: "v2", replicas: 3, ratio: 0.5, notify: true, env: "prod", regions: ["us", "ap"] },
		});
		// A required choice opens on an empty "no answer yet" option: submitting untouched never picks for the user.
		const env = parseHtmlForm(forms[0]!).fields.find(field => field.name === "env") as ChoiceField;
		expect(env.options.map(option => option.value)).toEqual(["", "stg", "prod"]);
	});

	it("answers a field named __proto__ as an ordinary key", async () => {
		const { dialog } = host(html => ({ data: filled(html, { ["__proto__"]: "yes" }) }));
		const result = await ask(request({ ["__proto__"]: { type: "string" } }), { declinableFormDialog: dialog });
		expect(result.action).toBe("accept");
		expect(Object.hasOwn(result.action === "accept" ? result.content : {}, "__proto__")).toBe(true);
		expect(
			Object.getOwnPropertyDescriptor(result.action === "accept" ? result.content : {}, "__proto__")?.value,
		).toBe("yes");
	});

	it("reopens on a missing required answer, stating the problem and keeping the draft", async () => {
		const { dialog, forms } = host(
			() => ({ data: {} }),
			html => ({ data: filled(html, { approve: "true" }) }),
		);
		const result = await ask(APPROVAL, { declinableFormDialog: dialog });

		expect(forms[1]).toContain("Please fix:</strong> approve: Required");
		expect(result).toEqual({ action: "accept", content: { approve: true } });
	});

	it.each([
		{ name: "Decline", ui: "declinableFormDialog", answer: "decline", action: "decline" },
		{ name: "Cancel", ui: "declinableFormDialog", answer: "cancel", action: "cancel" },
		{ name: "a form closed on a host that cannot tell", ui: "formDialog", answer: undefined, action: "cancel" },
		{
			name: "a timed-out form",
			ui: "formDialog",
			answer: { data: { approve: "true" }, timedOut: true },
			action: "cancel",
		},
	] as const)("answers $action for $name", async ({ ui, answer, action }) => {
		expect(await ask(APPROVAL, { [ui]: async () => answer } as MCPElicitContext["ui"])).toEqual({ action });
	});

	it("closes the form as cancel when the user sends a message, and rejects when the call is aborted", async () => {
		const hanging: Dialog = (_html, options) => {
			const { promise, reject } = Promise.withResolvers<never>();
			options?.signal?.addEventListener("abort", () => reject(new DOMException("closed", "AbortError")));
			return promise;
		};
		const steering = new AbortController();
		queueMicrotask(() => steering.abort("user"));
		expect(
			await ask(APPROVAL, { declinableFormDialog: hanging }, { toolCall: { steeringSignal: steering.signal } }),
		).toEqual({ action: "cancel" });

		const call = new AbortController();
		queueMicrotask(() => call.abort(new Error("stopped")));
		await expect(ask(APPROVAL, { declinableFormDialog: hanging }, {}, call.signal)).rejects.toThrow("stopped");
	});

	it("gives no handler to a context that cannot show a form, so the request declares no elicitation", () => {
		const formDialog = async () => undefined;
		expect(elicitHandler({ hasUI: false, ui: { formDialog } })).toBeUndefined();
		expect(elicitHandler({ hasUI: true, ui: {} })).toBeUndefined();
	});
});
