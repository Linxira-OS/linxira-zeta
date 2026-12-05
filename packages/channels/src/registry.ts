/**
 * Platform adapter registry.
 *
 * Registration is keyed by platform: one adapter implementation serves every
 * instance of that platform. Instances (bot credentials) and their agent
 * profiles are runtime configuration, not registry entries.
 */

import type { ChannelPlatform } from "./channel";
import {
	resolveChannelAdapterCapabilities,
	type ChannelAdapterCapabilities,
	type ChannelAdapterFactory,
} from "./adapter";

/** What a built-in or plugin adapter registers. */
export interface ChannelAdapterDescriptor {
	platform: ChannelPlatform;
	/** Human-readable implementation name for status and settings surfaces. */
	label: string;
	/** Declared surfaces; omitted keys default to `false`. */
	capabilities: Partial<ChannelAdapterCapabilities>;
	/** Builds the adapter for one instance; `undefined` = not startable. */
	create: ChannelAdapterFactory;
}

/** A descriptor after defaults are resolved and the registration is owned by the registry. */
export interface RegisteredChannelAdapterDescriptor extends Omit<ChannelAdapterDescriptor, "capabilities"> {
	readonly capabilities: Readonly<ChannelAdapterCapabilities>;
	/** True when installed through the built-in seam. */
	readonly builtin: boolean;
}

const channelAdapters = new Map<ChannelPlatform, RegisteredChannelAdapterDescriptor>();

function register(descriptor: ChannelAdapterDescriptor, builtin: boolean): RegisteredChannelAdapterDescriptor {
	const existing = channelAdapters.get(descriptor.platform);
	if (existing) {
		throw new Error(
			`Channel adapter for "${descriptor.platform}" is already registered as "${existing.label}" ` +
				`(${existing.builtin ? "built-in" : "plugin"}); refusing duplicate "${descriptor.label}".`,
		);
	}
	const registered: RegisteredChannelAdapterDescriptor = Object.freeze({
		platform: descriptor.platform,
		label: descriptor.label,
		capabilities: Object.freeze(resolveChannelAdapterCapabilities(descriptor.capabilities)),
		create: descriptor.create,
		builtin,
	});
	channelAdapters.set(descriptor.platform, registered);
	return registered;
}

/** Register a plugin or shipped adapter implementation for one platform. */
export function registerChannelAdapter(descriptor: ChannelAdapterDescriptor): RegisteredChannelAdapterDescriptor {
	return register(descriptor, false);
}

/**
 * Built-in descriptor registration seam.
 *
 * `builtins.ts` registers the shipped adapters through this function when the
 * package entry point loads, before `startChannels` can construct one.
 * Built-ins and plugins share one lookup path and duplicate policy; the
 * registry never imports `index.ts` (which would cycle).
 */
export function registerBuiltinChannelAdapter(
	descriptor: ChannelAdapterDescriptor,
): RegisteredChannelAdapterDescriptor {
	return register(descriptor, true);
}

/** The adapter registered for one platform, if any. */
export function getChannelAdapter(platform: ChannelPlatform): RegisteredChannelAdapterDescriptor | undefined {
	return channelAdapters.get(platform);
}

/** Every registered adapter, in registration order. */
export function listChannelAdapters(): readonly RegisteredChannelAdapterDescriptor[] {
	return [...channelAdapters.values()];
}
