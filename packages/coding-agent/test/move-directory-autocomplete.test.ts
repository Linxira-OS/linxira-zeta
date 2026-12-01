import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { buildDirectoryArgumentCompletions } from "@linxiraos/zeta/slash-commands/builtin-completions";
import { getProjectDir, removeWithRetries, setProjectDir } from "@linxiraos/pi-utils";

const originalProjectDir = getProjectDir();

describe("/move directory autocomplete", () => {
	let root = "";
	let projectDir = "";
	// Isolate the cwd listing from the user's on-disk pins and volume roots.
	const complete = buildDirectoryArgumentCompletions({ pins: [], roots: [] });
	const values = async (prefix: string) => (await complete(prefix))?.map(item => item.value) ?? null;
	const absolute = (value: string) => {
		const normalized = path.normalize(value).replaceAll("\\", "/");
		return normalized.endsWith("/") ? normalized : `${normalized}/`;
	};

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-move-autocomplete-"));
		projectDir = path.join(root, "project");
		await fs.mkdir(path.join(projectDir, "alpha"), { recursive: true });
		await fs.mkdir(path.join(projectDir, "beta"));
		await fs.mkdir(path.join(root, "sibling"));
		setProjectDir(projectDir);
	});

	afterEach(async () => {
		setProjectDir(originalProjectDir);
		await removeWithRetries(root);
	});

	test("an empty prefix lists pins, roots, then the cwd's folders", async () => {
		const pinned = path.join(root, "pinned");
		await fs.mkdir(pinned);
		const withStores = buildDirectoryArgumentCompletions({ pins: [pinned], roots: [root] });
		const suggestions = (await withStores(""))?.map(item => item.value) ?? [];
		expect(suggestions[0]).toBe(absolute(pinned));
		expect(suggestions[1]).toBe(absolute(root));
		expect(suggestions).toContain("alpha/");
		expect(suggestions).toContain("beta/");
	});

	test("a rooted prefix also offers matching pins and roots", async () => {
		const pinned = path.join(root, "pinned");
		await fs.mkdir(pinned);
		const withStores = buildDirectoryArgumentCompletions({ pins: [pinned], roots: [root] });
		const suggestions = (await withStores(absolute(root)))?.map(item => item.value) ?? [];
		expect(suggestions).toContain(absolute(root));
		expect(suggestions).toContain(absolute(pinned));
	});

	test("a filesystem root keeps exactly one trailing slash", async () => {
		const filesystemRoot = path.parse(root).root;
		const withRoot = buildDirectoryArgumentCompletions({ pins: [], roots: [filesystemRoot] });
		const suggestions = (await withRoot(""))?.map(item => item.value) ?? [];
		expect(suggestions[0]).toBe(absolute(filesystemRoot));
		if (process.platform !== "win32") expect(suggestions[0]).toBe("/");
	});

	test("a directory named without a trailing separator completes the separator, not its first child", async () => {
		expect(await values("..")).toEqual(["../"]);
		expect(await values(".")).toEqual(["./"]);
		expect(await values("~")).toEqual(["~/"]);
		expect(await values("alpha/..")).toEqual(["alpha/../"]);
	});

	test("a trailing separator lists the directory's children", async () => {
		expect(await values("../")).toEqual(["./", "../sibling/"]);
		expect(await values("")).toEqual(["alpha/", "beta/"]);
	});

	test("absolute prefixes stay absolute", async () => {
		const absolute = `${root.replaceAll("\\", "/")}/`;
		expect(await values(`${absolute}sib`)).toEqual([`${absolute}sibling/`]);
		expect(await values(absolute)).toEqual([`${absolute}project/`, `${absolute}sibling/`]);
	});

	test.if(process.platform === "win32")("a trailing backslash lists children on Windows", async () => {
		const absolute = root.replaceAll("\\", "/");
		expect(await values(`${root}\\`)).toEqual([`${absolute}/project/`, `${absolute}/sibling/`]);
	});
});
