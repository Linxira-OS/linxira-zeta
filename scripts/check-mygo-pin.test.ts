import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { checkGoSum, checkMygoPin, parseGoModPin, parseReadmePin, newerUpstreamTags } from "./check-mygo-pin";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const temps: string[] = [];

function tempRoot(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-mygo-pin-"));
	temps.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function writeFixture(
	root: string,
	options: { pin?: string; readmePin?: string; gosumHasGoMod?: boolean; hold?: unknown } = {},
): void {
	const pin = options.pin ?? "v1.0.0-beta.13";
	const readmePin = options.readmePin ?? pin;
	fs.mkdirSync(path.join(root, "terminal/mygo-trial"), { recursive: true });
	fs.writeFileSync(
		path.join(root, "terminal/mygo-trial/go.mod"),
		`module github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial\n\ngo 1.27.3\n\nrequire (\n\tgithub.com/egoist/mygo ${pin}\n\tgolang.org/x/net v0.59.0\n)\n`,
	);
	const sumLines = [`github.com/egoist/mygo ${pin} h1:dm93nt6oGi/tKuE1SwSRmkal+0FlxH2P7eBYuHtCTQA=`];
	if (options.gosumHasGoMod !== false) {
		sumLines.push(`github.com/egoist/mygo ${pin}/go.mod h1:Ix43RZN0SpQ1RvK34nomLe0t/cbZ68/qaPB0TQ0tirA=`);
	}
	fs.writeFileSync(path.join(root, "terminal/mygo-trial/go.sum"), `${sumLines.join("\n")}\n`);
	fs.writeFileSync(
		path.join(root, "terminal/mygo-trial/README.md"),
		`# Zeta Terminal MyGo trial\n\nCurrent MyGo upstream pin: \`${readmePin}\` (Go module \`github.com/egoist/mygo\`).\n`,
	);
	if (options.hold !== undefined) {
		fs.writeFileSync(
			path.join(root, "terminal/mygo-trial/mygo-pin-hold.json"),
			JSON.stringify(options.hold, null, 2),
		);
	}
}

describe("MyGo pin parsing", () => {
	test("reads the pinned module version from go.mod require blocks", () => {
		const gomod = `module example\n\nrequire (\n\tgithub.com/egoist/mygo v1.0.0-beta.13 // pinned\n\tgolang.org/x/net v0.59.0\n)\n`;
		expect(parseGoModPin(gomod)).toBe("v1.0.0-beta.13");
		expect(parseGoModPin("require github.com/egoist/mygo v1.0.0-beta.4\n")).toBe("v1.0.0-beta.4");
		expect(parseGoModPin("module example\n")).toBeUndefined();
	});

	test("requires both module and go.mod sums", () => {
		writeFixture(tempRoot());
		const good =
			"github.com/egoist/mygo v1.0.0-beta.13 h1:abc=\n" + "github.com/egoist/mygo v1.0.0-beta.13/go.mod h1:def=\n";
		expect(checkGoSum(good, "v1.0.0-beta.13")).toEqual([]);
		const missing = checkGoSum("github.com/egoist/mygo v1.0.0-beta.13 h1:abc=\n", "v1.0.0-beta.13");
		expect(missing).toHaveLength(1);
		expect(missing[0]).toContain("/go.mod");
	});

	test("reads the README current pin record", () => {
		expect(parseReadmePin("Current MyGo upstream pin: `v1.0.0-beta.13`\n")).toBe("v1.0.0-beta.13");
		expect(parseReadmePin("Current MyGo upstream pin: v1.0.0-beta.14")).toBe("v1.0.0-beta.14");
		expect(parseReadmePin("no record")).toBeUndefined();
	});
});

describe("MyGo local pin and record checks", () => {
	test("accepts a consistent fixture and the real repository pin", async () => {
		const root = tempRoot();
		writeFixture(root);
		const fixtureReport = await checkMygoPin({ root });
		expect(fixtureReport.ok).toBe(true);
		expect(fixtureReport.pin).toBe("v1.0.0-beta.13");
		expect(fixtureReport.readmePin).toBe("v1.0.0-beta.13");

		const repository = await checkMygoPin({ root: REPO_ROOT });
		expect(repository.problems).toEqual([]);
		expect(repository.ok).toBe(true);
		expect(repository.pin).toBe("v1.0.0-beta.13");
	});

	test("fails on missing sums, README drift, or a missing pin", async () => {
		const root = tempRoot();
		writeFixture(root, { gosumHasGoMod: false, readmePin: "v1.0.0-beta.12" });
		const report = await checkMygoPin({ root });
		expect(report.ok).toBe(false);
		expect(report.problems.some(problem => problem.includes("/go.mod"))).toBe(true);
		expect(report.problems.some(problem => problem.includes("!= go.mod pin"))).toBe(true);

		fs.rmSync(path.join(root, "terminal/mygo-trial/README.md"));
		const missingREADME = await checkMygoPin({ root });
		expect(missingREADME.ok).toBe(false);
		expect(missingREADME.problems.some(problem => problem.includes("README.md: unreadable"))).toBe(true);
	});
});

describe("MyGo upstream refresh preflight (REQ-245)", () => {
	test("orders prerelease tags newer than the pin", () => {
		expect(newerUpstreamTags("v1.0.0-beta.13", ["v1.0.0-beta.12", "v1.0.0-beta.13"])).toEqual([]);
		expect(
			newerUpstreamTags("v1.0.0-beta.13", [
				"v1.0.0-beta.9",
				"v1.0.0-beta.14",
				"v1.0.0-beta.13",
				"not-a-tag",
				"v1.0.0-beta.15",
			]),
		).toEqual(["v1.0.0-beta.15", "v1.0.0-beta.14"]);
	});

	test("flags a newer upstream release unless a matching hold is recorded", async () => {
		const root = tempRoot();
		writeFixture(root);
		const newer = await checkMygoPin({ root, upstreamTags: ["v1.0.0-beta.13", "v1.0.0-beta.14"] });
		expect(newer.ok).toBe(false);
		expect(newer.latest).toBe("v1.0.0-beta.14");
		expect(newer.problems.some(problem => problem.includes("newer MyGo release v1.0.0-beta.14 exists"))).toBe(true);

		const holdRoot = tempRoot();
		writeFixture(holdRoot, {
			hold: { pinned: "v1.0.0-beta.13", newer: "v1.0.0-beta.14", reason: "beta.14 needs a platform API decision" },
		});
		const held = await checkMygoPin({ root: holdRoot, upstreamTags: ["v1.0.0-beta.14"] });
		expect(held.ok).toBe(true);
		expect(held.hold?.newer).toBe("v1.0.0-beta.14");

		const staleHold = await checkMygoPin({
			root: holdRoot,
			upstreamTags: ["v1.0.0-beta.14", "v1.0.0-beta.15"],
		});
		expect(staleHold.ok).toBe(false);
		expect(staleHold.latest).toBe("v1.0.0-beta.15");
	});

	test("passes when upstream has no newer release and reports fetch failures", async () => {
		const root = tempRoot();
		writeFixture(root);
		const current = await checkMygoPin({ root, upstreamTags: ["v1.0.0-beta.13", "v1.0.0-beta.12"] });
		expect(current.ok).toBe(true);
		expect(current.latest).toBeUndefined();

		const failed = await checkMygoPin({
			root,
			fetchTags: async () => {
				throw new Error("offline");
			},
		});
		expect(failed.ok).toBe(false);
		expect(failed.problems.some(problem => problem.includes("offline"))).toBe(true);
	});
});
