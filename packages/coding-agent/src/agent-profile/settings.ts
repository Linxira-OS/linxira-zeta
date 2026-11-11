import { register } from "../config/registry";

/**
 * Default agent profile for a main session. Empty keeps today's behavior;
 * `--agent-profile` overrides it for one launch. Profiles live in
 * `<agentDir>/agent-profiles.json` and `<cwd>/.zeta/agent-profiles.json`.
 */
export const cfgAgentProfile = register({
	id: "agent.profile",
	type: "string",
	default: "",
	ui: {
		tab: "tools",
		group: "Exposure",
		label: "Agent Profile",
		description:
			"Default profile id for a main session (tools/persona/model/memory). Empty uses the normal surface; --agent-profile overrides per launch.",
	},
});
