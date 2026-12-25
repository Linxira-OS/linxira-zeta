import { describe, expect, it } from "bun:test";
import { BUILTIN_LIFECYCLE_SLASH_COMMANDS } from "../../src/slash-commands/builtin-lifecycle";

const deleteCommand = BUILTIN_LIFECYCLE_SLASH_COMMANDS.find(command => command.name === "delete")!;

function runtime() {
	const calls: Array<{ confirmed: boolean | undefined; purgeUsage: boolean | undefined }> = [];
	const errors: string[] = [];
	return {
		calls,
		errors,
		value: {
			ctx: {
				composer: { setText: () => {} },
				sessionManager: { getSessionName: () => "Alpha", getSessionId: () => "session-1" },
				showError: (message: string) => errors.push(message),
				handleDeleteCommand: async (confirmed?: boolean, options?: { purgeUsage?: boolean }) => {
					calls.push({ confirmed, purgeUsage: options?.purgeUsage });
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
		expect(fake.errors[0]).toContain("--purge");
		expect(fake.errors[0]).toContain("Nothing was deleted");
	});

	it("passes the explicit confirmation through only for /delete yes and keeps usage", async () => {
		const fake = runtime();
		await deleteCommand.handleTui!(
			{ name: "delete", args: "yes", text: "/delete yes" } as never,
			fake.value as never,
		);
		expect(fake.calls).toEqual([{ confirmed: true, purgeUsage: false }]);
		expect(fake.errors).toEqual([]);
	});

	it("requires yes for the advanced full erase and says what it erases", async () => {
		const fake = runtime();
		await deleteCommand.handleTui!(
			{ name: "delete", args: "--purge", text: "/delete --purge" } as never,
			fake.value as never,
		);
		expect(fake.calls).toEqual([]);
		expect(fake.errors[0]).toContain("/delete --purge yes");
		expect(fake.errors[0]).toContain("erase its recorded usage");
		expect(fake.errors[0]).toContain("Nothing was deleted");
	});

	it("passes purgeUsage only for the explicit --purge confirmation", async () => {
		const fake = runtime();
		await deleteCommand.handleTui!(
			{ name: "delete", args: "--purge yes", text: "/delete --purge yes" } as never,
			fake.value as never,
		);
		expect(fake.calls).toEqual([{ confirmed: true, purgeUsage: true }]);
		expect(fake.errors).toEqual([]);

		const reordered = runtime();
		await deleteCommand.handleTui!(
			{ name: "delete", args: "yes --purge", text: "/delete yes --purge" } as never,
			reordered.value as never,
		);
		expect(reordered.calls).toEqual([{ confirmed: true, purgeUsage: true }]);
	});

	it("rejects unknown arguments without deleting", async () => {
		const fake = runtime();
		await deleteCommand.handleTui!(
			{ name: "delete", args: "--purge yes --now", text: "/delete --purge yes --now" } as never,
			fake.value as never,
		);
		expect(fake.calls).toEqual([]);
		expect(fake.errors[0]).toContain("Unknown option: --now");
		expect(fake.errors[0]).toContain("Nothing was deleted");
	});

	it("never uses compaction terminology in the delete copy", async () => {
		const fake = runtime();
		for (const args of ["", "--purge", "--purge yes --now"]) {
			await deleteCommand.handleTui!(
				{ name: "delete", args, text: `/delete ${args}` } as never,
				fake.value as never,
			);
		}
		expect(fake.errors.join("\n")).not.toContain("压缩");
		expect(fake.errors.join("\n").toLowerCase()).not.toContain("compact");
	});
});
