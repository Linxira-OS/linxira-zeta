/**
 * Session-scoped manager for agent output IDs.
 *
 * Keeps every subagent output id unique within a session without polluting the
 * common case with bookkeeping. With cross-instance messaging enabled, digit-only
 * names get an `Agent` prefix to distinguish them from PIDs. Repeated names get a
 * numeric suffix (e.g. "Anna", "Anna-2", "Anna-3"). With a parent prefix, ids
 * are nested under it (e.g. "Anna.Bob") so hierarchical outputs stay grouped.
 *
 * This enables reliable agent:// URL resolution and prevents artifact
 * collisions across repeated or nested task invocations.
 */
import * as fs from "node:fs/promises";
import { ADVISOR_TRANSCRIPT_STEM } from "../advisor/transcript-names";
import type { Settings } from "../config/settings";
import { sanitizeAgentId } from "./name-generator";
import { cfgTaskCrossInstance } from "./settings";
/** HUD expander click target reserved by the allocator so it cannot name a subagent. */
export const PINNED_HUD_TOGGLE_ID = "@omp:toggle-pinned-hud";

/**
 * Stems that can never name an agent output.
 *
 * `local` and `mcp` are session artifact folders: an agent with that id would
 * claim the same path for its own artifact directory, and `local` is the
 * session's `local://` root. The rest are Windows device names, which the OS
 * resolves by the segment before the first dot (`NUL.txt` is still NUL).
 */
const RESERVED_AGENT_ID_STEMS = new Set([
	"local",
	"mcp",
	"changes",
	"con",
	"prn",
	"aux",
	"nul",
	...Array.from({ length: 9 }, (_, index) => `com${index + 1}`),
	...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`),
]);

const idKey = (id: string): string => id.toLowerCase();

const SAFE_AGENT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const SENTINEL_AGENT_ID_PATTERN = /^@[A-Za-z0-9_:-]+$/;
const DOTTED_DEVICE_AGENT_ID_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const UNSAFE_PATH_CHARS = /[\\/\0\x00-\x1f\x7f]/;

/**
 * Whether an agent output id (including a dot-qualified nested id) can be
 * joined under the artifacts directory without escaping it or forging a
 * nested/identity segment.
 */
export function isPathSafeAgentOutputId(id: string): boolean {
	if (!id || UNSAFE_PATH_CHARS.test(id)) return false;
	return id.split(".").every(segment => segment.length > 0 && segment !== "..");
}

/**
 * Normalize a requested agent id before it becomes an artifact filename.
 * Existing sentinel/Windows-device forms keep their spelling so the allocator's
 * reservation/suffix rules still apply; path separators, traversal dots, and
 * other unsafe characters are deterministically sanitized.
 */
function sanitizeRequestedAgentId(id: string): string {
	const trimmed = id.trim();
	if (!trimmed) throw new Error("Agent id must not be empty.");
	if (
		!UNSAFE_PATH_CHARS.test(trimmed) &&
		!trimmed.startsWith(".") &&
		!trimmed.endsWith(".") &&
		!trimmed.includes("..") &&
		(SAFE_AGENT_ID_PATTERN.test(trimmed) ||
			(isReservedAgentId(trimmed) && DOTTED_DEVICE_AGENT_ID_PATTERN.test(trimmed)) ||
			SENTINEL_AGENT_ID_PATTERN.test(trimmed))
	) {
		return trimmed;
	}
	const sanitized = sanitizeAgentId(trimmed);
	if (!sanitized || !isPathSafeAgentOutputId(sanitized)) {
		throw new Error(`Invalid agent id: ${JSON.stringify(id)}`);
	}
	return sanitized;
}

/** Sanitize a dot-qualified parent prefix (`Anna` or `Anna.Bob`). */
function sanitizeParentPrefix(prefix: string): string {
	const segments = prefix
		.split(".")
		.map(segment => sanitizeAgentId(segment))
		.filter((segment): segment is string => segment !== undefined);
	const sanitized = segments.join(".");
	if (!sanitized || !isPathSafeAgentOutputId(sanitized)) {
		throw new Error(`Invalid agent id parent prefix: ${JSON.stringify(prefix)}`);
	}
	return sanitized;
}

/**
 * Whether `id` would collide with a reserved session folder or a Windows
 * device name. Windows ignores the extension when it resolves a device, so the
 * check is on the segment before the first dot.
 */
function isReservedAgentId(id: string): boolean {
	const dot = id.indexOf(".");
	return RESERVED_AGENT_ID_STEMS.has(idKey(dot === -1 ? id : id.slice(0, dot)));
}

/**
 * `id` with the next collision suffix (`-2`, `-3`, …).
 *
 * A reserved dotted id gets the suffix before its first dot — `NUL.txt` must
 * become `NUL-2.txt`, not `NUL.txt-2`, which Windows still resolves to NUL.
 */
function suffixedId(id: string, n: number): string {
	const candidate = `${id}-${n}`;
	if (!isReservedAgentId(candidate)) return candidate;
	const dot = id.indexOf(".");
	return dot <= 0 ? candidate : `${id.slice(0, dot)}-${n}${id.slice(dot)}`;
}

/**
 * Manages agent output ID allocation to ensure uniqueness.
 *
 * Repeated allocations of a name get a `-2`, `-3`, … suffix. On resume, scans
 * existing output and child-session files so prior state is never overwritten.
 */
export class AgentOutputManager {
	#initialized = false;
	#initializing: Promise<void> | undefined;
	/** Final ids already handed out, relative to this manager's scope. */
	readonly #taken = new Set<string>();
	readonly #getArtifactsDir: () => string | null;
	readonly #parentPrefix: string | undefined;
	readonly #settings: Settings | undefined;

	constructor(getArtifactsDir: () => string | null, options?: { parentPrefix?: string; settings?: Settings }) {
		this.#getArtifactsDir = getArtifactsDir;
		this.#parentPrefix = options?.parentPrefix === undefined ? undefined : sanitizeParentPrefix(options.parentPrefix);
		this.#settings = options?.settings;
		// Reserve the advisor transcript stem: a subagent allocated this id would
		// write `<id>.jsonl`, clobbering the advisor's `__advisor.jsonl` in the same
		// artifacts dir. Reserving bumps such a request to `__advisor-2`.
		this.#taken.add(idKey(ADVISOR_TRANSCRIPT_STEM));
		// Reserve the pinned-HUD toggle sentinel the same way: a colliding agent
		// id would be indistinguishable from the expander row in click routing.
		this.#taken.add(idKey(PINNED_HUD_TOGGLE_ID));
	}

	/**
	 * Seed the taken-id set from output files already on disk so a resumed
	 * session never reuses a name that would clobber a prior subagent's output.
	 */
	async #ensureInitialized(): Promise<void> {
		if (this.#initialized) return;
		this.#initializing ??= this.#seedFromDisk();
		await this.#initializing;
		this.#initialized = true;
	}

	async #seedFromDisk(): Promise<void> {
		const dir = this.#getArtifactsDir();
		if (!dir) return;

		try {
			const entries = await fs.readdir(dir, { withFileTypes: true });
			for (const entry of entries) {
				// Directories reserve their stem too: an agent with that id would
				// claim the same path for its own artifact directory — `local` is the
				// session's `local://` root. Case-folded on every platform so a name
				// that collides on Windows/macOS is never allocated on Linux either.
				if (!entry.isFile()) {
					this.#reserveScoped(entry.name);
					continue;
				}
				const lowerName = entry.name.toLowerCase();
				const extension = lowerName.endsWith(".jsonl") ? ".jsonl" : lowerName.endsWith(".md") ? ".md" : undefined;
				if (!extension) continue;
				this.#reserveScoped(entry.name.slice(0, -extension.length));
			}
		} catch {
			// Directory doesn't exist yet
		}
	}

	/**
	 * Reserve the first id segment of a directory entry or final id, in this
	 * manager's prefix scope. Folded to lowercase so `Anna` and `anna` collide.
	 */
	#reserveScoped(name: string): void {
		const prefix = this.#parentPrefix ? `${idKey(this.#parentPrefix)}.` : "";
		let rest = idKey(name);
		if (prefix) {
			if (!rest.startsWith(prefix)) return;
			rest = rest.slice(prefix.length);
		}
		// Requested ids never contain "."; a dot marks a nested child, so this
		// manager only owns the first segment of whatever remains.
		const dot = rest.indexOf(".");
		const segment = dot === -1 ? rest : rest.slice(0, dot);
		if (segment) this.#taken.add(segment);
	}

	/** Pick the first free name (base, then `base-2`, `base-3`, …) and reserve it. */
	#allocateUnique(id: string): string {
		let candidate = id;
		for (let n = 2; this.#taken.has(idKey(candidate)) || isReservedAgentId(candidate); n++) {
			candidate = suffixedId(id, n);
		}
		this.#taken.add(idKey(candidate));
		return this.#parentPrefix ? `${this.#parentPrefix}.${candidate}` : candidate;
	}

	/** Reserve final IDs discovered outside the output directory scan. */
	async reserve(ids: Iterable<string>): Promise<void> {
		await this.#ensureInitialized();
		for (const id of ids) this.#reserveScoped(id);
	}

	/**
	 * Allocate a unique ID.
	 *
	 * @param id Requested ID (e.g., "Anna")
	 * @returns Unique ID ("Anna" first, then "Anna-2", "Anna-3", …)
	 */
	async allocate(id: string): Promise<string> {
		await this.#ensureInitialized();
		const requested = sanitizeRequestedAgentId(id);
		const usePrefix = /^\d+$/.test(requested) && this.#settings && cfgTaskCrossInstance.get(this.#settings);
		return this.#allocateUnique(usePrefix ? `Agent${requested}` : requested);
	}
}
