/**
 * Lazy binding for the cross-instance agent mesh. The implementation
 * (`mesh-link.ts`) is loaded only when the interactive session's
 * cross-instance setting enables it, or when a serve host installs its
 * process-global mesh, keeping the startup import graph lean.
 */
import type { Settings } from "../config/settings";
import type { AgentSession } from "../session/agent-session";
import { cfgTaskCrossInstance } from "../task/settings";
import type * as MeshLink from "./mesh-link";

let mesh: MeshLink.AgentMesh | undefined;

/** The active mesh link, if the interactive session or serve host installed one. */
export function agentMesh(): MeshLink.AgentMesh | undefined {
	return mesh;
}

/** Join or leave the room as `session`'s cross-instance setting changes. */
export function bindAgentMesh(projectDir: string, settings: Settings, session: AgentSession): () => void {
	const apply = (enabled: boolean) => {
		if (enabled) {
			if (!mesh) {
				// An initially enabled mesh must be visible before bindAgentMesh returns.
				const { AgentMesh, createSessionAgentMeshSource }: typeof MeshLink = require("./mesh-link");
				mesh = new AgentMesh(createSessionAgentMeshSource(projectDir, session));
			}
		} else {
			const previous = mesh;
			mesh = undefined;
			previous?.stop();
		}
	};
	const unlisten = cfgTaskCrossInstance.listen(settings, apply);
	apply(cfgTaskCrossInstance.get(settings));
	return () => {
		unlisten();
		apply(false);
	};
}

/**
 * Install the process-global mesh for a `zetacode serve` host, advertising
 * every live top-level root in the agent registry. Replaces any existing mesh;
 * the returned disposer stops and clears it (idempotently, and only while it
 * is still the active mesh).
 */
export function bindHostAgentMesh(projectDir?: string): () => void {
	const previous = mesh;
	mesh = undefined;
	previous?.stop();
	const { AgentMesh, createHostAgentMeshSource }: typeof MeshLink = require("./mesh-link");
	const host = new AgentMesh(createHostAgentMeshSource(projectDir));
	mesh = host;
	let disposed = false;
	return () => {
		if (disposed) return;
		disposed = true;
		if (mesh === host) mesh = undefined;
		host.stop();
	};
}
