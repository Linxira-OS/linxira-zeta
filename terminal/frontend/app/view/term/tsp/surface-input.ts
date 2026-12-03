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

/** The native field's UTF-16 caret and selection anchor at the time of paste. */
export function surfacePasteSelection(field: HTMLTextAreaElement | HTMLInputElement): { cursor?: number; anchor?: number } {
    const { selectionStart: start, selectionEnd: end, selectionDirection } = field;
    if (start === null || end === null) return {};
    return selectionDirection === "backward"
        ? { cursor: start, anchor: start === end ? undefined : end }
        : { cursor: end, anchor: start === end ? undefined : start };
}
