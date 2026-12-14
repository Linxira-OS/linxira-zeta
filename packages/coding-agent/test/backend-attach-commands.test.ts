import { describe, expect, it } from "bun:test";
import { backendAttachTodoHudAction } from "../src/backend/attach-commands";

describe("backend-attach TODO HUD routing", () => {
	it("keeps expand and collapse on the client", () => {
		expect(backendAttachTodoHudAction("/todo expand")).toBe("expand");
		expect(backendAttachTodoHudAction("/todo collapse")).toBe("collapse");
		expect(backendAttachTodoHudAction("/todo EXPAND")).toBe("expand");
	});

	it("does not intercept mutations or other commands", () => {
		expect(backendAttachTodoHudAction("/todo done slice 1")).toBeUndefined();
		expect(backendAttachTodoHudAction("/todo append fix it")).toBeUndefined();
		expect(backendAttachTodoHudAction("/todo")).toBeUndefined();
		expect(backendAttachTodoHudAction("/model expand")).toBeUndefined();
	});
});
