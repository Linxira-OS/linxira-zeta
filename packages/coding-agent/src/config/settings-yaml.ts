import { isRecord } from "@linxiraos/pi-utils";
import { stringifyYamlConfig } from "@linxiraos/pi-utils/yaml-config";
import { YAML } from "bun";
import { CST, isMap, isScalar, type Pair, type ParsedNode, parseAllDocuments, type YAMLMap } from "yaml";

type Mapping = YAMLMap.Parsed;
type Entry = Pair<ParsedNode, ParsedNode | null>;
type Edit = { start: number; end: number; text: string };

function inlineYaml(value: unknown): string {
	return YAML.stringify(value, null, 0);
}

function entryEnd(entry: Entry): number {
	if (entry.srcToken?.value && entry.value) return entry.value.range[1];
	const colon = entry.srcToken?.sep?.find(token => token.type === "map-value-ind");
	return colon ? colon.offset + 1 : entry.key.range[1];
}

/** Collect actual comments without treating `#` in quoted or block scalar content as a comment. */
function commentsIn(root: CST.Token): CST.SourceToken[] {
	const comments: CST.SourceToken[] = [];
	CST.visit({ start: [], value: root }, item => {
		for (const tokens of [item.start, item.sep, trailing(item.key), trailing(item.value)]) {
			for (const token of tokens ?? []) {
				if (token.type === "comment") comments.push(token);
			}
		}
	});
	return comments.sort((left, right) => left.offset - right.offset);
}

function trailing(token: CST.Token | null | undefined): readonly CST.Token[] | undefined {
	if (token?.type === "block-scalar") return token.props;
	if (token && "end" in token) return token.end;
}

class SettingsYamlEdits {
	readonly #edits: Edit[] = [];
	readonly #eol: string;
	readonly #comments: CST.SourceToken[];

	constructor(
		private readonly source: string,
		root: CST.Token | undefined,
	) {
		this.#eol = source.match(/\r?\n/)?.[0] ?? "\n";
		this.#comments = root ? commentsIn(root) : [];
	}

	#put(start: number, end: number, text = ""): void {
		this.#edits.push({ start, end, text });
	}

	#lineStart(offset: number): number {
		return this.source.lastIndexOf("\n", offset - 1) + 1;
	}

	#lineEnd(offset: number): number {
		const next = this.source.indexOf("\n", offset);
		return next < 0 ? this.source.length : next + 1;
	}

	#endsLine(offset: number): boolean {
		return offset === 0 || this.source[offset - 1] === "\n";
	}

	#retainedComments(start: number, end: number): string {
		let text = "";
		for (const comment of this.#comments) {
			if (comment.offset >= end) break;
			if (comment.offset < start) continue;
			const lineStart = this.#lineStart(comment.offset);
			const lineEnd = this.#lineEnd(comment.offset);
			const prefix = this.source.slice(lineStart, comment.offset).match(/^ */)?.[0] ?? "";
			text += prefix + this.source.slice(comment.offset, lineEnd);
		}
		return text;
	}

	#replace(entry: Entry, value: unknown): void {
		const text = inlineYaml(value);
		const node = entry.value;
		const token = entry.srcToken?.value;
		if (!node || !token) {
			const hasColon = entry.srcToken?.sep?.some(token => token.type === "map-value-ind");
			const offset = entryEnd(entry);
			this.#put(offset, offset, `${hasColon ? " " : ": "}${text}`);
			return;
		}

		const [start, end] = node.range;
		if (token.type === "block-scalar") {
			const header = token.props.find((token): token is CST.SourceToken => token.type === "block-scalar-header");
			if (!header) throw new Error("Missing block scalar header");
			const headerEnd = this.#lineEnd(start);
			this.#put(header.offset, header.offset + header.source.length, text);
			if (headerEnd < end) this.#put(headerEnd, end);
			return;
		}
		const comments = this.#retainedComments(start, end);
		if (comments && token.type === "flow-collection") {
			throw new Error("Cannot replace a flow collection containing comments");
		}
		const eol = this.#endsLine(end) ? this.source.slice(this.source[end - 2] === "\r" ? end - 2 : end - 1, end) : "";
		this.#put(start, end, text + (comments ? eol || this.#eol : eol) + comments);
	}

	#checkKey(entry: Entry): void {
		if (
			!entry.srcToken?.key ||
			entry.key.tag ||
			(isScalar(entry.key) && entry.key.anchor) ||
			entry.srcToken.start.some(token => token.type === "explicit-key-ind")
		) {
			throw new Error("Cannot edit a complex mapping key");
		}
	}

	#removeBlock(entry: Entry): void {
		const [keyStart] = entry.key.range;
		const start = Math.max(this.#lineStart(keyStart), this.source.charCodeAt(0) === 0xfeff ? 1 : 0);
		if (/\S/.test(this.source.slice(start, keyStart))) throw new Error("Cannot remove a complex mapping key");
		const valueEnd = entryEnd(entry);
		const end = this.#endsLine(valueEnd) ? valueEnd : this.#lineEnd(valueEnd);
		this.#put(start, end, this.#retainedComments(start, end));
	}

	#editFlow(
		mapping: Mapping,
		token: CST.FlowCollection,
		removed: ReadonlySet<Entry>,
		additions: Record<string, unknown>,
	): void {
		let lastKept: Entry | undefined;
		let firstRemoved = false;
		for (const [index, entry] of mapping.items.entries()) {
			const comma = entry.srcToken?.start.find(token => token.type === "comma");
			if (removed.has(entry)) {
				const start = entry.key.range[0];
				const end = entryEnd(entry);
				if (this.#retainedComments(start, end)) throw new Error("Cannot remove a flow entry containing comments");
				this.#put(start, end);
				if (comma) this.#put(comma.offset, comma.offset + 1);
				if (index === 0) firstRemoved = true;
			} else {
				if (firstRemoved && !lastKept && comma) this.#put(comma.offset, comma.offset + 1);
				lastKept = entry;
			}
		}
		if (!lastKept && firstRemoved) {
			const comma = token.items.at(-1)?.start.find(token => token.type === "comma");
			if (comma && !token.items.at(-1)?.key) this.#put(comma.offset, comma.offset + 1);
		}

		const entries = Object.entries(additions);
		if (entries.length === 0) return;
		const offset = lastKept ? entryEnd(lastKept) : token.offset + 1;
		const text = entries.map(([key, value]) => `${inlineYaml(key)}: ${inlineYaml(value)}`).join(", ");
		this.#put(offset, offset, (lastKept ? ", " : "") + text);
	}

	mapping(mapping: Mapping, before: Record<string, unknown>, after: Record<string, unknown>): void {
		const token = mapping.srcToken;
		if (!token) throw new Error("Missing concrete mapping ranges");
		const entries = new Map<string, Entry[]>();
		for (const pair of mapping.items) {
			if (!isScalar(pair.key)) continue;
			const key = String(pair.key.value);
			const prior = entries.get(key);
			if (prior) prior.push(pair);
			else entries.set(key, [pair]);
		}

		const removed = new Set<Entry>();
		const additions: Record<string, unknown> = Object.create(null);
		for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
			const oldValue = Object.hasOwn(before, key) ? before[key] : undefined;
			const value = Object.hasOwn(after, key) ? after[key] : undefined;
			if (Bun.deepEquals(oldValue, value)) continue;
			const matches = entries.get(key);
			const entry = matches?.at(-1);
			if (entry) this.#checkKey(entry);
			if (value === undefined) {
				if (!matches) throw new Error("Cannot remove a key supplied by a YAML merge");
				for (const match of matches) {
					this.#checkKey(match);
					removed.add(match);
				}
			} else if (!entry) {
				// An explicit local key can override an inherited merge key without touching its anchor.
				additions[key] = value;
			} else if (isMap(entry.value) && isRecord(oldValue) && isRecord(value)) {
				this.mapping(entry.value, oldValue, value);
			} else {
				this.#replace(entry, value);
			}
		}

		if (token.type === "flow-collection") {
			this.#editFlow(mapping, token, removed, additions);
			return;
		}
		for (const entry of removed) this.#removeBlock(entry);
		if (Object.keys(additions).length > 0) this.insertBlock(mapping.range[1], token.indent, additions);
	}

	insertBlock(offset: number, indent: number, entries: Record<string, unknown>): void {
		const prefix = this.#endsLine(offset) || (offset === 1 && this.source.charCodeAt(0) === 0xfeff) ? "" : this.#eol;
		const suffix = offset < this.source.length || this.#endsLine(this.source.length) ? this.#eol : "";
		const indentation = " ".repeat(indent);
		const text = stringifyYamlConfig(entries)
			.split("\n")
			.map(line => indentation + line)
			.join(this.#eol);
		this.#put(offset, offset, prefix + text + suffix);
	}

	document(
		before: Record<string, unknown>,
		after: Record<string, unknown>,
		root: ParsedNode | null,
		docStart: number | undefined,
	): void {
		if (isMap(root)) {
			this.mapping(root, before, after);
		} else if (root?.srcToken && root.range[0] < root.range[1]) {
			const [start, end] = root.range;
			this.#put(start, end, inlineYaml(after));
		} else {
			const offset = docStart === undefined ? this.source.length : this.#lineEnd(docStart);
			this.insertBlock(offset, 0, after);
		}
	}

	apply(): string {
		this.#edits.sort((left, right) => left.start - right.start || left.end - right.end);
		let offset = 0;
		const parts: string[] = [];
		for (const edit of this.#edits) {
			if (edit.start < offset || edit.end < edit.start || edit.end > this.source.length) {
				throw new Error("Overlapping or invalid settings YAML edit ranges");
			}
			parts.push(this.source.slice(offset, edit.start), edit.text);
			offset = edit.end;
		}
		parts.push(this.source.slice(offset));
		return parts.join("");
	}
}

/** Patch only changed settings. Bun supplies both the original and post-edit values. */
export function editSettingsYaml(source: string, expected: Record<string, unknown>): string {
	const before: unknown = YAML.parse(source) ?? {};
	if (Bun.deepEquals(before, expected)) return source;
	const docs = parseAllDocuments(source, {
		keepSourceTokens: true,
		prettyErrors: false,
		schema: "core",
		uniqueKeys: false,
	});
	const doc = docs[0];
	if (!isRecord(before) || docs.length > 1 || doc?.errors.length || ("empty" in docs && docs.errors.length)) {
		throw new Error("Unsupported settings YAML structure");
	}
	const root = doc?.contents ?? null;
	const edits = new SettingsYamlEdits(source, root?.srcToken);
	edits.document(before, expected, root, doc?.range[0]);
	const content = edits.apply();
	if (!Bun.deepEquals(YAML.parse(content) ?? {}, expected)) {
		// Anchors/aliases can make an in-place edit change a sibling that shares
		// the anchor. A full document rewrite preserves every intended value
		// (the sibling stays at its old value) at the cost of comments and
		// formatting; refusing the save is worse: the setting never lands and
		// the user sees "Cannot safely update settings YAML".
		const rewritten = stringifyYamlConfig(expected);
		if (Bun.deepEquals(YAML.parse(rewritten) ?? {}, expected)) return rewritten;
		throw new Error("The YAML edit changes values outside the intended settings or could not apply a setting");
	}
	return content;
}
