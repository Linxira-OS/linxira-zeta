import { describe, expect, test } from "bun:test";
import { createDirectoryPickerSource } from "../../src/modes/directory-picker-source";
import {
	buildDirectoryPickerRows,
	DirectoryPickerModel,
	type DirectoryPickerListing,
	type DirectoryPickerSource,
} from "../../src/modes/view-model/overlays/directory-picker";

describe("directory picker quick locations", () => {
	test("Windows includes drives, home, AppData, Desktop and recent projects", () => {
		const existing = new Set([
			"C:\\",
			"D:\\",
			"C:\\Users\\me",
			"C:\\Users\\me\\AppData\\Roaming",
			"C:\\Users\\me\\AppData\\Local",
			"C:\\Users\\me\\Desktop",
			"C:\\work\\repo",
		]);
		const source = createDirectoryPickerSource({
			platform: "win32",
			home: "C:\\Users\\me",
			env: {
				APPDATA: "C:\\Users\\me\\AppData\\Roaming",
				LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local",
				USERPROFILE: "C:\\Users\\me",
			},
			drives: [
				{ name: "C:", path: "C:\\", kind: "fixed", label: "Windows" },
				{ name: "D:", path: "D:\\", kind: "removable" },
			],
			mounts: [],
			recentProjects: ["C:\\work\\repo"],
			isDirectory: directory => existing.has(directory),
		});
		const listing = source.list(null);
		const quickPaths = listing.quick.map(entry => entry.path);
		expect(quickPaths).toEqual(
			expect.arrayContaining([
				"C:\\",
				"D:\\",
				"C:\\Users\\me",
				"C:\\Users\\me\\AppData\\Roaming",
				"C:\\Users\\me\\AppData\\Local",
				"C:\\Users\\me\\Desktop",
			]),
		);
		expect(listing.recent.map(entry => entry.path)).toEqual(["C:\\work\\repo"]);
	});

	test("Linux includes /, /home, /mnt, /media, mounts, Desktop and recent projects", () => {
		const existing = new Set([
			"/home",
			"/mnt",
			"/media",
			"/home/me",
			"/home/me/Desktop",
			"/media/usb",
			"/home/me/project",
		]);
		const source = createDirectoryPickerSource({
			platform: "linux",
			home: "/home/me",
			env: {},
			mounts: [
				{ name: "root", path: "/", source: "/dev/sda1", fstype: "ext4", external: false },
				{ name: "usb", path: "/media/usb", source: "/dev/sdb1", fstype: "vfat", external: true },
			],
			recentProjects: ["/home/me/project"],
			isDirectory: directory => existing.has(directory),
		});
		const listing = source.list("/home/me");
		const quickPaths = listing.quick.map(entry => entry.path);
		expect(quickPaths).toEqual(
			expect.arrayContaining(["/", "/home", "/mnt", "/media", "/media/usb", "/home/me", "/home/me/Desktop"]),
		);
		expect(listing.recent.map(entry => entry.path)).toEqual(["/home/me/project"]);
	});
});

describe("directory picker quick row selection", () => {
	function listingFor(directory: string | null, quick: DirectoryPickerListing["quick"]): DirectoryPickerListing {
		return {
			current: directory,
			parent: directory === "/start" ? null : "/start",
			...(directory === null ? { rootsKind: "mounts" as const } : {}),
			roots: [],
			pins: [],
			quick,
			recent: [{ name: "project", path: "/home/me/project", detail: "/home/me/project" }],
			directories: [],
			selectable: directory !== null,
		};
	}

	test("activating a quick location navigates and Use this folder selects through /cd", () => {
		const quick = [{ name: "Home", path: "/home/me", detail: "/home/me" }];
		const source: DirectoryPickerSource = {
			list: directory => listingFor(directory, quick),
			togglePin: async () => false,
		};
		const selected: string[] = [];
		const model = new DirectoryPickerModel({
			source,
			initialPath: "/start",
			onSelect: directory => selected.push(directory),
			onResume: () => {},
			onCancel: () => {},
		});
		const rows = buildDirectoryPickerRows(model.listing, model.current, "/home/me");
		expect(rows.some(row => row.kind === "quick" && row.entry.path === "/home/me")).toBe(true);
		expect(rows.some(row => row.kind === "recent" && row.entry.path === "/home/me/project")).toBe(true);

		const quickIndex = model.visibleRows.findIndex(row => row.kind === "quick" && row.entry.path === "/home/me");
		model.activate(quickIndex);
		expect(model.current).toBe("/home/me");
		const useIndex = model.visibleRows.findIndex(row => row.kind === "use");
		model.activate(useIndex);
		expect(selected).toEqual(["/home/me"]);
	});
});
