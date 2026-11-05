/**
 * Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt.
 *
 * `@` shows workspace paths and skills (when the query is non-empty); `^`
 * shows model selectors; `/` is the command menu, not a mention.
 *
 * Studio read these from its Host client. Zeta's sources are plain HTTP:
 * `/api/file-index` (one bounded listing, filtered locally), `/api/skills` and
 * `/api/models`. Studio's agent-definition candidates are dropped: Zeta has no
 * agent-definition endpoint (`/api/agent/:id/subagents` lists *running* agents),
 * so an `@name` agent chip would have nothing to resolve against.
 */

import type { MentionCandidate } from "./types";

const MENTION_LIMIT = 12;

function matchQuery(item: MentionCandidate, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    item.label.toLowerCase().includes(needle) ||
    (item.name !== undefined && item.name.toLowerCase().includes(needle)) ||
    (item.detail !== undefined && item.detail.toLowerCase().includes(needle)) ||
    (item.path !== undefined && item.path.toLowerCase().includes(needle))
  );
}

export function filterMentions(items: readonly MentionCandidate[], query: string): MentionCandidate[] {
  return items.filter((item) => matchQuery(item, query)).slice(0, MENTION_LIMIT);
}

// ---- workspace file / folder candidates ------------------------------------

export type WorkspaceEntry = {
  readonly type: "file" | "dir";
  readonly name: string;
  /** Workspace-relative, forward slashes, no trailing slash. */
  readonly path: string;
};

export type WorkspaceFileIndex = {
  search(query: string): Promise<MentionCandidate[]>;
};

/** Directories that are never useful to reference. */
const SKIPPED_DIRS: Record<string, true> = {
  node_modules: true,
  dist: true,
  build: true,
  out: true,
  coverage: true,
  target: true,
  vendor: true,
  __pycache__: true,
};

function depthOf(path: string): number {
  return path.length === 0 ? 0 : path.split("/").length;
}

function entryCandidate(entry: WorkspaceEntry): MentionCandidate {
  return {
    kind: entry.type === "dir" ? "dir" : "file",
    id: `${entry.type}:${entry.path}`,
    label: entry.name,
    path: entry.path,
    // Capsules show only the basename, so the menu carries the parent folder.
    ...(entry.path === entry.name ? {} : { detail: entry.path }),
  };
}

/**
 * Lower sorts first: basename prefix, then basename substring, then path
 * substring. Ties break on path length so shallow paths win.
 */
function entryRank(entry: WorkspaceEntry, needle: string): number | null {
  if (needle.length === 0) return 3;
  const name = entry.name.toLowerCase();
  if (name.startsWith(needle)) return 0;
  if (name.includes(needle)) return 1;
  if (entry.path.toLowerCase().includes(needle)) return 2;
  return null;
}

export function rankEntries(entries: readonly WorkspaceEntry[], needle: string): MentionCandidate[] {
  const scored: Array<{ entry: WorkspaceEntry; rank: number }> = [];
  for (const entry of entries) {
    const rank = entryRank(entry, needle);
    if (rank !== null) scored.push({ entry, rank });
  }
  scored.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const depth = depthOf(a.entry.path) - depthOf(b.entry.path);
    if (depth !== 0) return depth;
    return a.entry.path.localeCompare(b.entry.path);
  });
  return scored.map((item) => entryCandidate(item.entry));
}

function dedupeById(items: readonly MentionCandidate[]): MentionCandidate[] {
  const seen = new Set<string>();
  const out: MentionCandidate[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/** Every directory mentioned by a flat file listing, including its ancestors. */
export function entriesFromFileList(files: readonly string[]): WorkspaceEntry[] {
  const dirs = new Set<string>();
  const entries: WorkspaceEntry[] = [];
  for (const raw of files) {
    const path = raw.replaceAll("\\", "/").replace(/^\.?\//u, "");
    if (path.length === 0) continue;
    const parts = path.split("/");
    const name = parts[parts.length - 1] ?? path;
    entries.push({ type: "file", name, path });
    for (let depth = 1; depth < parts.length; depth += 1) {
      const dirPath = parts.slice(0, depth).join("/");
      if (dirs.has(dirPath)) continue;
      if (SKIPPED_DIRS[parts[depth - 1] ?? ""] === true) continue;
      dirs.add(dirPath);
      entries.push({ type: "dir", name: parts[depth - 1] ?? dirPath, path: dirPath });
    }
  }
  return entries;
}

type FileIndexResponse = { readonly files?: readonly string[]; readonly truncated?: boolean; readonly error?: string };

/**
 * One `/api/file-index` listing per workspace, filtered locally per keystroke.
 * The endpoint walks git-tracked files (bounded), so this replaces Studio's
 * breadth-first directory crawl over the Host.
 */
export function createWorkspaceFileIndex(cwd: string): WorkspaceFileIndex {
  let walk: Promise<WorkspaceEntry[]> | null = null;
  return {
    async search(query: string): Promise<MentionCandidate[]> {
      walk ??= (async () => {
        const response = await fetch(`/api/file-index?cwd=${encodeURIComponent(cwd)}`, { cache: "no-store" });
        if (!response.ok) return [];
        const body = (await response.json()) as FileIndexResponse;
        return entriesFromFileList(body.files ?? []);
      })().catch(() => [] as WorkspaceEntry[]);
      const needle = query.trim().replaceAll("\\", "/").toLowerCase();
      return rankEntries(await walk, needle).slice(0, MENTION_LIMIT);
    },
  };
}

// ---- skills and models -----------------------------------------------------

type SkillInfoLite = {
  readonly name: string;
  readonly description?: string;
  readonly disableModelInvocation?: boolean;
};

type SkillsResponse = { readonly skills?: readonly SkillInfoLite[] };

type ModelListEntry = { readonly id: string; readonly name?: string; readonly provider?: string };
type ModelsResponse = { readonly modelList?: readonly ModelListEntry[] };

function mentionCache<T>(load: () => Promise<T>) {
  let pending: Promise<T> | null = null;
  return () => {
    pending ??= load().catch(() => [] as unknown as T);
    return pending;
  };
}

/** Skills and models do not change while the menu is open; one fetch each. */
export function createMentionSources(cwd: string) {
  const skillCandidates = mentionCache(async () => {
    const response = await fetch(`/api/skills?cwd=${encodeURIComponent(cwd)}`, { cache: "no-store" });
    if (!response.ok) return [] as MentionCandidate[];
    const body = (await response.json()) as SkillsResponse;
    return (body.skills ?? [])
      .filter((skill) => skill.disableModelInvocation !== true)
      .map((skill): MentionCandidate => ({
        kind: "skill",
        id: `skill:${skill.name}`,
        label: skill.name,
        name: skill.name,
        ...(skill.description ? { detail: skill.description } : {}),
      }));
  });
  const modelCandidates = mentionCache(async () => {
    const response = await fetch(`/api/models?cwd=${encodeURIComponent(cwd)}`, { cache: "no-store" });
    if (!response.ok) return [] as MentionCandidate[];
    const body = (await response.json()) as ModelsResponse;
    return (body.modelList ?? []).map((model): MentionCandidate => ({
      kind: "model",
      id: `${model.provider ?? ""}/${model.id}`,
      // The composer serializes `^provider/model`; that pair is the chip name.
      name: `${model.provider ?? ""}/${model.id}`,
      label: model.name ?? model.id,
      detail: `${model.provider ?? ""}/${model.id}`,
    }));
  });
  return {
    async search(trigger: "@" | "^", query: string): Promise<MentionCandidate[]> {
      if (trigger === "^") return filterMentions(await modelCandidates(), query);
      if (query.trim().length === 0) return [];
      return filterMentions(await skillCandidates(), query);
    },
  };
}

export type MentionSources = ReturnType<typeof createMentionSources>;

/**
 * Candidates for one trigger. `@` merges skills with the workspace file index;
 * a failed source contributes nothing rather than failing the menu.
 */
export async function loadMentions(
  sources: MentionSources,
  trigger: "@" | "/" | "^",
  query: string,
  files?: WorkspaceFileIndex,
): Promise<MentionCandidate[]> {
  if (trigger === "/") return [];
  if (trigger === "^") return sources.search("^", query);
  const [skills, entries] = await Promise.all([
    sources.search("@", query).catch(() => [] as MentionCandidate[]),
    files?.search(query).catch(() => [] as MentionCandidate[]) ?? Promise.resolve([] as MentionCandidate[]),
  ]);
  return dedupeById([...skills, ...entries]).slice(0, MENTION_LIMIT);
}
