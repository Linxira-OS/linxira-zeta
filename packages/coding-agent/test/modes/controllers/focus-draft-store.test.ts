/**
 * The per-view composer draft stashes: one for the main view plus one per focused
 * agent id, values (text, chips, attached images) rather than references into the
 * composer, and an empty draft never kept so a view returns empty instead of
 * restoring a stale stash.
 */
import { describe, expect, it } from "bun:test";
import { FocusDraftStore } from "@linxiraos/zeta/modes/controllers/focus-draft-store";
import type { ComposerDraft } from "../../../src/ui/composer/composer";

const EMPTY: ComposerDraft = { text: "", cursor: 0, atoms: [], images: [], links: [] };

function draft(text: string): ComposerDraft {
	return { ...EMPTY, text, cursor: text.length };
}

describe("FocusDraftStore", () => {
	it("keeps the main draft and one draft per agent id apart", () => {
		const store = new FocusDraftStore();
		store.keep(undefined, draft("main"));
		store.keep("A", draft("draft for A"));
		store.keep("B", draft("draft for B"));
		expect(store.size).toBe(3);
		expect(store.take(undefined)?.text).toBe("main");
		expect(store.take("A")?.text).toBe("draft for A");
		expect(store.take("B")?.text).toBe("draft for B");
	});

	it("hands a draft out once: taking it leaves the view empty", () => {
		const store = new FocusDraftStore();
		store.keep("A", draft("draft for A"));
		expect(store.take("A")?.text).toBe("draft for A");
		expect(store.take("A")).toBeUndefined();
		expect(store.size).toBe(0);
	});

	it("replaces a view's parked draft with the newer one", () => {
		const store = new FocusDraftStore();
		store.keep(undefined, draft("old main"));
		store.keep(undefined, draft("new main"));
		expect(store.size).toBe(1);
		expect(store.take(undefined)?.text).toBe("new main");
	});

	it("never keeps an empty draft, so that view comes back empty", () => {
		const store = new FocusDraftStore();
		store.keep("A", draft("typed"));
		store.keep("A", EMPTY);
		expect(store.take("A")).toBeUndefined();
		expect(store.size).toBe(0);
	});

	it("keeps a draft with attachments even when its text is empty", () => {
		const store = new FocusDraftStore();
		const image = { type: "image" as const, data: "aGk=", mimeType: "image/png" };
		store.keep("A", { ...EMPTY, images: [image], links: ["/tmp/a.png"] });
		expect(store.take("A")?.images).toEqual([image]);
	});

	it("forgets one view or every view", () => {
		const store = new FocusDraftStore();
		store.keep(undefined, draft("main"));
		store.keep("A", draft("draft for A"));
		store.forget("A");
		expect(store.take("A")).toBeUndefined();
		expect(store.size).toBe(1);
		store.clear();
		expect(store.size).toBe(0);
		expect(store.take(undefined)).toBeUndefined();
	});
});
