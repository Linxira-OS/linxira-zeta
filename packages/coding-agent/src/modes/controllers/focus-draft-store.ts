/**
 * Composer drafts parked per view while another view is shown.
 *
 * The composer is one field shared by every view the main TUI can show (the
 * main session and each focused subagent), so a view switch has to hand the
 * outgoing view's draft out and put the incoming view's back. This store keeps
 * at most one draft for the main view plus one per focused agent id; a view
 * that switched away with an empty composer keeps nothing and comes back
 * empty. Drafts are values ({@link ComposerDraft}: text, caret, chips and
 * attached images with their links), never references into the composer.
 */
import type { ComposerDraft } from "../../ui/composer/composer";

/** A view a draft can belong to: an agent id, or `undefined` for the main view. */
export type DraftView = string | undefined;

export class FocusDraftStore {
	#main: ComposerDraft | undefined;
	readonly #agents = new Map<string, ComposerDraft>();

	/** Views that currently hold a parked draft. */
	get size(): number {
		return (this.#main === undefined ? 0 : 1) + this.#agents.size;
	}

	/** Park `draft` for view `view`; an empty draft is not kept, so the view comes back empty. */
	keep(view: DraftView, draft: ComposerDraft): void {
		if (draft.text === "" && draft.images.length === 0) {
			this.forget(view);
			return;
		}
		if (view === undefined) this.#main = draft;
		else this.#agents.set(view, draft);
	}

	/** Take view `view`'s parked draft back, if it has one; it is no longer parked. */
	take(view: DraftView): ComposerDraft | undefined {
		if (view === undefined) {
			const draft = this.#main;
			this.#main = undefined;
			return draft;
		}
		const draft = this.#agents.get(view);
		this.#agents.delete(view);
		return draft;
	}

	/** Drop view `view`'s parked draft, if any. */
	forget(view: DraftView): void {
		if (view === undefined) this.#main = undefined;
		else this.#agents.delete(view);
	}

	/** Drop every parked draft. */
	clear(): void {
		this.#main = undefined;
		this.#agents.clear();
	}
}
