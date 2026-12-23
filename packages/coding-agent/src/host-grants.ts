/**
 * Explicit Host-granted capabilities for roles that can affect the outside world.
 *
 * A prompt, preset, or agent definition can declare which grants a role would
 * use, but it never supplies them. Only the host/session configuration provides
 * the concrete grant list; an omitted grant is empty, never implied.
 */

export const HOST_GRANT_EXTERNAL_LISTEN = "external.listen";
export const HOST_GRANT_EXTERNAL_SEND = "external.send";
export const HOST_GRANT_RELEASE_PUSH = "release.push";
export const HOST_GRANT_RELEASE_TAG = "release.tag";
export const HOST_GRANT_RELEASE_PUBLISH = "release.publish";

export interface HostGrantContext {
	readonly agentName?: string;
	readonly hostGrants?: readonly string[];
	readonly requiredHostGrants?: readonly string[];
}

export function hasHostGrant(hostGrants: readonly string[] | undefined, grant: string): boolean {
	return hostGrants?.includes(grant) === true;
}

export function externalLiaisonCapabilities(context: HostGrantContext): {
	readonly listen: boolean;
	readonly send: boolean;
} {
	return {
		listen: hasHostGrant(context.hostGrants, HOST_GRANT_EXTERNAL_LISTEN),
		send: hasHostGrant(context.hostGrants, HOST_GRANT_EXTERNAL_SEND),
	};
}

export function channelSendAllowed(context: HostGrantContext): boolean {
	if (!context.requiredHostGrants?.includes(HOST_GRANT_EXTERNAL_SEND)) return true;
	return hasHostGrant(context.hostGrants, HOST_GRANT_EXTERNAL_SEND);
}

const RELEASE_COMMAND_PATTERNS: readonly { readonly grant: string; readonly pattern: RegExp }[] = [
	{ grant: HOST_GRANT_RELEASE_PUSH, pattern: /\bgit\s+push\b/i },
	{ grant: HOST_GRANT_RELEASE_TAG, pattern: /\bgit\s+tag\b/i },
	{
		grant: HOST_GRANT_RELEASE_PUBLISH,
		pattern: /\b(?:npm|pnpm|yarn|bun)\s+publish\b|\bgh\s+release\s+(?:create|upload|edit)\b|\brelease-v2\b/i,
	},
];

/**
 * Return the Host grants a release-manager-style command would need. Empty
 * means the command is not a remote push/tag/publish operation.
 */
export function requiredReleaseGrants(command: string): string[] {
	const grants: string[] = [];
	for (const { grant, pattern } of RELEASE_COMMAND_PATTERNS) {
		if (pattern.test(command)) grants.push(grant);
	}
	return grants;
}

export function assertReleaseCommandAllowed(context: HostGrantContext, command: string): void {
	if (context.agentName?.toLowerCase() !== "release-manager") return;
	if (!context.requiredHostGrants?.some(grant => grant.startsWith("release."))) return;
	const missing = requiredReleaseGrants(command).filter(grant => !hasHostGrant(context.hostGrants, grant));
	if (missing.length > 0) {
		throw new Error(
			`Release manager default is read-only: missing explicit Host grant(s) ${missing.join(", ")}. Ask the user to grant the capability before running this command.`,
		);
	}
}
