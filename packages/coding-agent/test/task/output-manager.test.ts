import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentOutputManager, PINNED_HUD_TOGGLE_ID } from "@linxiraos/zeta/task/output-manager";
import { TempDir } from "@linxiraos/pi-utils";

// Contract: subagent output ids are the requested name, used verbatim the first
// time and suffixed (`-2`, `-3`, …) only when the same name recurs. A parent
// prefix nests ids under it. On resume the manager scans existing output and
// child-session files so it never reuses a name that would clobber prior state.

describe("AgentOutputManager", () => {
	it("uses the requested name verbatim and suffixes only on repeat", async () => {
		const mgr = new AgentOutputManager(() => null);

		expect(await mgr.allocate("Anna")).toBe("Anna");
		expect(await mgr.allocate("Anna")).toBe("Anna-2");
		expect(await mgr.allocate("Anna")).toBe("Anna-3");
		// A distinct name is untouched — no prefix, no suffix.
		expect(await mgr.allocate("Bob")).toBe("Bob");
	});

	it("reserves numeric names for PIDs only when cross-instance messaging is enabled", async () => {
		using tmp = TempDir.createSync("@omp-output-manager-");
		await Bun.write(path.join(tmp.path(), "Agent123.md"), "prior output");
		const local = new AgentOutputManager(() => tmp.path(), {
			settings: Settings.isolated({ "task.crossInstance": false }),
		});
		const sharing = new AgentOutputManager(() => tmp.path(), {
			settings: Settings.isolated({ "task.crossInstance": true }),
		});

		expect(await local.allocate("123")).toBe("123");
		expect(await sharing.allocate("123")).toBe("Agent123-2");
	});

	it("nests ids under a parent prefix and still suffixes repeats", async () => {
		const mgr = new AgentOutputManager(() => null, { parentPrefix: "Anna" });

		expect(await mgr.allocate("Bob")).toBe("Anna.Bob");
		expect(await mgr.allocate("Bob")).toBe("Anna.Bob-2");
		expect(await mgr.allocate("Carol")).toBe("Anna.Carol");
	});

	it("scans existing output files so a resume never clobbers prior outputs", async () => {
		using tmp = TempDir.createSync("@omp-output-manager-");
		const dir = tmp.path();
		await Bun.write(path.join(dir, "Anna.md"), "prior");
		await Bun.write(path.join(dir, "Anna-2.md"), "prior");
		await Bun.write(path.join(dir, "Bob.jsonl"), "persisted child session");
		// Unrelated tool artifacts (numeric `.log` ids) must not be mistaken for names.
		await Bun.write(path.join(dir, "7.bash.log"), "noise");

		const mgr = new AgentOutputManager(() => dir);

		expect(await mgr.allocate("Anna")).toBe("Anna-3");
		// A child JSONL without a result markdown still reserves its worker id.
		expect(await mgr.allocate("Bob")).toBe("Bob-2");
	});

	it("reserves existing directories and case-fold collisions on disk", async () => {
		using tmp = TempDir.createSync("@omp-output-manager-");
		const dir = tmp.path();
		await fs.mkdir(path.join(dir, "local"));
		await fs.mkdir(path.join(dir, "Planning"));
		await Bun.write(path.join(dir, "Report.md"), "prior");
		await Bun.write(path.join(dir, "Iris.JSONL"), "prior child transcript");

		const mgr = new AgentOutputManager(() => dir);

		// `local/` is the session's local:// root, never an output id to reuse.
		expect(await mgr.allocate("local")).toBe("local-2");
		// Directory stems are reserved case-insensitively, like file stems.
		expect(await mgr.allocate("PLANNING")).toBe("PLANNING-2");
		expect(await mgr.allocate("report")).toBe("report-2");
		expect(await mgr.allocate("iris")).toBe("iris-2");
	});

	it("numbers reserved folders and Windows device names", async () => {
		const allocateFresh = (id: string) => new AgentOutputManager(() => null).allocate(id);

		expect(await allocateFresh("local")).toBe("local-2");
		expect(await allocateFresh("mcp")).toBe("mcp-2");
		expect(await allocateFresh("CON")).toBe("CON-2");
		expect(await allocateFresh("nul")).toBe("nul-2");
		expect(await allocateFresh("COM1")).toBe("COM1-2");
		expect(await allocateFresh("LPT9")).toBe("LPT9-2");
		// Windows resolves `NUL.txt` to the NUL device, so the suffix goes before
		// the extension; `NUL.txt-2` would still be the device.
		expect(await allocateFresh("Nul.txt")).toBe("Nul-2.txt");
		// Names that merely contain a reserved stem are untouched.
		expect(await allocateFresh("console")).toBe("console");
		expect(await allocateFresh("local-notes")).toBe("local-notes");
	});

	it("suffixes case variants of the same id", async () => {
		const mgr = new AgentOutputManager(() => null);

		expect(await mgr.allocate("Anna")).toBe("Anna");
		expect(await mgr.allocate("anna")).toBe("anna-2");
	});

	it("awaits one disk scan before concurrent allocations", async () => {
		using tmp = TempDir.createSync("@omp-output-manager-");
		const dir = tmp.path();
		await Bun.write(path.join(dir, "Anna.jsonl"), "persisted child session");
		const mgr = new AgentOutputManager(() => dir);

		expect(await Promise.all([mgr.allocate("Anna"), mgr.allocate("Anna")])).toEqual(["Anna-2", "Anna-3"]);
	});

	it("only counts files within its own prefix scope on resume", async () => {
		using tmp = TempDir.createSync("@omp-output-manager-");
		const dir = tmp.path();
		await Bun.write(path.join(dir, "Anna.Bob.md"), "child");
		await Bun.write(path.join(dir, "Anna.Bob.Carol.md"), "grandchild");
		// A different parent's child must be ignored by Anna's manager.
		await Bun.write(path.join(dir, "Other.Bob.md"), "elsewhere");

		const mgr = new AgentOutputManager(() => dir, { parentPrefix: "Anna" });

		expect(await mgr.allocate("Bob")).toBe("Anna.Bob-2");
		expect(await mgr.allocate("Dave")).toBe("Anna.Dave");
	});

	it("reserves lifecycle-known ids that no longer have files on disk", async () => {
		const mgr = new AgentOutputManager(() => null);
		await mgr.reserve(["Gone", "Other"]);

		expect(await mgr.allocate("Gone")).toBe("Gone-2");
		expect(await mgr.allocate("Fresh")).toBe("Fresh");
	});

	it("reserves the advisor transcript stem so a task can't clobber __advisor.jsonl", async () => {
		const mgr = new AgentOutputManager(() => null);
		// A subagent allocated `__advisor` would write `__advisor.jsonl`, colliding with
		// the advisor transcript in the same artifacts dir; the stem is pre-reserved.
		expect(await mgr.allocate("__advisor")).toBe("__advisor-2");
		// Unrelated names sharing the prefix are unaffected.
		expect(await mgr.allocate("__advisor-notes")).toBe("__advisor-notes");
	});

	it("reserves the pinned-HUD toggle sentinel so a task can't collide with it", async () => {
		const mgr = new AgentOutputManager(() => null);
		// A subagent allocated the sentinel id would be indistinguishable from
		// the jump-list expander row in click routing; it bumps to a suffix.
		expect(await mgr.allocate(PINNED_HUD_TOGGLE_ID)).toBe(`${PINNED_HUD_TOGGLE_ID}-2`);
		// Unrelated names sharing the prefix are unaffected.
		expect(await mgr.allocate("@omp:other")).toBe("@omp:other");
	});

	it("sanitizes traversal, separators, and dotted identity segments at the allocation boundary", async () => {
		using tmp = TempDir.createSync("@omp-output-manager-safe-");
		const dir = tmp.path();
		const mgr = new AgentOutputManager(() => dir);

		const traversal = await mgr.allocate("..\\..\\escape");
		const nested = await mgr.allocate("x/y");
		const dotted = await mgr.allocate("evil.name");
		// Windows device names retain their suffix-before-extension handling.
		const device = await mgr.allocate("NUL.txt");
		expect(traversal).toBe("escape");
		expect(nested).toBe("xy");
		expect(dotted).toBe("evilname");
		expect(device).toBe("NUL-2.txt");

		for (const id of [traversal, nested, dotted, device]) {
			const artifact = path.resolve(dir, `${id}.md`);
			expect(path.dirname(artifact)).toBe(path.resolve(dir));
		}
		await expect(mgr.allocate("")).rejects.toThrow(/agent id/i);
		await expect(mgr.allocate("..")).rejects.toThrow(/agent id/i);
		await expect(mgr.allocate(".")).rejects.toThrow(/agent id/i);
	});

	it("sanitizes a parent prefix so nested ids cannot escape the artifacts directory", async () => {
		const nested = new AgentOutputManager(() => null, { parentPrefix: "Anna.Bob" });
		expect(await nested.allocate("Carol")).toBe("Anna.Bob.Carol");
		expect(() => new AgentOutputManager(() => null, { parentPrefix: "../.." })).toThrow("parent prefix");
		const cleaned = new AgentOutputManager(() => null, { parentPrefix: "..\\Anna" });
		expect(await cleaned.allocate("Bob")).toBe("Anna.Bob");
	});
});
