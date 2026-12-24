/**
 * Working-directory menu shown when the start screen's bottom-left path is
 * clicked: the current path's actions (copy, reveal, switch) plus recent
 * workspaces and cross-platform quick locations. Selecting a directory hands
 * it to the `/cd` flow; nothing here switches the workspace itself.
 */
import { tuiText } from "@linxiraos/pi-tui";
import type { DirectoryPickerEntry } from "./directory-picker";

export type WorkdirMenuRowKind = "action" | "recent" | "quick" | "section";

export interface WorkdirMenuRow {
	readonly id: string;
	readonly kind: WorkdirMenuRowKind;
	readonly label: string;
	readonly detail?: string;
	readonly path?: string;
	readonly icon?: string;
	readonly disabled?: boolean;
}

export interface WorkdirMenuData {
	readonly cwd: string;
	readonly home?: string;
	/**
	 * The path lives on a host this client does not run on (attached to a remote
	 * backend): label it, copy it with a remote marker, and never reveal a
	 * same-spelled local directory.
	 */
	readonly remote?: boolean;
	readonly quick: readonly DirectoryPickerEntry[];
	readonly recent: readonly DirectoryPickerEntry[];
}

export interface WorkdirMenuOptions {
	readonly data: WorkdirMenuData;
	readonly platform?: NodeJS.Platform;
	onCopyPath(): void;
	onReveal(): void;
	onSwitch(): void;
	onSelectDirectory(directory: string): void;
	onCancel(): void;
	onChange?(): void;
}

/** Platform wording for opening the working directory in the system file manager. */
export function revealInFileManagerLabel(platform: NodeJS.Platform = process.platform): string {
	if (platform === "win32") return tuiText("workdirRevealExplorer", "Reveal in File Explorer");
	if (platform === "darwin") return tuiText("workdirRevealFinder", "Reveal in Finder");
	return tuiText("workdirRevealFileManager", "Reveal in File Manager");
}

/** A host path as the clipboard gets it: the path plus a remote marker, never mistaken for a local one. */
export function remotePathClipboardText(cwd: string): string {
	return `${cwd} (remote)`;
}

/** Every row of the menu, in display order. Section headings are disabled. */
export function buildWorkdirMenuRows(
	data: WorkdirMenuData,
	platform: NodeJS.Platform = process.platform,
): WorkdirMenuRow[] {
	const remote = data.remote === true;
	const rows: WorkdirMenuRow[] = [
		{
			id: "copy",
			kind: "action",
			label: tuiText("workdirCopyPath", "Copy path"),
			detail: remote ? remotePathClipboardText(data.cwd) : data.cwd,
			icon: "copy",
		},
		{
			id: "reveal",
			kind: "action",
			label: revealInFileManagerLabel(platform),
			// A host path cannot be revealed from this machine: say so on the row
			// instead of opening a same-spelled local directory.
			detail: remote ? tuiText("workdirRevealRemote", "Not available: this path is on the remote host") : data.cwd,
			icon: "folder",
			...(remote ? { disabled: true } : {}),
		},
		{
			id: "switch",
			kind: "action",
			label: tuiText("workdirSwitch", "Switch working directory…"),
			detail: tuiText("workdirSwitchDetail", "Browse folders"),
			icon: "swap",
		},
	];
	const addGroup = (kind: "recent" | "quick", title: string, entries: readonly DirectoryPickerEntry[]): void => {
		if (entries.length === 0) return;
		rows.push({ id: `section-${kind}`, kind: "section", label: title, disabled: true });
		entries.forEach((entry, index) => {
			rows.push({
				id: `${kind}:${index}`,
				kind,
				label: entry.name,
				detail: entry.detail ?? entry.path,
				path: entry.path,
				icon: entry.icon ?? "folder",
			});
		});
	};
	addGroup("recent", tuiText("workdirRecent", "Recent workspaces"), data.recent);
	addGroup("quick", tuiText("workdirQuick", "Quick locations"), data.quick);
	return rows;
}

/** Selection, movement and activation of the working-directory menu. */
export class WorkdirMenuModel {
	readonly #options: WorkdirMenuOptions;
	readonly #rows: WorkdirMenuRow[];
	#selectedIndex: number;
	#closed = false;

	constructor(options: WorkdirMenuOptions) {
		this.#options = options;
		this.#rows = buildWorkdirMenuRows(options.data, options.platform);
		this.#selectedIndex = this.#firstSelectable(-1, 1);
	}

	get rows(): readonly WorkdirMenuRow[] {
		return this.#rows;
	}
	get selectedIndex(): number {
		return this.#selectedIndex;
	}
	get selectedRow(): WorkdirMenuRow | undefined {
		const row = this.#rows[this.#selectedIndex];
		return row && !row.disabled ? row : undefined;
	}
	get closed(): boolean {
		return this.#closed;
	}

	/** Move the highlight by `delta`, skipping section headings. */
	move(delta: number): void {
		if (delta === 0 || this.#closed) return;
		const direction = delta < 0 ? -1 : 1;
		const steps = Math.max(1, Math.abs(Math.trunc(delta)));
		let next = this.#selectedIndex;
		for (let i = 0; i < steps; i++) {
			const candidate = this.#nextSelectable(next, direction);
			if (candidate === -1 || candidate === next) break;
			next = candidate;
		}
		if (next !== this.#selectedIndex) {
			this.#selectedIndex = next;
			this.#options.onChange?.();
		}
	}

	/** Activate row `index` (default: the highlighted row). */
	activate(index = this.#selectedIndex): void {
		if (this.#closed) return;
		const row = this.#rows[index];
		if (!row || row.disabled) return;
		switch (row.kind) {
			case "action":
				if (row.id === "copy") {
					this.#closed = true;
					this.#options.onCopyPath();
				} else if (row.id === "reveal") {
					this.#closed = true;
					this.#options.onReveal();
				} else if (row.id === "switch") {
					this.#closed = true;
					this.#options.onSwitch();
				}
				return;
			case "recent":
			case "quick":
				if (!row.path) return;
				this.#closed = true;
				this.#options.onSelectDirectory(row.path);
				return;
			case "section":
				return;
		}
	}

	/** Escape / cancel: close without running an action. */
	cancel(): void {
		if (this.#closed) return;
		this.#closed = true;
		this.#options.onCancel();
	}

	#firstSelectable(from: number, direction: -1 | 1): number {
		for (let index = from + direction; index >= 0 && index < this.#rows.length; index += direction) {
			if (!this.#rows[index]!.disabled) return index;
		}
		return -1;
	}

	#nextSelectable(from: number, direction: -1 | 1): number {
		for (let index = from + direction; index >= 0 && index < this.#rows.length; index += direction) {
			if (!this.#rows[index]!.disabled) return index;
		}
		return -1;
	}
}
