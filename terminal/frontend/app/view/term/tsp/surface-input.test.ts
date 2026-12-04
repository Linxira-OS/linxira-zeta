// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { clipboardHasFiles, pasteClipboard, type PasteClipboardData } from "./surface-input";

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
