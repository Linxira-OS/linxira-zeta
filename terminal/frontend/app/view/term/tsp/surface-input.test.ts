// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { clipboardHasFiles, pasteClipboard, routablePaste, type PasteClipboardData } from "./surface-input";

function clipboard(text: string, files: number): PasteClipboardData {
	return {
		getData: type => (type === "text/plain" ? text : ""),
		types: text ? ["text/plain"] : [],
		files: Array.from({ length: files }, () => ({})),
		items: files > 0 ? [{ kind: "file" }] : [],
	};
}

describe("pasteClipboard", () => {
	it("routes a synthetic paste by its clipboard data although isTrusted is false", () => {
		const data = clipboard("synthetic text", 0);
		expect(pasteClipboard({ isTrusted: false, clipboardData: data })).toBe(data);
	});

	it("leaves an event with no clipboard data alone instead of swallowing it", () => {
		expect(pasteClipboard({ isTrusted: true, clipboardData: null })).toBeNull();
	});

	it("counts an image-only paste (empty text) as routable", () => {
		expect(clipboardHasFiles(clipboard("", 1))).toBe(true);
	});
});

describe("routablePaste", () => {
	it("returns the text a synthetic paste carries", () => {
		expect(routablePaste(clipboard("synthetic", 0))).toEqual({ text: "synthetic", files: false });
	});

	it("keeps an image-only paste routable with empty text", () => {
		expect(routablePaste(clipboard("", 1))).toEqual({ text: "", files: true });
	});

	it("returns null when the event has nothing to deliver, so no handler swallows it", () => {
		expect(routablePaste(null)).toBeNull();
		expect(routablePaste(clipboard("", 0))).toBeNull();
	});
});
