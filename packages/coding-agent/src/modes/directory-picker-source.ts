/**
 * `/cd` picker source: the filesystem view behind {@link DirectoryPickerOverlay}.
 *
 * Windows exposes the volumes the system reports (`Win32_LogicalDisk`): internal,
 * removable, network and optical are labelled apart, and A:/B: appear only when
 * they exist. POSIX exposes mount points from `/proc/mounts` instead of drive
 * letters; removable and media mounts are marked external. Inside a level, rows
 * are folders only — the picker never offers a file.
 *
 * Pins live in `<agent dir>/directory-pins.json` (see `directory-pins.ts`), so a
 * pin made here survives restarts and never writes into the home directory.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type {
	DirectoryPickerEntry,
	DirectoryPickerListing,
	DirectoryPickerSource,
} from "./view-model/overlays/directory-picker";
import {
	type DriveInfo,
	type MountInfo,
	clearLinuxMountCache,
	clearWindowsDriveCache,
	invalidateDirectoryListing,
	listChildDirectories,
	listLinuxMounts,
	parentDirectory,
	refreshLinuxMounts,
	refreshWindowsDrives,
	volumeKindLabel,
} from "../utils/directory-listing";
import { listRecentProjects } from "../session/session-listing";
import { loadResumePreferences } from "../resume/preferences";
import { canonicalDirectoryPin, directoryPinKey, loadDirectoryPins, toggleDirectoryPin } from "./directory-pins";

export interface DirectoryPickerSourceOptions {
	/** Platform to build the roots screen for; defaults to the process platform. */
	platform?: NodeJS.Platform;
	/** Pinned directories, most recent first. */
	pins?: readonly string[];
	/** Pre-fetched volumes (tests); defaults to the live Win32 query. */
	drives?: readonly DriveInfo[];
	/** Pre-fetched mounts (tests); defaults to `/proc/mounts`. */
	mounts?: readonly MountInfo[];
	/** Pre-validated pin directories that should render as unavailable. */
	unavailablePins?: readonly string[];
	/** Home directory (tests); defaults to `os.homedir()`. */
	home?: string;
	/** Environment for Windows AppData paths (tests); defaults to `process.env`. */
	env?: NodeJS.ProcessEnv;
	/** Recent project/workspace directories; defaults to the live recent-project scan. */
	recentProjects?: readonly string[];
	/** Directory existence check seam (tests). */
	isDirectory?: (directory: string) => boolean;
}

/** Hard cap for one level; enormous directories must not build an unbounded list. */
const MAX_LISTING_ENTRIES = 2000;

/** `~` for the home directory, and `~/sub` beneath it. */
export function abbreviateHome(directory: string, home: string): string {
	const normalizedHome = path.resolve(home);
	const normalized = path.resolve(directory);
	if (normalized === normalizedHome) return "~";
	if (normalized.startsWith(`${normalizedHome}${path.sep}`)) return `~${normalized.slice(normalizedHome.length)}`;
	return normalized;
}

/** `C:\` → `C:`, `C:\Users\me` → `C:` for the roots-screen-style detail column. */
function volumeRootOf(directory: string): string {
	const parsed = path.parse(directory);
	return parsed.root ? parsed.root.replace(/[\\/]+$/, "") : directory;
}

function driveEntry(drive: DriveInfo): DirectoryPickerEntry {
	const kind = volumeKindLabel(drive.kind);
	return {
		name: drive.label ? `${drive.path.replace(/[\\/]+$/, "")}  ${drive.label}` : volumeRootOf(drive.path),
		path: drive.path,
		detail: drive.label ? `${kind} · ${drive.label}` : kind,
	};
}

function mountEntry(mount: MountInfo): DirectoryPickerEntry {
	const scope = mount.external ? " · external" : "";
	return {
		name: mount.path,
		path: mount.path,
		detail: `${mount.source} · ${mount.fstype}${scope}`,
	};
}

function pinEntry(pin: string, unavailable: boolean): DirectoryPickerEntry {
	return {
		name: path.basename(pin) || pin,
		path: pin,
		detail: pin,
		...(unavailable ? { unavailable: true } : {}),
	};
}

function realDirectoryExists(directory: string): boolean {
	try {
		return fs.statSync(directory).isDirectory();
	} catch {
		return false;
	}
}

/** Recent project/workspace directories, newest first (a missing store degrades to none). */
export async function loadRecentWorkspacePaths(limit = 6): Promise<string[]> {
	const paths: string[] = [];
	const seen = new Set<string>();
	const add = (value: string | undefined): void => {
		if (!value || !path.isAbsolute(value) || paths.length >= limit) return;
		const resolved = path.resolve(value);
		const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
		if (seen.has(key)) return;
		seen.add(key);
		paths.push(value);
	};
	try {
		const recent = await listRecentProjects(limit);
		for (const project of recent) add(project.cwd);
	} catch {
		// No session index yet: the preferences store may still name projects.
	}
	try {
		const preferences = await loadResumePreferences();
		const projects = Object.entries(preferences.projects)
			.map(([key, preference]) => ({
				path: preference.path !== undefined && path.isAbsolute(preference.path) ? preference.path : key,
				lastOpened: preference.lastOpened ?? -1,
			}))
			.filter(entry => path.isAbsolute(entry.path))
			.sort((left, right) => right.lastOpened - left.lastOpened);
		for (const project of projects) add(project.path);
		for (const workspace of Object.keys(preferences.workspaces ?? {})) add(workspace);
	} catch {
		// A corrupt preferences file is ignored.
	}
	return paths.slice(0, limit);
}

interface QuickLocationOptions {
	readonly platform: NodeJS.Platform;
	readonly home: string;
	readonly env: NodeJS.ProcessEnv;
	readonly isDirectory: (directory: string) => boolean;
	readonly drives: readonly DriveInfo[] | undefined;
	readonly mounts: readonly MountInfo[] | undefined;
}

function quickLocationEntries(options: QuickLocationOptions): DirectoryPickerEntry[] {
	const { platform, home, env, isDirectory } = options;
	const pathLib = platform === "win32" ? path.win32 : path.posix;
	const entries: DirectoryPickerEntry[] = [];
	const seen = new Set<string>();
	const add = (name: string, directory: string, detail?: string): void => {
		const resolved = pathLib.resolve(directory);
		const key = platform === "win32" ? resolved.toLowerCase() : resolved;
		if (seen.has(key)) return;
		seen.add(key);
		entries.push({
			name,
			path: directory,
			detail: detail ?? directory,
			icon: "folder",
		});
	};
	const addIfDirectory = (name: string, directory: string, detail?: string): void => {
		if (isDirectory(directory)) add(name, directory, detail);
	};

	if (platform === "win32") {
		const drives =
			options.drives && options.drives.length > 0
				? options.drives
				: Array.from({ length: 26 }, (_entry, index) => String.fromCharCode(65 + index))
						.map(letter => `${letter}:\\`)
						.filter(root => isDirectory(root))
						.map(root => ({ name: root.replace(/[\\/]+$/, ""), path: root, kind: "unknown" as const }));
		for (const drive of drives) add(driveEntry(drive).name, drive.path, driveEntry(drive).detail);
		if (home) addIfDirectory("Home", home);
		const appData = env.APPDATA || pathLib.join(home, "AppData", "Roaming");
		const localAppData = env.LOCALAPPDATA || pathLib.join(home, "AppData", "Local");
		if (appData) addIfDirectory("AppData", appData);
		if (localAppData && localAppData !== appData) addIfDirectory("AppData (Local)", localAppData);
		const desktopCandidates = [
			env.USERPROFILE && pathLib.join(env.USERPROFILE, "Desktop"),
			pathLib.join(home, "Desktop"),
			pathLib.join(home, "OneDrive", "Desktop"),
		].filter((candidate): candidate is string => typeof candidate === "string" && candidate.length > 0);
		const desktop = desktopCandidates.find(candidate => isDirectory(candidate));
		if (desktop) add("Desktop", desktop);
	} else {
		// The filesystem root and standard Linux locations are always reachable, even when a test seam reports no host paths.
		add("/", "/", "/");
		if (platform === "linux") {
			add("/home", "/home");
			add("/mnt", "/mnt");
			add("/media", "/media");
		} else {
			addIfDirectory("/home", "/home");
			addIfDirectory("/mnt", "/mnt");
			addIfDirectory("/media", "/media");
		}
		if (home) addIfDirectory("Home", home);
		const mounts = options.mounts ?? listLinuxMounts();
		for (const mount of mounts) {
			if (mount.path === "/") continue;
			add(mount.name || mount.path, mount.path, mountEntry(mount).detail);
		}
		const desktopCandidates = [
			env.XDG_DESKTOP_DIR,
			home && pathLib.join(home, "Desktop"),
			home && pathLib.join(home, "桌面"),
		].filter((candidate): candidate is string => typeof candidate === "string" && candidate.length > 0);
		const desktop = desktopCandidates.find(candidate => isDirectory(candidate));
		if (desktop) add("Desktop", desktop);
	}
	return entries;
}

function recentLocationEntries(
	recentProjects: readonly string[],
	isDirectory: (directory: string) => boolean,
	platform: NodeJS.Platform,
): DirectoryPickerEntry[] {
	const pathLib = platform === "win32" ? path.win32 : path.posix;
	const entries: DirectoryPickerEntry[] = [];
	const seen = new Set<string>();
	for (const directory of recentProjects) {
		if (!path.isAbsolute(directory) && !pathLib.isAbsolute(directory)) continue;
		if (!isDirectory(directory)) continue;
		const resolved = pathLib.resolve(directory);
		const key = platform === "win32" ? resolved.toLowerCase() : resolved;
		if (seen.has(key)) continue;
		seen.add(key);
		entries.push({
			name: pathLib.basename(directory) || directory,
			path: directory,
			detail: directory,
			icon: "folder",
		});
	}
	return entries;
}

/**
 * Build the picker's synchronous source. Pins and roots are read once here;
 * {@link DirectoryPickerSource.refresh} reloads both (the overlay runs it in
 * the background on open and on the explicit `r` action), so a pin toggle or a
 * newly attached volume is visible without rebuilding the source.
 */
export function createDirectoryPickerSource(options: DirectoryPickerSourceOptions = {}): DirectoryPickerSource {
	const platform = options.platform ?? process.platform;
	let pins = options.pins ? [...options.pins] : [];
	const unavailable = new Set((options.unavailablePins ?? []).map(directoryPinKey));
	let drives = options.drives ? [...options.drives] : undefined;
	let mounts = options.mounts ? [...options.mounts] : undefined;
	const fixedRoots = options.drives !== undefined || options.mounts !== undefined;
	const home = options.home ?? os.homedir();
	const env = options.env ?? process.env;
	const isDirectory = options.isDirectory ?? realDirectoryExists;
	let recentProjects = options.recentProjects ? [...options.recentProjects] : [];
	const fixedRecent = options.recentProjects !== undefined;
	let rootsLoading = !fixedRoots;
	let rootsError: string | undefined;
	let refreshing: Promise<void> | undefined;

	const rootsFor = (): DirectoryPickerEntry[] => {
		if (platform === "win32") return (drives ?? []).map(driveEntry);
		return (mounts ?? []).map(mountEntry);
	};

	const replacePins = (next: readonly string[]) => {
		pins = [];
		const seen = new Set<string>();
		for (const pin of next) {
			const canonical = canonicalDirectoryPin(pin);
			const key = directoryPinKey(canonical);
			if (seen.has(key)) continue;
			seen.add(key);
			pins.push(canonical);
		}
	};

	const pinEntries = (): DirectoryPickerEntry[] =>
		pins.map(pin => pinEntry(pin, unavailable.has(directoryPinKey(pin))));

	const loadRoots = async (force: boolean): Promise<void> => {
		if (fixedRoots) return;
		// An explicit refresh must never reuse the process-level volume/mount
		// snapshot, even if its TTL has not expired.
		if (force) {
			clearWindowsDriveCache();
			clearLinuxMountCache();
		}
		if (platform === "win32") {
			drives = await refreshWindowsDrives({ force });
			return;
		}
		mounts = await refreshLinuxMounts({ force });
	};

	const refresh = async (directory?: string | null, options: { force?: boolean } = {}): Promise<void> => {
		if (refreshing) {
			await refreshing;
			if (options.force !== true) return;
		}
		rootsLoading = true;
		rootsError = undefined;
		refreshing = (async () => {
			try {
				replacePins(await loadDirectoryPins());
				const checked = await Promise.all(
					pins.map(async pin => {
						try {
							return (await fs.promises.stat(pin)).isDirectory() ? null : pin;
						} catch {
							return pin;
						}
					}),
				);
				unavailable.clear();
				for (const pin of checked) {
					if (pin !== null) unavailable.add(directoryPinKey(pin));
				}
			} catch {
				// A pins read failure leaves the last known pins in place.
			}
			if (!fixedRecent) {
				try {
					recentProjects = await loadRecentWorkspacePaths();
				} catch {
					// Keep the last known recent projects.
				}
			}
			try {
				await loadRoots(options.force === true);
			} catch (error) {
				rootsError = error instanceof Error ? error.message : String(error);
			} finally {
				rootsLoading = false;
			}
			if (directory) invalidateDirectoryListing(directory);
		})().finally(() => {
			refreshing = undefined;
		});
		await refreshing;
	};

	return {
		list(directory: string | null): DirectoryPickerListing {
			const pinsHere = pinEntries();
			const quickHere = quickLocationEntries({ platform, home, env, isDirectory, drives, mounts });
			const recentHere = recentLocationEntries(recentProjects, isDirectory, platform);
			if (directory === null) {
				return {
					current: null,
					parent: null,
					rootsKind: platform === "win32" ? "drives" : "mounts",
					roots: rootsFor(),
					pins: pinsHere,
					quick: quickHere,
					recent: recentHere,
					directories: [],
					selectable: false,
					rootsLoading,
					...(rootsError ? { rootsError } : {}),
				};
			}
			let error: string | undefined;
			const directories = listChildDirectories(directory, {
				max: MAX_LISTING_ENTRIES,
				onError: caught => {
					error = caught instanceof Error ? caught.message : String(caught);
				},
			});
			return {
				current: directory,
				parent: parentDirectory(directory),
				pins: pinsHere,
				quick: quickHere,
				recent: recentHere,
				roots: [],
				directories: directories.map(child => ({ name: child.name, path: child.path })),
				selectable: true,
				...(error ? { error } : {}),
			};
		},
		async togglePin(directory: string): Promise<boolean> {
			const pinned = await toggleDirectoryPin(directory);
			const canonical = canonicalDirectoryPin(directory);
			const key = directoryPinKey(canonical);
			replacePins(pins.filter(pin => directoryPinKey(pin) !== key));
			if (pinned) {
				pins.unshift(canonical);
				unavailable.delete(key);
			} else {
				unavailable.delete(key);
			}
			return pinned;
		},
		refresh,
	};
}

/** Load persisted pins and build a live picker source. */
export async function loadDirectoryPickerSource(
	options: Omit<DirectoryPickerSourceOptions, "pins"> = {},
): Promise<DirectoryPickerSource> {
	const [pins, recentProjects] = await Promise.all([
		loadDirectoryPins(),
		options.recentProjects !== undefined ? Promise.resolve([...options.recentProjects]) : loadRecentWorkspacePaths(),
	]);
	return createDirectoryPickerSource({ ...options, pins, recentProjects });
}
