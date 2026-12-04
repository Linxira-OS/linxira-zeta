import { describe, expect, it } from "bun:test";
import { BUILTIN_LIFECYCLE_SLASH_COMMANDS } from "../../src/slash-commands/builtin-lifecycle";

const deleteCommand = BUILTIN_LIFECYCLE_SLASH_COMMANDS.find(command => command.name === "delete")!;

function runtime() {
	const calls: (boolean | undefined)[] = [];
	const errors: string[] = [];
	return {
		calls,
		errors,
		value: {
			ctx: {
				composer: { setText: () => {} },
				sessionManager: { getSessionName: () => "Alpha", getSessionId: () => "session-1" },
				showError: (message: string) => errors.push(message),
				handleDeleteCommand: async (confirmed?: boolean) => {
					calls.push(confirmed);
				},
			},
		},
	};
}

describe("/delete safety", () => {
	it("does not delete without the explicit yes argument", async () => {
		const fake = runtime();
		await deleteCommand.handleTui!({ name: "delete", args: "", text: "/delete" } as never, fake.value as never);
		expect(fake.calls).toEqual([]);
		expect(fake.errors[0]).toContain("/delete yes");
		expect(fake.errors[0]).toContain("Nothing was deleted");
	});

	it("passes the explicit confirmation through only for /delete yes", async () => {
		const fake = runtime();
		await deleteCommand.handleTui!(
			{ name: "delete", args: "yes", text: "/delete yes" } as never,
			fake.value as never,
		);
		expect(fake.calls).toEqual([true]);
		expect(fake.errors).toEqual([]);
	});
});
