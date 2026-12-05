// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TspDocument, TspNode } from "./render-types";
import {
	TspSurface,
	buildEditorEvents,
	buildEditorTransitionEvents,
	clampEditorOffset,
	editorCaretLine,
	editorLanguage,
	editorLineSpans,
	editorLineStarts,
	editorSelectionRange,
	initEditorState,
	numberGutter,
	plainEditorText,
	reduceEditorState,
	syntaxDecorations,
	typeaheadHandoff,
	type EditorReducerState,
} from "./renderer";

function node(id: string, kind: string, props: Record<string, unknown> = {}, children: TspNode[] = []): TspNode {
	return { id, kind, props, children };
}

function makeDoc(roots: TspNode[]): TspDocument {
	const nodes = new Map<string, TspNode>();
	const visit = (item: TspNode) => {
		nodes.set(item.id, item);
		item.children.forEach(visit);
	};
	roots.forEach(visit);
	return { rootIds: roots.map(root => root.id), nodes };
}

function render(roots: TspNode[]): string {
	return renderToStaticMarkup(<TspSurface doc={makeDoc(roots)} />);
}

function editorState(text = "hello", cursor = text.length, anchor: number | null = null): EditorReducerState {
	return initEditorState({ text, cursor, anchor });
}

function editorNode(props: Record<string, unknown> = {}): TspNode {
	return node("e1", "editor", props);
}

describe("editor offsets and metadata", () => {
	it("clamps offsets to the text and never splits a surrogate pair", () => {
		expect(clampEditorOffset("abc", -2)).toBe(0);
		expect(clampEditorOffset("abc", 99)).toBe(3);
		expect(clampEditorOffset("a😀b", 2)).toBe(1);
		expect(clampEditorOffset("a😀b", 3)).toBe(3);
		expect(editorSelectionRange(2, 5)).toEqual([2, 5]);
		expect(editorSelectionRange(5, 2)).toEqual([2, 5]);
		expect(editorSelectionRange(3, 3)).toBeUndefined();
		expect(editorSelectionRange(null, 3)).toBeUndefined();
	});

	it("finds logical line starts and the line a caret belongs to", () => {
		expect(editorLineStarts("a\n\nb")).toEqual([0, 2, 3]);
		expect(editorCaretLine("a\n\nb", 0)).toBe(0);
		expect(editorCaretLine("a\n\nb", 1)).toBe(0);
		expect(editorCaretLine("a\n\nb", 2)).toBe(1);
		expect(editorCaretLine("a\n\nb", 3)).toBe(2);
		expect(editorCaretLine("a\n", 2)).toBe(1);
	});

	it("reads gutter and virt spans and synthesizes line numbers on request", () => {
		const spans = editorLineSpans(["1 │", [{ t: "2", s: "strong" }], undefined], 3);
		expect(spans?.[0]).toBe("1 │");
		expect(plainEditorText(spans?.[1])).toBe("2");
		expect(spans?.[2]).toBeUndefined();
		expect(editorLineSpans([], 2)).toBeUndefined();
		expect(editorLineSpans(undefined, 2)).toBeUndefined();
		expect(numberGutter(3, 10)).toEqual(["10", "11", "12"]);
	});

	it("picks a grammar from lang or the path and degrades a missing one", () => {
		expect(editorLanguage("python", "main.ts")).toBe("python");
		expect(editorLanguage(undefined, "/src/main.ts")).toBe("ts");
		expect(editorLanguage(undefined, "script.py")).toBe("python");
		expect(editorLanguage(undefined, "README")).toBeUndefined();
		expect(editorLanguage("klingon", "main.ts")).toBeUndefined();
	});

	it("highlights comments, strings, numbers and keywords; unknown languages stay plain", () => {
		const decor = syntaxDecorations('const answer = "yes" // note\nlet n = 42', "ts");
		const tokens = decor.map(entry => entry.s);
		expect(tokens).toContain("syntaxKeyword");
		expect(tokens).toContain("syntaxString");
		expect(tokens).toContain("syntaxComment");
		expect(tokens).toContain("syntaxNumber");
		expect(syntaxDecorations("plain", undefined)).toEqual([]);
		expect(syntaxDecorations("plain", "klingon")).toEqual([]);
	});
});

describe("editor events", () => {
	it("emits the range edit, full state and change with selection and mode", () => {
		const events = buildEditorEvents(editorNode({ mode: "INSERT" }), "abc", "abcd", 4, 1);
		expect(events).toHaveLength(3);
		expect(events[0]).toEqual({ ev: "edit", id: "e1", from: 3, to: 3, text: "d", cursor: 4, len: 3 });
		expect(events[1]).toEqual({
			ev: "editor",
			id: "e1",
			text: "abcd",
			cursor: 4,
			anchor: 1,
			selection: [1, 4],
			mode: "INSERT",
		});
		expect(events[2]).toMatchObject({ ev: "change", text: "abcd", cursor: 4, anchor: 1, mode: "INSERT" });
	});

	it("reports a caret or selection move without a text edit", () => {
		const before = { text: "hello", cursor: 5, anchor: null };
		const after = { text: "hello", cursor: 1, anchor: 4 };
		expect(buildEditorTransitionEvents(editorNode(), before, after)).toEqual([
			{ ev: "editor", id: "e1", text: "hello", cursor: 1, anchor: 4, selection: [1, 4] },
		]);
	});

	it("reports one diff from the pre-composition text when the IME commits", () => {
		const before = { text: "helloに", cursor: 7, anchor: null };
		const after = { text: "hello日本", cursor: 7, anchor: null };
		const events = buildEditorTransitionEvents(editorNode(), before, after, "hello");
		expect(events[0]).toMatchObject({ ev: "edit", from: 5, to: 5, text: "日本", cursor: 7, len: 5 });
		expect(events[1]).toMatchObject({ ev: "editor", text: "hello日本", cursor: 7 });
		expect(events[2]).toMatchObject({ ev: "change", text: "hello日本", cursor: 7 });
	});

	it("keeps a typeahead handoff as one diff from the guest's text", () => {
		expect(typeaheadHandoff(editorNode(), "hi", { text: "hi there", cursor: 8, anchor: 2 })).toEqual([
			{ ev: "edit", id: "e1", from: 2, to: 2, text: " there", cursor: 8, len: 2 },
			{ ev: "editor", id: "e1", text: "hi there", cursor: 8, anchor: 2, selection: [2, 8] },
			{
				ev: "change",
				id: "e1",
				text: "hi there",
				cursor: 8,
				anchor: 2,
				selection: [2, 8],
			},
		]);
	});
});

describe("editor state machine", () => {
	it("draws typed text optimistically and ignores an older host frame", () => {
		let state = editorState();
		state = reduceEditorState(state, { type: "input", text: "hello!", cursor: 6, anchor: null });
		expect(state.text).toBe("hello!");
		expect(state.dirty).toBe(true);
		expect(state.sent).toEqual(["hello!"]);

		const stale = reduceEditorState(state, {
			type: "host",
			host: { text: "hello", cursor: 5, anchor: null },
		});
		expect(stale).toBe(state);
		expect(stale.text).toBe("hello!");

		const echoed = reduceEditorState(state, {
			type: "host",
			host: { text: "hello!", cursor: 6, anchor: null },
		});
		expect(echoed.text).toBe("hello!");
		expect(echoed.dirty).toBe(false);
		expect(echoed.sent).toEqual([]);
	});

	it("ignores a guest echo of an earlier edit while later typing is in flight", () => {
		let state = editorState();
		state = reduceEditorState(state, { type: "input", text: "a", cursor: 1, anchor: null });
		state = reduceEditorState(state, { type: "input", text: "ab", cursor: 2, anchor: null });
		state = reduceEditorState(state, { type: "input", text: "abc", cursor: 3, anchor: null });
		const early = reduceEditorState(state, {
			type: "host",
			host: { text: "ab", cursor: 2, anchor: null },
		});
		expect(early).toBe(state);
		expect(early.text).toBe("abc");
	});

	it("adopts a programmatic host change and clears the optimistic buffer", () => {
		let state = editorState();
		state = reduceEditorState(state, { type: "input", text: "hello!", cursor: 6, anchor: null });
		const adopted = reduceEditorState(state, {
			type: "host",
			host: { text: "replaced", cursor: 8, anchor: 2 },
		});
		expect(adopted.text).toBe("replaced");
		expect(adopted.cursor).toBe(8);
		expect(adopted.anchor).toBe(2);
		expect(adopted.dirty).toBe(false);
	});

	it("undoes and redoes edits, and a new edit drops the redo stack", () => {
		let state = editorState();
		state = reduceEditorState(state, { type: "input", text: "hello!", cursor: 6, anchor: null });
		state = reduceEditorState(state, { type: "host", host: { text: "hello!", cursor: 6, anchor: null } });

		state = reduceEditorState(state, { type: "undo" });
		expect(state.text).toBe("hello");
		expect(state.cursor).toBe(5);
		state = reduceEditorState(state, { type: "redo" });
		expect(state.text).toBe("hello!");
		expect(state.cursor).toBe(6);

		state = reduceEditorState(state, { type: "undo" });
		state = reduceEditorState(state, { type: "input", text: "hello?", cursor: 6, anchor: null });
		expect(state.redos).toHaveLength(0);
		expect(reduceEditorState(state, { type: "redo" }).text).toBe("hello?");
	});

	it("keeps a host update out of an active composition and applies it after the commit", () => {
		let state = editorState();
		state = reduceEditorState(state, { type: "compositionStart", cursor: 5, anchor: null });
		state = reduceEditorState(state, { type: "compositionUpdate", text: "helloに", cursor: 7, anchor: null });
		const during = reduceEditorState(state, {
			type: "host",
			host: { text: "hello", cursor: 0, anchor: null },
		});
		expect(during.text).toBe("helloに");
		expect(during.composing).toBe(true);
		expect(during.pendingHost?.text).toBe("hello");

		const committed = reduceEditorState(during, {
			type: "compositionEnd",
			text: "hello日本",
			cursor: 7,
			anchor: null,
		});
		expect(committed.composing).toBe(false);
		expect(committed.text).toBe("hello日本");
		expect(committed.dirty).toBe(true);
		expect(committed.undos).toHaveLength(1);
		expect(committed.undos[0].text).toBe("hello");
	});

	it("accepts the guest's committed text and clears dirty on the matching echo", () => {
		let state = editorState();
		state = reduceEditorState(state, { type: "compositionStart", cursor: 5, anchor: null });
		state = reduceEditorState(state, { type: "compositionUpdate", text: "helloに", cursor: 7, anchor: null });
		state = reduceEditorState(state, {
			type: "host",
			host: { text: "hello日本", cursor: 7, anchor: null },
		});
		expect(state.text).toBe("helloに");
		const committed = reduceEditorState(state, {
			type: "compositionEnd",
			text: "hello日本",
			cursor: 7,
			anchor: null,
		});
		expect(committed.text).toBe("hello日本");
		expect(committed.dirty).toBe(false);
		expect(committed.hostText).toBe("hello日本");
	});

	it("ignores a parked host echo of the preedit when the IME commits", () => {
		let state = editorState();
		state = reduceEditorState(state, { type: "compositionStart", cursor: 5, anchor: null });
		state = reduceEditorState(state, { type: "compositionUpdate", text: "helloに", cursor: 7, anchor: null });
		// A frame that shows the in-progress preedit arrives before the commit.
		state = reduceEditorState(state, { type: "host", host: { text: "helloに", cursor: 7, anchor: null } });
		expect(state.pendingHost?.text).toBe("helloに");
		const committed = reduceEditorState(state, {
			type: "compositionEnd",
			text: "hello日本",
			cursor: 7,
			anchor: null,
		});
		expect(committed.text).toBe("hello日本");
		expect(committed.dirty).toBe(true);
		expect(committed.hostText).toBe("hello");
	});

	it("takes the host's text back after a resync revision even though the echo looks stale", () => {
		let state = editorState();
		state = reduceEditorState(state, { type: "input", text: "hello!", cursor: 6, anchor: null });
		expect(state.dirty).toBe(true);
		// A plain echo of the base text is the frame the edit was made against.
		expect(reduceEditorState(state, { type: "host", host: { text: "hello", cursor: 5, anchor: null } })).toBe(state);
		// The resync says the guest rejected the optimistic edit: take its text.
		const resynced = reduceEditorState(state, {
			type: "resync",
			host: { text: "hello", cursor: 5, anchor: null },
		});
		expect(resynced.text).toBe("hello");
		expect(resynced.cursor).toBe(5);
		expect(resynced.dirty).toBe(false);
	});

	it("moves a caret or selection without adding an undo step", () => {
		let state = editorState();
		state = reduceEditorState(state, { type: "select", cursor: 1, anchor: 4 });
		expect(state.cursor).toBe(1);
		expect(state.anchor).toBe(4);
		expect(state.undos).toHaveLength(0);
		expect(state.dirty).toBe(false);

		const echo = reduceEditorState(state, {
			type: "host",
			host: { text: "hello", cursor: 1 },
		});
		expect(echo.cursor).toBe(1);
		expect(echo.anchor).toBe(4);
		const cleared = reduceEditorState(state, {
			type: "host",
			host: { text: "hello", cursor: 1, anchor: null },
		});
		expect(cleared.anchor).toBeNull();
	});
});

describe("editor markup", () => {
	it("draws gutter, virt, selection, syntax and code metadata", () => {
		const markup = render([
			node("e1", "editor", {
				text: "const x = 42\nlet y = 1",
				cursor: 5,
				anchor: 3,
				gutter: ["1 │", "2 │"],
				virt: ["", " : number"],
				mode: "NORMAL",
				lang: "ts",
				maxLines: 1,
				topline: 0,
				nowrap: true,
				readonly: true,
				decor: [{ from: 0, to: 5, s: "accent" }],
			}),
		]);
		expect(markup).toContain("tsp-field-code");
		expect(markup).toContain('data-lang="ts"');
		expect(markup).toContain('data-mode="normal"');
		expect(markup).toContain('data-readonly="true"');
		expect(markup).toContain('data-nowrap="true"');
		expect(markup).toContain('data-topline="0"');
		expect(markup).toContain('data-max-lines="1"');
		expect(markup).toContain("tsp-field-capped");
		expect(markup).toContain("tsp-field-gutter");
		expect(markup).toContain("1 │");
		expect(markup).toContain("tsp-field-virt");
		expect(markup).toContain(": number");
		expect(markup).toContain("tsp-field-selection");
		expect(markup).toContain('data-selection="3-5"');
		expect(markup).toContain("tsp-tok-syntaxKeyword");
		expect(markup).toContain("tsp-tok-syntaxNumber");
		expect(markup).toContain("tsp-tok-accent");
		expect(markup).toContain('aria-readonly="true"');
		expect(markup).toContain('wrap="off"');
		expect(markup).toContain("--tsp-gutter-ch");
	});

	it("degrades a field with no metadata to a plain editable textarea", () => {
		const markup = render([node("plain", "editor", { text: "plain text" })]);
		expect(markup).toContain("<textarea");
		expect(markup).toContain("plain text");
		expect(markup).not.toContain("tsp-field-mirror");
		expect(markup).not.toContain("tsp-field-gutter");
		expect(markup).not.toContain("tsp-field-virt");
		expect(markup).not.toContain("tsp-field-code");
		expect(markup).not.toContain("data-lang=");
	});

	it("keeps decor colors while turning the built-in highlighter off", () => {
		const markup = render([
			node("e1", "editor", {
				text: "const x",
				cursor: 7,
				lang: "ts",
				highlight: false,
				decor: [
					{ from: 0, to: 5, s: "ins" },
					{ from: 5, to: 7, s: "del" },
				],
			}),
		]);
		expect(markup).toContain('data-lang="ts"');
		expect(markup).not.toContain("tsp-field-code");
		expect(markup).not.toContain("tsp-tok-syntaxKeyword");
		expect(markup).toContain("tsp-tok-ins");
		expect(markup).toContain("tsp-tok-del");
	});

	it("renders line numbers through the numbers/start metadata", () => {
		const markup = render([node("e1", "editor", { text: "a\nb", cursor: 1, numbers: true, start: 7 })]);
		expect(markup).toContain("tsp-field-gutter");
		expect(markup).toContain("7");
		expect(markup).toContain("8");
	});

	it("draws a span placeholder in a rich field and keeps an input single-line", () => {
		const editorMarkup = render([
			node("e1", "editor", {
				text: "",
				cursor: 0,
				placeholder: [{ t: "Write ", s: "em" }, { t: "a note" }],
			}),
		]);
		expect(editorMarkup).toContain("tsp-field-placeholder-text");
		expect(editorMarkup).toContain("tsp-tok-em");
		expect(editorMarkup).toContain("Write ");

		const inputMarkup = render([node("i1", "input", { text: "filter", cursor: 6 })]);
		expect(inputMarkup).toContain("<input");
		expect(inputMarkup).not.toContain("<textarea");
		expect(inputMarkup).toContain("tsp-input");
		expect(inputMarkup).toContain('data-nowrap="true"');
	});
});
