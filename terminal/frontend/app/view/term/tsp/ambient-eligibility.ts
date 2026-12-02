// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * When the terminal may draw the ambient fish tank behind a TSP surface.
 *
 * The tank is a host-owned background layer, not a guest surface: it must
 * never claim a surface id, a node or input. It is shown only while the
 * terminal is in TSP mode and the guest conversation is pristine: blank, no
 * history messages, no active error, no fallback and no tool activity.
 *
 * The host does not receive a conversation document from the guest, only the
 * nodes of the TSP surface. This module therefore exposes two state sources:
 *
 * 1. A guest signal: a hidden node with role {@link AMBIENT_STATE_ROLE} whose
 *    props are `{ blank, messages, error, tools }`. This is the reliable
 *    source once the guest publishes it.
 * 2. A conservative structural scan of the visible `zeta.session` surface.
 *    Only top-level transcript blocks are classified (plus the small dock
 *    subtree for activity), so a long settled conversation is not walked on
 *    every frame. The scan knows the current zetacode roles; it cannot prove
 *    that a guest omitted or renamed a marker.
 *
 * When both exist the guest signal decides "blank", but visible error/tool
 * nodes still hide the tank: a failed or working conversation never gets a
 * decorative background.
 */

import type { TspHostNode, TspHostSnapshot, TspSurfaceSnapshot } from "./host";

/** The role zetacode gives its chat surface (`Shell.start({ role: "zeta.session" })`). */
export const AMBIENT_SESSION_ROLE = "zeta.session";

/**
 * Reserved role of the guest's conversation-state node. The guest should keep
 * it out of layout (`hidden: true`) and place it as a direct child of a live
 * region (the dock or layer, not a settled transcript block) so it can change
 * as the conversation does. Its flat props are:
 *
 * ```json
 * { "blank": true, "messages": 0, "error": false, "tools": false }
 * ```
 *
 * `blank` says the conversation is new/cleared; `messages` counts its history
 * messages; `error` and `tools` say whether an error or tool activity is
 * active. A node with this role and a numeric `messages` plus a boolean
 * `blank` is authoritative for emptiness even when the guest renders no
 * structural role markers.
 */
export const AMBIENT_STATE_ROLE = "zeta.session.ambient";

/** What the terminal knows about the guest conversation. */
export interface AmbientConversationState {
	/** The conversation is new or was cleared. */
	readonly blank: boolean;
	/** History messages the guest reports or the terminal recognised. */
	readonly messages: number;
	/** An error is active in the conversation. */
	readonly error: boolean;
	/** A tool or other background activity is live. */
	readonly tools: boolean;
}

/** Where the conversation state came from. */
export type AmbientStateSource = "guest" | "nodes" | "none";

/** Why the tank is hidden (or eligible). */
export type AmbientEligibilityReason =
	| "eligible"
	| "disposed"
	| "inactive"
	| "fallback"
	| "no-surface"
	| "screen-surface"
	| "not-session"
	| "unconfirmed"
	| "history"
	| "error"
	| "tool-activity";

/** The decision the terminal mount acts on. */
export interface AmbientEligibility {
	readonly eligible: boolean;
	readonly reason: AmbientEligibilityReason;
	readonly source: AmbientStateSource;
	readonly conversation: AmbientConversationState | null;
}

interface SurfaceScan {
	readonly messages: number;
	readonly welcome: boolean;
	readonly error: boolean;
	readonly tools: boolean;
}

const REGION_IDS = ["main", "dock", "layer", "side"] as const;

/** Roles of transcript blocks that mean the conversation has content. */
const CONTENT_ROLE_PREFIXES = [
	"zeta.user",
	"zeta.assistant",
	"zeta.thinking",
	"zeta.turn",
	"zeta.compact",
	"zeta.compaction",
	"zeta.marker",
	"zeta.notice",
	"zeta.queue",
	"zeta.tool",
	"zeta.working",
	"zeta.job",
	"zeta.run",
	"zeta.agent",
	"zeta.subagent",
] as const;

/** Roles that mean a tool or live background activity is present. */
const TOOL_ROLE_PREFIXES = [
	"zeta.tool",
	"zeta.working",
	"zeta.job",
	"zeta.run",
	"zeta.agent",
	"zeta.subagent",
	"zeta.hud.progress",
	"zeta.hud.subagents",
] as const;

/** Node kinds that carry conversation content in the v1 vocabulary. */
const CONTENT_KINDS: Readonly<Record<string, true>> = {
	message: true,
	trace: true,
	stacktrace: true,
	attachment: true,
};

/** Node kinds that indicate tool activity. */
const TOOL_KINDS: Readonly<Record<string, true>> = { tool: true };

/** Dock subtrees are bounded; this stops a pathological HUD from costing every frame. */
const DOCK_SCAN_LIMIT = 512;
const DOCK_SCAN_DEPTH = 8;

function hasRolePrefix(role: string, prefixes: readonly string[]): boolean {
	for (const prefix of prefixes) {
		if (role === prefix || role.startsWith(`${prefix}.`)) return true;
	}
	return false;
}

/** Classify one visible node for conversation emptiness and activity. */
function classifyNode(node: TspHostNode): "error" | "tool" | "content" | null {
	const role = typeof node.p.role === "string" ? node.p.role : "";
	if (node.p.tone === "error" || role.startsWith("zeta.error")) return "error";
	if (TOOL_KINDS[node.k] || hasRolePrefix(role, TOOL_ROLE_PREFIXES)) return "tool";
	if (CONTENT_KINDS[node.k] || hasRolePrefix(role, CONTENT_ROLE_PREFIXES)) return "content";
	return null;
}

/** The surface that currently owns the viewport, matching the mount's fallback rule. */
export function activeAmbientSurface(snapshot: TspHostSnapshot): TspSurfaceSnapshot | null {
	const active = snapshot.activeSurfaceId
		? (snapshot.surfaces.find(surface => surface.id === snapshot.activeSurfaceId) ?? snapshot.surfaces.at(-1))
		: snapshot.surfaces.at(-1);
	return active ?? null;
}

/** Direct children of a region, or the surface root when the guest is not region-shaped. */
function regionChildren(surface: TspSurfaceSnapshot, regionId: string): readonly TspHostNode[] {
	const nodes = surface.nodes;
	const region = nodes.get(regionId);
	if (region) {
		return region.children.flatMap(id => {
			const child = nodes.get(id);
			return child ? [child] : [];
		});
	}
	if (regionId !== "main") return [];
	const root = nodes.get(surface.rootId);
	if (!root) return [];
	// A flat document has no synthetic regions: its roots are the conversation.
	if (root.children.some(id => REGION_IDS.some(name => name === id))) return [];
	return root.children.flatMap(id => {
		const child = nodes.get(id);
		return child ? [child] : [];
	});
}

/**
 * Scan the visible conversation blocks. Only top-level `main` children count
 * as history; nested composer/HUD chrome does not. The dock is searched for
 * activity because working/error indicators mount there.
 */
function scanSurface(surface: TspSurfaceSnapshot): SurfaceScan {
	const main = regionChildren(surface, "main");
	let messages = 0;
	let welcome = false;
	let error = false;
	let tools = false;

	for (const node of main) {
		if (node.p.hidden === true) continue;
		const role = typeof node.p.role === "string" ? node.p.role : "";
		if (role === "zeta.welcome" || role.startsWith("zeta.welcome.")) welcome = true;
		const kind = classifyNode(node);
		if (kind === "error") {
			error = true;
			break;
		}
		if (kind === "tool") {
			tools = true;
			break;
		}
		if (kind === "content") {
			// One recognized block already proves history: no need to walk a
			// long settled transcript on every later frame.
			messages = 1;
			break;
		}
	}

	if (messages > 0 || error || tools) return { messages, welcome, error, tools };

	const seen = new Set<string>();
	const budget = { left: DOCK_SCAN_LIMIT };
	const visitDock = (node: TspHostNode, depth: number): void => {
		if (budget.left <= 0 || depth > DOCK_SCAN_DEPTH || seen.has(node.id) || node.p.hidden === true) return;
		seen.add(node.id);
		budget.left--;
		const kind = classifyNode(node);
		if (kind === "error") error = true;
		if (kind === "tool") tools = true;
		if (error && tools) return;
		for (const id of node.children) {
			const child = surface.nodes.get(id);
			if (child) visitDock(child, depth + 1);
			if (budget.left <= 0) return;
		}
	};
	for (const node of regionChildren(surface, "dock")) {
		visitDock(node, 0);
		if (error && tools) break;
	}

	// A dialog is content owned by the layer, not the conversation; the tank
	// may stay behind it. Only an error/tool indicator on its top level hides.
	for (const node of regionChildren(surface, "layer")) {
		if (node.p.hidden === true) continue;
		const kind = classifyNode(node);
		if (kind === "error") error = true;
		else if (kind === "tool") tools = true;
	}

	return { messages, welcome, error, tools };
}

/** Read the guest's reserved state node, if it published a well-formed one. */
export function readAmbientGuestState(surface: TspSurfaceSnapshot): AmbientConversationState | null {
	const candidates: TspHostNode[] = [];
	for (const regionId of REGION_IDS) {
		for (const child of regionChildren(surface, regionId)) {
			if (child.p.role === AMBIENT_STATE_ROLE) candidates.push(child);
		}
	}
	for (const node of candidates) {
		const blank = node.p.blank;
		const messages = node.p.messages;
		if (typeof blank !== "boolean") continue;
		if (typeof messages !== "number" || !Number.isFinite(messages) || messages < 0) continue;
		return {
			blank,
			messages: Math.trunc(messages),
			error: node.p.error === true,
			tools: node.p.tools === true,
		};
	}
	return null;
}

function hide(
	reason: AmbientEligibilityReason,
	source: AmbientStateSource,
	conversation: AmbientConversationState | null,
): AmbientEligibility {
	return { eligible: false, reason, source, conversation };
}

/**
 * Decide whether the ambient tank may draw for `snapshot`.
 *
 * This is a pure function of the latest host snapshot: no timers, no delay
 * and no "wait for the guest" grace period. An empty conversation is either
 * stated by the guest signal or recognised in the visible session blocks.
 */
export function evaluateAmbientEligibility(snapshot: TspHostSnapshot): AmbientEligibility {
	if (snapshot.disposed) return hide("disposed", "none", null);
	if (!snapshot.active) return hide("inactive", "none", null);
	if (snapshot.fallback) return hide("fallback", "none", null);

	const surface = activeAmbientSurface(snapshot);
	if (!surface || surface.kept) return hide("no-surface", "none", null);
	if (surface.mode === "screen") return hide("screen-surface", "none", null);

	const scan = scanSurface(surface);
	if (scan.error || scan.tools || scan.messages > 0) {
		const conversation: AmbientConversationState = {
			blank: scan.welcome && scan.messages === 0,
			messages: scan.messages,
			error: scan.error,
			tools: scan.tools,
		};
		if (scan.error) return hide("error", "nodes", conversation);
		if (scan.tools) return hide("tool-activity", "nodes", conversation);
		return hide("history", "nodes", conversation);
	}

	const guest = readAmbientGuestState(surface);
	const source: AmbientStateSource = guest ? "guest" : "nodes";
	const conversation: AmbientConversationState = guest ?? {
		blank: scan.welcome && scan.messages === 0,
		messages: scan.messages,
		error: scan.error,
		tools: scan.tools,
	};

	if (guest) {
		if (guest.error) return hide("error", source, conversation);
		if (guest.tools) return hide("tool-activity", source, conversation);
		if (!guest.blank || guest.messages > 0) return hide("history", source, conversation);
		return { eligible: true, reason: "eligible", source, conversation };
	}

	if (surface.role !== AMBIENT_SESSION_ROLE) return hide("not-session", "none", null);
	if (!scan.welcome) return hide("unconfirmed", "nodes", conversation);
	return { eligible: true, reason: "eligible", source: "nodes", conversation };
}
