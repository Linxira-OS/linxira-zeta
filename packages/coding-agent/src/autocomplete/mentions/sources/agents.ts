/**
 * Unified mention source for local subagents ({@link AgentRegistry}) and
 * foreign peer instances/subagents ({@link agentMesh}).
 *
 * 100% synchronous Tier 0. Every root of a multi-root peer is a row of its own
 * (`agent://<pid>` for the primary root, `agent://<pid>/<root-id>` otherwise),
 * so a serve host never collapses into one mention. Deduplicates strictly by
 * target URL, leads foreign subagent rows with their own `sub.id` (never
 * truncating clones of a long peer session title), and hides parked/aborted
 * agents in unlocked `@` queries. Unlocked `@` lists this project's roots
 * only; `@p2p:` adds every other project's, tagged with their folder name.
 */
import * as path from "node:path";
import type { TspTone } from "@linxiraos/pi-wire";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { agentMesh } from "../../../irc/mesh";
import { type MeshPeer, type MeshSubagent, meshRoots, primaryMeshRoot } from "../../../irc/mesh-protocol";
import { AgentRegistry, type AgentRef, type AgentStatus, MAIN_AGENT_ID } from "../../../registry/agent-registry";
import { FuzzyQuery, FuzzyText } from "../../../utils/fuzzy";
import {
	MATCH_TIER,
	type MatchTier,
	type MentionItem,
	type MentionQuery,
	type MentionSource,
	type MentionSourceResult,
} from "../types";

const MAX_AGENT_ITEMS = 25;

/** The part of the mesh link (`AgentMesh`) the agents source reads. */
export interface MentionMesh {
	/** Canonical project directory of this instance. */
	readonly project: string | undefined;
	/** Other instances in this project, or in every project with `allProjects`. */
	peers(options?: { allProjects?: boolean }): readonly MeshPeer[];
}

export interface AgentsMentionHost {
	/** Local agent registry; defaults to `AgentRegistry.global()`. */
	readonly registry?: () => { list(): AgentRef[] };
	/** Foreign mesh peers; defaults to `agentMesh()`. */
	readonly mesh?: () => MentionMesh | undefined;
}

function statusTone(status: AgentStatus | "unknown"): TspTone {
	switch (status) {
		case "running":
			return "success";
		case "aborted":
			return "error";
		default:
			return "muted";
	}
}

function statusOrder(status: AgentStatus | "unknown"): number {
	switch (status) {
		case "running":
			return 0;
		case "idle":
			return 1;
		case "parked":
			return 2;
		case "aborted":
			return 3;
		default:
			return 4;
	}
}

function isLiveStatus(status: AgentStatus | "unknown"): boolean {
	return status === "running" || status === "idle";
}

function shortModelLabel(resolvedModel: string | undefined): string {
	if (!resolvedModel) return "";
	const slash = resolvedModel.lastIndexOf("/");
	return slash >= 0 ? resolvedModel.slice(slash + 1) : resolvedModel;
}

function compactTitle(raw: string | undefined, fallback: string): string {
	const cleaned = (raw ?? "").replace(/\s+/g, " ").trim();
	return cleaned || fallback;
}

interface CandidateRow {
	readonly url: string;
	readonly item: MentionItem;
	/** 0 local agent, 1 peer in this project, 2 peer in another project. */
	readonly distance: number;
	readonly statusRank: number;
	readonly recency: number;
	readonly score: number;
}

function scoreMatch(
	rawQuery: string,
	fuzzyQuery: FuzzyQuery | undefined,
	primary: string,
	secondary: string,
	allowSecondary: boolean,
): { tier: MatchTier; score: number } | null {
	if (!rawQuery || !fuzzyQuery) return { tier: MATCH_TIER.Medium, score: 0 };
	const q = rawQuery.toLowerCase();
	const p = primary.toLowerCase();
	if (p === q) return { tier: MATCH_TIER.Exact, score: 0 };
	if (p.startsWith(q) || p.includes(`/${q}`) || p.includes(`-${q}`) || p.includes(`_${q}`) || p.includes(` ${q}`)) {
		return { tier: MATCH_TIER.Strong, score: 10 };
	}
	if (p.includes(q)) return { tier: MATCH_TIER.Medium, score: 25 };
	if (allowSecondary) {
		const primaryHit = fuzzyQuery.match(new FuzzyText(primary));
		if (primaryHit.matches) {
			return { tier: primaryHit.score < 30 ? MATCH_TIER.Medium : MATCH_TIER.Weak, score: 30 + primaryHit.score };
		}
		if (secondary) {
			const s = secondary.toLowerCase();
			if (s.includes(q)) return { tier: MATCH_TIER.Weak, score: 80 };
			const secHit = fuzzyQuery.match(new FuzzyText(secondary));
			if (secHit.matches) return { tier: MATCH_TIER.Weak, score: 120 + secHit.score };
		}
	}
	return null;
}

function buildLocalAgentItem(ref: AgentRef, tier: MatchTier): MentionItem {
	const url = `agent://${ref.id}`;
	const title = compactTitle(ref.displayName, ref.id);
	const tone = statusTone(ref.status);
	const detail = ref.activity || (ref.id !== title ? ref.id : "");
	const right = shortModelLabel(ref.history?.resolvedModel) || ref.history?.agent || "";
	return {
		category: "agents",
		tier,
		value: url,
		insertText: url,
		appendSpace: true,
		label: title,
		description: detail || ref.status,
		nativeDetail: detail || ref.status,
		state: ref.status,
		icon: currentTheme().symbols.symbol("mention.agent"),
		iconName: "agent",
		pickerItem: {
			id: `agent:${url}`,
			label: title,
			...(detail ? { detail } : {}),
			dot: tone,
			badges: [{ text: ref.status, tone }],
			...(right ? { facts: { right } } : {}),
		},
	};
}

interface ForeignItemOptions {
	url: string;
	/** Place fact of the owning root: `pid 200`, or `pid 200/<root-id>` for another root of a multi-root host. */
	place: string;
	tier: MatchTier;
}

/** Another instance's root: `agent://<pid>` for its primary root, `agent://<pid>/<root-id>` otherwise. */
function buildForeignRootItem(
	options: ForeignItemOptions & { title: string; status: AgentStatus | "unknown" },
): MentionItem {
	const { url, place, tier, title, status } = options;
	const tone = statusTone(status);
	return {
		category: "agents",
		tier,
		value: url,
		insertText: url,
		appendSpace: true,
		label: title,
		description: status === "unknown" ? place : `${status} · ${place}`,
		nativeDetail: status === "unknown" ? "peer session" : status,
		state: place,
		icon: currentTheme().symbols.symbol("mention.peer"),
		iconName: "users",
		pickerItem: {
			id: `agent:${url}`,
			label: title,
			detail: status === "unknown" ? "peer session" : status,
			dot: tone,
			badges: [{ text: "peer", tone: "accent" }],
			facts: { right: place },
		},
	};
}

/** Another instance's subagent, shown under the root that owns it. */
function buildForeignSubagentItem(options: ForeignItemOptions & { sub: MeshSubagent; rootName: string }): MentionItem {
	const { url, place, tier, sub, rootName } = options;
	const tone = statusTone(sub.status);
	// Lead with `sub.id` so sibling subagents under one peer never truncate to identical clones.
	return {
		category: "agents",
		tier,
		value: url,
		insertText: url,
		appendSpace: true,
		label: sub.id,
		description: `${rootName} · ${sub.status}`,
		nativeDetail: rootName,
		state: place,
		icon: currentTheme().symbols.symbol("mention.peer"),
		iconName: "users",
		pickerItem: {
			id: `agent:${url}`,
			label: sub.id,
			detail: rootName,
			dot: tone,
			badges: [{ text: "peer", tone: "accent" }],
			facts: { right: place },
		},
	};
}

/** Local and foreign mesh subagents mention source. */
export class AgentsMentionSource implements MentionSource {
	readonly id = "agents" as const;
	readonly label = "Agents";

	readonly #host: AgentsMentionHost;

	constructor(host: AgentsMentionHost = {}) {
		this.#host = host;
	}

	querySync(q: MentionQuery): MentionSourceResult {
		const explicit = q.syntaxLock === "agents";
		const localRefs = (this.#host.registry?.() ?? AgentRegistry.global())
			.list()
			.filter(ref => ref.kind !== "advisor" && ref.id !== MAIN_AGENT_ID && (explicit || isLiveStatus(ref.status)));
		const mesh = this.#host.mesh ? this.#host.mesh() : agentMesh();
		const meshProject = mesh?.project;
		const peers = mesh?.peers({ allProjects: explicit }) ?? [];
		const livePeers = explicit
			? peers
			: peers.filter(peer =>
					meshRoots(peer).some(
						root => isLiveStatus(root.status) || root.agents.some(sub => isLiveStatus(sub.status)),
					),
				);

		const hasAny = localRefs.length > 0 || livePeers.length > 0;
		if (!hasAny) {
			return { category: "agents", items: [], bestTier: MATCH_TIER.None, total: 0, available: false };
		}

		const trimmed = q.query.trim();
		const fuzzyQuery = trimmed ? new FuzzyQuery(trimmed) : undefined;
		const rows: CandidateRow[] = [];
		const seenUrls = new Set<string>();

		const pushUnique = (row: CandidateRow) => {
			if (seenUrls.has(row.url)) return;
			seenUrls.add(row.url);
			rows.push(row);
		};

		for (const ref of localRefs) {
			const primary = ref.displayName && ref.displayName !== ref.id ? `${ref.id} ${ref.displayName}` : ref.id;
			const secondary = [ref.activity ?? "", ref.history?.agent ?? "", ref.status].filter(Boolean).join(" ");
			const matched = scoreMatch(trimmed, fuzzyQuery, primary, secondary, explicit);
			if (!matched) continue;
			pushUnique({
				url: `agent://${ref.id}`,
				item: buildLocalAgentItem(ref, matched.tier),
				distance: 0,
				statusRank: statusOrder(ref.status),
				recency: ref.lastActivity,
				score: matched.score,
			});
		}

		for (const peer of livePeers) {
			const roots = meshRoots(peer);
			const primaryId = primaryMeshRoot(peer).id;
			for (const root of roots) {
				const isPrimary = root.id === primaryId;
				const folder = root.project && root.project !== meshProject ? path.basename(root.project) : undefined;
				// Plain `@` lists this project's roots; `@p2p:` (explicit) adds the others, folder-tagged.
				if (folder && !explicit) continue;
				const distance = folder ? 2 : 1;
				// The primary root keeps the bare pid; every other root is its own addressable agent.
				const addressId = isPrimary ? String(peer.pid) : `${peer.pid}/${root.id}`;
				const place = folder ? `${folder} · pid ${addressId}` : `pid ${addressId}`;
				const url = `agent://${addressId}`;
				const rootName = compactTitle(root.title, isPrimary ? `pid ${peer.pid}` : root.id);
				const where = `peer ${peer.pid}${folder ? ` ${folder}` : ""}${isPrimary ? "" : ` ${root.id}`}`;
				if (explicit || isLiveStatus(root.status)) {
					const rootHit = scoreMatch(trimmed, fuzzyQuery, rootName, `${where} ${root.status}`, explicit);
					if (rootHit) {
						pushUnique({
							url,
							item: buildForeignRootItem({
								url,
								place,
								tier: rootHit.tier,
								title: rootName,
								status: root.status,
							}),
							distance,
							statusRank: statusOrder(root.status),
							recency: root.lastActivityAt ?? 0,
							score: rootHit.score,
						});
					}
				}

				for (const sub of root.agents) {
					if (sub.id === MAIN_AGENT_ID) continue;
					if (!explicit && !isLiveStatus(sub.status)) continue;
					const subUrl = `agent://${peer.pid}/${sub.id}`;
					const subHit = scoreMatch(trimmed, fuzzyQuery, sub.id, `${rootName} ${where} ${sub.status}`, explicit);
					if (!subHit) continue;
					pushUnique({
						url: subUrl,
						item: buildForeignSubagentItem({ url: subUrl, place, tier: subHit.tier, sub, rootName }),
						distance,
						statusRank: statusOrder(sub.status),
						recency: root.lastActivityAt ?? 0,
						score: subHit.score,
					});
				}
			}
		}

		// Broadcast `agent://all` only when explicitly scoped to Agents or when typing `all`.
		if (explicit || trimmed.toLowerCase() === "all") {
			const allHit = scoreMatch(trimmed, fuzzyQuery, "all", "broadcast every agent", explicit);
			if (allHit) {
				const icon = currentTheme().symbols.symbol("mention.agent");
				pushUnique({
					url: "agent://all",
					item: {
						category: "agents",
						tier: trimmed ? allHit.tier : MATCH_TIER.Weak,
						value: "agent://all",
						insertText: "agent://all",
						appendSpace: true,
						label: "all",
						description: "Broadcast to all local agents",
						icon,
						iconName: "users",
						pickerItem: {
							id: "agent:agent://all",
							label: "all",
							detail: "Broadcast to all local agents",
							icon: "users",
						},
					},
					distance: 0,
					statusRank: 5,
					recency: 0,
					score: allHit.score + 50,
				});
			}
		}

		rows.sort(
			(a, b) =>
				a.item.tier - b.item.tier ||
				a.distance - b.distance ||
				a.statusRank - b.statusRank ||
				a.score - b.score ||
				b.recency - a.recency,
		);

		const items = rows.slice(0, MAX_AGENT_ITEMS).map(row => row.item);
		const bestTier = items.reduce<MatchTier>((best, item) => (item.tier < best ? item.tier : best), MATCH_TIER.None);
		return {
			category: "agents",
			items,
			bestTier,
			total: rows.length,
			available: true,
		};
	}
}
