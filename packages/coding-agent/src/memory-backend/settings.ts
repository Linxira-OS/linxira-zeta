/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";

// Memory backend selector — picks between local memories pipeline,
// Mnemopi local SQLite, Hindsight remote memory, Sharpshooter project
// decisions, or off. The legacy
// `memories.enabled` flag is migration input only; see config/settings.ts.
// Protocol hosts (RPC/ACP) start with memory off: embedders opt in through their own settings layer.
export const cfgMemoryBackend = register({
	id: "memory.backend",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: ["off", "local", "hindsight", "mnemopi", "sharpshooter"] as const,
	default: "off",
	ui: {
		tab: "memory",
		group: "General",
		label: "Memory Backend",
		description: "Off, local summary pipeline, Mnemopi SQLite, Hindsight remote memory, or Sharpshooter",
		options: [
			{ value: "off", label: "Off", description: "No memory subsystem runs" },
			{ value: "local", label: "Local", description: "Local rollout summarisation pipeline (memory_summary.md)" },
			{ value: "hindsight", label: "Hindsight", description: "Vectorize Hindsight remote memory service" },
			{
				value: "mnemopi",
				label: "Mnemopi",
				description: "Local SQLite recall/retain backend with optional embeddings",
			},
			{
				value: "sharpshooter",
				label: "Sharpshooter",
				description:
					"Friction-gated project decision files (architecture/product/style), consolidated in the background",
			},
		],
	},
});

/**
 * Persona-only background dreaming (ADR-0114). Default off; even when enabled
 * it requires a review surface and an explicit retention policy, never runs
 * while `memory.backend` is off, and never writes conversation scopes or sends
 * channel output.
 */
export const cfgMemoryDreamingEnabled = register({
	id: "memory.dreaming.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "memory",
		group: "Dreaming",
		label: "Persona Dreaming",
		description:
			"Off by default. Proposes persona candidates for review only; requires a review surface and retention policy and never runs when memory.backend is off",
	},
});

/** Automatic cadence, committed windows, or explicit tool writes only. */
export const cfgMemoryExtractionMode = register({
	id: "memory.extractionMode",
	type: "enum",
	values: ["auto", "window", "manual"] as const,
	default: "auto",
});
