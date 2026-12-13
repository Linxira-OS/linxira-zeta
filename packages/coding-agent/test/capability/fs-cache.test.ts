import { describe, expect, it } from "bun:test";
import { TempDir } from "@linxiraos/pi-utils";
import { reset } from "@linxiraos/zeta/capability";
import { readFile } from "@linxiraos/zeta/capability/fs";

describe("capability file cache reset", () => {
	it("re-reads a file after reset, so a long-lived host sees an edit", async () => {
		using dir = TempDir.createSync("@pi-capability-cache-");
		const file = dir.join("rule.md");
		await Bun.write(file, "before");
		expect(await readFile(file)).toBe("before");

		await Bun.write(file, "after");
		expect(await readFile(file)).toBe("before");
		reset();
		expect(await readFile(file)).toBe("after");
	});
});
