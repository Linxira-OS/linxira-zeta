// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

const characterKeys: Readonly<Record<string, number>> = { Escape: 27, Enter: 13, Tab: 9, Backspace: 127 };
const navigationKeys: Readonly<Record<string, string>> = {
    ArrowUp: "A",
    ArrowDown: "B",
    ArrowRight: "C",
    ArrowLeft: "D",
    Home: "H",
    End: "F",
    F1: "P",
    F2: "Q",
    F3: "R",
    F4: "S",
};
const tildeKeys: Readonly<Record<string, number>> = {
    Insert: 2,
    Delete: 3,
    PageUp: 5,
    PageDown: 6,
    F5: 15,
    F6: 17,
    F7: 18,
    F8: 19,
    F9: 20,
    F10: 21,
    F11: 23,
    F12: 24,
};

/** A complete xterm or CSI-u key sequence for a TSP application shortcut. */
export function encodeSurfaceKey(event: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey">): string | undefined {
    const { key, shiftKey, altKey, ctrlKey, metaKey } = event;
    const mods = 1 + Number(shiftKey) + Number(altKey) * 2 + Number(ctrlKey) * 4 + Number(metaKey) * 8;
    const nav = navigationKeys[key];
    if (nav) {
        if (mods !== 1) return `\x1b[1;${mods}${nav}`;
        return key.startsWith("F") ? `\x1bO${nav}` : `\x1b[${nav}`;
    }
    const tilde = tildeKeys[key];
    if (tilde) return mods === 1 ? `\x1b[${tilde}~` : `\x1b[${tilde};${mods}~`;
    const named = characterKeys[key];
    if (named) return mods === 1 ? String.fromCharCode(named) : `\x1b[${named};${mods}u`;
    const cp = key.codePointAt(0);
    if (cp === undefined || String.fromCodePoint(cp) !== key) return undefined;
    if (!altKey && !ctrlKey && !metaKey) return key;
    const lower = key.toLowerCase();
    if (ctrlKey && !shiftKey && !altKey && !metaKey && /^[a-z]$/.test(lower) && lower !== "j" && lower !== "m" && lower !== "i") {
        return String.fromCharCode(lower.charCodeAt(0) - 96);
    }
    return `\x1b[${lower.codePointAt(0)};${mods}u`;
}

/** The custom clipboard a paste event carries with its data. */
export interface PasteClipboardData {
	getData(type: string): string;
	readonly types?: ArrayLike<string> | readonly string[];
	readonly files?: ArrayLike<unknown> | null;
	readonly items?: ArrayLike<{ readonly kind?: string }> | null;
}

/**
 * The clipboard of a paste event. `isTrusted` is deliberately ignored: a
 * synthetic/scripted paste (`new ClipboardEvent`, an automation driver, an
 * extension) carries the same data, and swallowing it after `preventDefault`
 * would drop the user's text with no fallback.
 */
export function pasteClipboard(event: {
	readonly isTrusted?: boolean;
	readonly clipboardData?: DataTransfer | null;
}): DataTransfer | null;
export function pasteClipboard(event: {
	readonly isTrusted?: boolean;
	readonly clipboardData?: PasteClipboardData | null;
}): PasteClipboardData | null;
export function pasteClipboard(event: {
	readonly isTrusted?: boolean;
	readonly clipboardData?: PasteClipboardData | null;
}): PasteClipboardData | null {
	return event.clipboardData ?? null;
}

/** Whether the clipboard holds files (an image paste is a legitimate empty-text paste). */
export function clipboardHasFiles(clipboard: PasteClipboardData): boolean {
	if ((clipboard.files?.length ?? 0) > 0) return true;
	const items = clipboard.items;
	if (!items) return false;
	for (let index = 0; index < items.length; index++) if (items[index]?.kind === "file") return true;
	return false;
}

/**
 * The text and file cue a paste handler can route, or null when the event has
 * nothing to route. A handler must call `preventDefault` only on a non-null
 * result: swallowing an event it then cannot deliver loses the user's paste.
 */
export function routablePaste(
	clipboard: PasteClipboardData | null | undefined,
): { readonly text: string; readonly files: boolean } | null {
	if (!clipboard) return null;
	const text = clipboard.getData("text/plain") ?? "";
	const files = clipboardHasFiles(clipboard);
	return text === "" && !files ? null : { text, files };
}

/** The native field's UTF-16 caret and selection anchor at the time of paste. */
export function surfacePasteSelection(field: HTMLTextAreaElement | HTMLInputElement): { cursor?: number; anchor?: number } {
    const { selectionStart: start, selectionEnd: end, selectionDirection } = field;
    if (start === null || end === null) return {};
    return selectionDirection === "backward"
        ? { cursor: start, anchor: start === end ? undefined : end }
        : { cursor: end, anchor: start === end ? undefined : start };
}
