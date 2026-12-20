// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * Safe link routing for Electron: external URLs stay scheme-allowlisted and
 * local file/local:///artifact:// links resolve only to existing files inside
 * the user's home, app data, workspace cwd, or session local/artifact roots.
 * Symlinks are resolved before the containment check so a link cannot escape
 * an allowed root.
 */

import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface LinkResolveOptions {
    readonly cwd: string;
    readonly homeDir: string;
    readonly dataDir?: string;
    readonly configDir?: string;
    readonly tempDir?: string;
    readonly zetaDir?: string;
    /** Extra `local://` roots (tests or custom hosts). */
    readonly localRoots?: readonly string[];
    /** Extra `artifact://` search roots (tests or custom hosts). */
    readonly artifactRoots?: readonly string[];
}

export type LinkDestination =
    { readonly kind: "external"; readonly url: string } | { readonly kind: "file"; readonly path: string };

export interface LinkShell {
    openExternal(url: string): Promise<unknown> | unknown;
    openPath(filePath: string): Promise<unknown> | unknown;
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const MAX_WALK_DEPTH = 6;

function isPathInside(root: string, candidate: string): boolean {
    const relative = path.relative(path.resolve(root), path.resolve(candidate));
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function splitLineSuffix(value: string): { path: string; line?: number; column?: number } {
    const match = /^(.*?)(?::(\d+))(?::(\d+))?$/.exec(value);
    if (!match || !match[1] || /^[A-Za-z]$/.test(match[1])) return { path: value };
    return {
        path: match[1],
        line: Number(match[2]),
        ...(match[3] === undefined ? {} : { column: Number(match[3]) }),
    };
}

function isAbsolutePath(value: string): boolean {
    return /^(?:\/|\\\\|[A-Za-z]:[\\/])/.test(value);
}

function safeExternalUrl(href: string): string | undefined {
    try {
        const parsed = new URL(href);
        if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:") {
            return href;
        }
    } catch {
        // Invalid URL: refuse.
    }
    return undefined;
}

function parseFileHref(href: string): { path: string; relative: boolean } | undefined {
    if (!/^file:/i.test(href)) return undefined;
    const rest = href.slice(5);
    let decoded: string;
    let relative: boolean;
    if (rest.startsWith("//")) {
        try {
            const url = new URL(`file:${rest}`);
            const pathname = decodeURIComponent(url.pathname);
            decoded = url.host && url.host.toLowerCase() !== "localhost" ? `//${url.host}${pathname}` : pathname;
            relative = false;
        } catch {
            return undefined;
        }
    } else {
        const clean = rest.replace(/[?#].*$/, "");
        try {
            decoded = decodeURIComponent(clean);
        } catch {
            return undefined;
        }
        relative = !isAbsolutePath(decoded);
    }
    if (!decoded || CONTROL_CHARS.test(decoded)) return undefined;
    if (/^\/[A-Za-z]:[\\/]/.test(decoded)) decoded = decoded.slice(1);
    const suffix = splitLineSuffix(decoded);
    if (!suffix.path) return undefined;
    return { path: suffix.path, relative };
}

function parseInternalHref(href: string, scheme: "local" | "artifact"): string | undefined {
    const prefix = `${scheme}://`;
    if (!href.toLowerCase().startsWith(prefix)) return undefined;
    let rest = href.slice(prefix.length);
    if (!rest || rest.startsWith("/")) return undefined;
    try {
        rest = decodeURIComponent(rest);
    } catch {
        return undefined;
    }
    if (CONTROL_CHARS.test(rest)) return undefined;
    rest = rest.replace(/\\/g, "/");
    const query = rest.search(/[?#]/);
    if (query >= 0) rest = rest.slice(0, query);
    rest = rest.replace(/:(?:raw|conflicts)(?::.*)?$/i, "");
    rest = splitLineSuffix(rest).path;
    if (!rest || rest.split("/").some((segment) => segment === "..")) return undefined;
    return rest;
}

function containmentRoots(options: LinkResolveOptions): string[] {
    const zetaDir = options.zetaDir ?? path.join(options.homeDir, ".zeta");
    const roots = [options.cwd, options.homeDir, options.dataDir, options.configDir, zetaDir];
    if (options.tempDir) {
        roots.push(path.join(options.tempDir, "zeta-local"), path.join(options.tempDir, "omp-local"));
    }
    for (const root of options.localRoots ?? []) roots.push(root);
    for (const root of options.artifactRoots ?? []) roots.push(root);
    return roots.filter((root): root is string => Boolean(root));
}

async function confirmContained(candidate: string, roots: readonly string[]): Promise<string | undefined> {
    const resolved = path.resolve(candidate);
    for (const root of roots) {
        if (!isPathInside(root, resolved)) continue;
        try {
            const realRoot = await fs.realpath(root);
            const realTarget = await fs.realpath(resolved);
            if (!isPathInside(realRoot, realTarget)) continue;
            const stat = await fs.stat(realTarget);
            if (stat.isFile()) return realTarget;
        } catch {
            // Missing/unreadable targets are not openable.
        }
    }
    return undefined;
}

async function resolveRelative(raw: string, options: LinkResolveOptions): Promise<string | undefined> {
    const clean = raw.replace(/[?#].*$/, "");
    let decoded: string;
    try {
        decoded = decodeURIComponent(clean);
    } catch {
        return undefined;
    }
    if (!decoded) return undefined;
    if (decoded === "~" || decoded.startsWith("~/") || decoded.startsWith("~\\")) {
        const base = path.resolve(options.homeDir);
        const candidate = path.resolve(base, decoded.slice(2));
        return confirmContained(candidate, [base]);
    }
    const base = path.resolve(options.cwd);
    const candidate = path.resolve(base, splitLineSuffix(decoded).path);
    return confirmContained(candidate, [base]);
}

async function walkLocalDirs(root: string, visit: (localDir: string) => Promise<void>): Promise<void> {
    const stack: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];
    while (stack.length > 0) {
        const current = stack.pop()!;
        let entries: Dirent[];
        try {
            entries = await fs.readdir(current.dir, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const entry of entries) {
            if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
            const child = path.join(current.dir, entry.name);
            if (entry.name === "local") {
                await visit(child);
                continue;
            }
            if (current.depth + 1 < MAX_WALK_DEPTH) {
                stack.push({ dir: child, depth: current.depth + 1 });
            }
        }
    }
}

async function pickNewest(matches: readonly { path: string; mtimeMs: number }[]): Promise<string | undefined> {
    let best: { path: string; mtimeMs: number } | undefined;
    for (const match of matches) {
        if (!best || match.mtimeMs > best.mtimeMs) best = match;
    }
    return best?.path;
}

async function findLocalFile(relative: string, options: LinkResolveOptions): Promise<string | undefined> {
    const zetaDir = options.zetaDir ?? path.join(options.homeDir, ".zeta");
    const tempDir = options.tempDir ?? os.tmpdir();
    const matches: { path: string; mtimeMs: number }[] = [];

    const consider = async (root: string, candidate: string): Promise<void> => {
        const file = await confirmContained(candidate, [root]);
        if (!file) return;
        try {
            const stat = await fs.stat(file);
            matches.push({ path: file, mtimeMs: stat.mtimeMs });
        } catch {
            // Ignore races.
        }
    };

    const directRoots: string[] = [...(options.localRoots ?? []), zetaDir];
    for (const root of directRoots) {
        await consider(root, path.join(root, relative));
    }

    const sessionRoots = [path.join(zetaDir, "agent", "sessions"), path.join(zetaDir, "sessions")];
    for (const sessionRoot of sessionRoots) {
        await walkLocalDirs(sessionRoot, async (localDir) => {
            await consider(localDir, path.join(localDir, relative));
        });
    }

    const tempRoots = [path.join(tempDir, "zeta-local"), path.join(tempDir, "omp-local")];
    for (const tempRoot of tempRoots) {
        await consider(tempRoot, path.join(tempRoot, relative));
        let entries: Dirent[];
        try {
            entries = await fs.readdir(tempRoot, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const entry of entries) {
            if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
            const sessionDir = path.join(tempRoot, entry.name);
            await consider(sessionDir, path.join(sessionDir, relative));
        }
    }
    return pickNewest(matches);
}

async function findArtifactFile(id: string, options: LinkResolveOptions): Promise<string | undefined> {
    const zetaDir = options.zetaDir ?? path.join(options.homeDir, ".zeta");
    const roots = [...(options.artifactRoots ?? []), path.join(zetaDir, "agent"), path.join(zetaDir, "sessions")];
    const matches: { path: string; mtimeMs: number }[] = [];
    const matchesId = (name: string): boolean => name === id || name.startsWith(`${id}.`);

    const scan = async (root: string): Promise<void> => {
        const stack: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];
        while (stack.length > 0) {
            const current = stack.pop()!;
            let entries: Dirent[];
            try {
                entries = await fs.readdir(current.dir, { withFileTypes: true });
            } catch {
                continue;
            }
            for (const entry of entries) {
                const entryPath = path.join(current.dir, entry.name);
                if (entry.isFile() && matchesId(entry.name)) {
                    const file = await confirmContained(entryPath, [root]);
                    if (!file) continue;
                    try {
                        const stat = await fs.stat(file);
                        matches.push({ path: file, mtimeMs: stat.mtimeMs });
                    } catch {
                        // Ignore races.
                    }
                } else if (
                    entry.isDirectory() &&
                    !entry.isSymbolicLink() &&
                    entry.name !== "local" &&
                    current.depth + 1 < MAX_WALK_DEPTH
                ) {
                    stack.push({ dir: entryPath, depth: current.depth + 1 });
                }
            }
        }
    };
    for (const root of roots) await scan(root);
    return pickNewest(matches);
}

async function resolveAbsoluteFile(candidate: string, options: LinkResolveOptions): Promise<string | undefined> {
    const expanded =
        candidate === "~" || candidate.startsWith("~/") || candidate.startsWith("~\\")
            ? path.resolve(options.homeDir, candidate.slice(2))
            : path.resolve(candidate);
    return confirmContained(expanded, containmentRoots(options));
}

/** Resolve one Markdown link destination to a safe external URL or existing file. */
export async function resolveMarkdownLink(
    rawHref: string,
    options: LinkResolveOptions
): Promise<LinkDestination | undefined> {
    if (typeof rawHref !== "string") return undefined;
    const href = rawHref.trim();
    if (!href || CONTROL_CHARS.test(href)) return undefined;
    if (href.startsWith("#") || href.startsWith("?")) return undefined;
    if (href.startsWith("//") || href.startsWith("\\\\")) return undefined;
    const schemeMatch = SCHEME.exec(href);
    if (!schemeMatch) {
        const file = await resolveRelative(href, options);
        return file ? { kind: "file", path: file } : undefined;
    }
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme === "http" || scheme === "https" || scheme === "mailto") {
        const url = safeExternalUrl(href);
        return url ? { kind: "external", url } : undefined;
    }
    if (scheme === "file") {
        const parsed = parseFileHref(href);
        if (!parsed) return undefined;
        const file = parsed.relative
            ? await resolveRelative(parsed.path, options)
            : await resolveAbsoluteFile(parsed.path, options);
        return file ? { kind: "file", path: file } : undefined;
    }
    if (scheme === "local") {
        const relative = parseInternalHref(href, "local");
        if (!relative) return undefined;
        const file = await findLocalFile(relative, options);
        return file ? { kind: "file", path: file } : undefined;
    }
    if (scheme === "artifact") {
        const id = parseInternalHref(href, "artifact");
        if (!id || !/^\d+$/.test(id)) return undefined;
        const file = await findArtifactFile(id, options);
        return file ? { kind: "file", path: file } : undefined;
    }
    return undefined;
}

/** Resolve and open one link with the supplied shell bridge. */
export async function openLinkDestination(
    shell: LinkShell,
    rawHref: string,
    options: LinkResolveOptions
): Promise<boolean> {
    if (typeof rawHref !== "string") return false;
    const href = rawHref.trim();
    if (href && !CONTROL_CHARS.test(href)) {
        const schemeMatch = SCHEME.exec(href);
        const scheme = schemeMatch?.[1]?.toLowerCase();
        if (scheme === "http" || scheme === "https" || scheme === "mailto") {
            const url = safeExternalUrl(href);
            if (!url) return false;
            await shell.openExternal(url);
            return true;
        }
    }
    const destination = await resolveMarkdownLink(rawHref, options);
    if (!destination) return false;
    if (destination.kind === "external") {
        await shell.openExternal(destination.url);
        return true;
    }
    await shell.openPath(destination.path);
    return true;
}
