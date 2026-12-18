/**
 * Stable Team message identity colours shared by the TUI Team Hub and the
 * HTML Team Home page. Values mirror
 * `packages/coding-agent/src/modes/view-model/overlays/team-agent-colors.ts`:
 * Main and external users keep dedicated tokens; each worker hashes into the
 * closed worker palette so a sender keeps the same identity across reloads and
 * surfaces.
 */
export const TEAM_AGENT_WORKER_COLOR_TOKENS = ["cobalt", "amber", "jade", "violet", "teal", "rose"] as const;
export type TeamAgentWorkerColorToken = (typeof TEAM_AGENT_WORKER_COLOR_TOKENS)[number];
export type TeamAgentColorToken = "main" | "user" | TeamAgentWorkerColorToken;

export const TEAM_AGENT_COLOR_TOKENS = ["main", "user", ...TEAM_AGENT_WORKER_COLOR_TOKENS] as const;

export const TEAM_AGENT_PALETTE = {
	main: { light: "#0969da", dark: "#58a6ff" },
	user: { light: "#6b7280", dark: "#9ca3af" },
	cobalt: { light: "#1d4ed8", dark: "#7aa2f7" },
	amber: { light: "#b45309", dark: "#e0af68" },
	jade: { light: "#15803d", dark: "#9ece6a" },
	violet: { light: "#7c3aed", dark: "#bb9af7" },
	teal: { light: "#0f766e", dark: "#7dcfff" },
	rose: { light: "#be123c", dark: "#f7768e" },
} as const satisfies Record<TeamAgentColorToken, { readonly light: string; readonly dark: string }>;

/** Stable colour token for a room sender; Main is fixed, workers hash into the controlled worker set. */
export function teamAgentColorToken(senderId: string, ownerId?: string): TeamAgentColorToken {
	if (senderId === "user") return "user";
	if (ownerId !== undefined ? senderId === ownerId : senderId === "Main" || senderId === "main") return "main";
	let hash = 2_166_136_261;
	for (let index = 0; index < senderId.length; index++) {
		hash ^= senderId.charCodeAt(index);
		hash = Math.imul(hash, 16_777_619);
	}
	return TEAM_AGENT_WORKER_COLOR_TOKENS[(hash >>> 0) % TEAM_AGENT_WORKER_COLOR_TOKENS.length]!;
}

/** Inline CSS variables carrying the light/dark palette pair for one token. */
export function teamAgentColorVariables(token: TeamAgentColorToken): Record<string, string> {
	const pair = TEAM_AGENT_PALETTE[token];
	return { "--team-home-agent-light": pair.light, "--team-home-agent-dark": pair.dark };
}
