// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { fireAndForget } from "@/util/util";
import { createBlock } from "@/store/global";
import type { TermWrap } from "../termwrap";
import type { TspHostNode, TspHostSnapshot, TspSurfaceSnapshot } from "./host";
import type { TspDocument, TspNode, TspSurfaceEvent } from "./render-types";
import { TspSurface } from "./renderer";
import "./renderer.css";

/** Adapt the host's compact node map to the renderer's view contract. */
export function toTspDocument(surface: TspSurfaceSnapshot): TspDocument {
	const nodes = new Map<string, TspNode>();
	const build = (node: TspHostNode): TspNode => {
		const existing = nodes.get(node.id);
		if (existing) return existing;
		const view: TspNode = { id: node.id, kind: node.k, props: node.p, children: [] };
		// Reveal/scroll are node directives, not wire props: carry them so the
		// surface can act on the host's last op for this node.
		if (node.reveal !== undefined) view.reveal = node.reveal;
		if (node.scroll !== undefined) view.scroll = node.scroll;
		nodes.set(node.id, view);
		for (const id of node.children) {
			const child = surface.nodes.get(id);
			if (child) (view.children as TspNode[]).push(build(child));
		}
		return view;
	};
	const root = surface.nodes.get(surface.rootId);
	if (root) build(root);
	return { rootIds: root ? [root.id] : [], nodes };
}

/**
 * Whether a surface event may hand keyboard focus back to the pty. A control
 * event must not yank focus out of an editable field: a composer may be the
 * very thing the event came from, and a click on a transcript card should not
 * cancel typing.
 */
export function shouldRefocusTerminal(target: EventTarget | null): boolean {
	const element = target as { closest?: (selector: string) => unknown } | null;
	if (!element || typeof element.closest !== "function") return true;
	return element.closest("textarea, input, [contenteditable='true'], .tsp-editor, .tsp-field") === null;
}

/** Mount TSP surfaces into the container TermWrap exposes once a guest engages. */
export function TspSurfaceMount({ termWrap }: { termWrap: TermWrap | null }) {
	const host = termWrap?.tspHost ?? null;
	const [snapshot, setSnapshot] = useState<TspHostSnapshot | null>(host?.getSnapshot() ?? null);

	useEffect(() => {
		if (!host) {
			setSnapshot(null);
			return;
		}
		setSnapshot(host.getSnapshot());
		return host.subscribe(setSnapshot);
	}, [host]);

	const active = snapshot?.active
		? (snapshot.surfaces.find(surface => surface.id === snapshot.activeSurfaceId) ?? snapshot.surfaces.at(-1))
		: undefined;
	const doc = useMemo(() => (active ? toTspDocument(active) : null), [active]);
	const container = termWrap?.getTspSurfaceContainer() ?? null;

	useEffect(() => {
		if (!container) return;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (!event.ctrlKey || event.altKey || event.metaKey) return;
			if (event.key !== "c" && event.key !== "d") return;
			const target = event.target as HTMLElement | null;
			if (target?.closest("textarea, input, [contenteditable='true'], .tsp-editor, .tsp-annotator-overlay")) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			termWrap?.focusTerminal();
			termWrap?.sendDataHandler?.(event.key === "c" ? "\x03" : "\x04");
		};
		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	}, [container, termWrap]);

	if (!active || !doc || !container) return null;
	const surfaces = snapshot?.surfaces.filter(surface => !surface.kept) ?? [];

	const onClose = (): void => {
		if (!snapshot?.activeSurfaceId) return;
		host?.closeSurface(snapshot.activeSurfaceId);
	};
	const onEvent = (event: TspSurfaceEvent): void => {
		if (active.listen === false) return;
		host?.sendEvent({ ...event, ...(snapshot?.activeSurfaceId ? { sf: snapshot.activeSurfaceId } : {}) });
		// The guest's native backend routes keyboard input from the pty, but an
		// editable field inside the surface owns the keyboard while it has
		// focus. Only non-editable controls hand focus back.
		if (shouldRefocusTerminal(typeof document === "undefined" ? null : document.activeElement)) {
			termWrap?.focusTerminal();
		}
	};

	return createPortal(
		<div
			className="tsp-surface-shell"
			style={
				termWrap?.terminal?.options?.fontFamily
					? ({ "--term-font-family": termWrap.terminal.options.fontFamily } as CSSProperties)
					: undefined
			}
		>
			{surfaces.length > 1 ? (
				<div className="tsp-surface-tabs" role="tablist" aria-label="Terminal program pages">
					{surfaces.map(surface => (
						<span key={surface.id} className="tsp-surface-tab-group">
							<button
								type="button"
								role="tab"
								aria-selected={surface.id === active.id}
								className="tsp-surface-tab"
								onClick={() => host?.activateSurface(surface.id)}
							>
								{surface.title || surface.role || surface.id}
							</button>
							<button
								type="button"
								className="tsp-surface-tab-detach"
								aria-label={`Open ${surface.title || surface.id} in a new tab`}
								title="Open in a new tab"
								onClick={() =>
									fireAndForget(() =>
										createBlock({
											meta: {
												view: "tsp",
												"tsp:host": termWrap?.blockId,
												"tsp:surface": surface.id,
											} as MetaType,
										}),
									)
								}
							>
								⧉
							</button>
						</span>
					))}
				</div>
			) : null}
			<TspSurface
				doc={doc}
				blobs={host?.getBlobs()}
				focusedId={active.focusedId}
				features={snapshot?.features}
				onEvent={onEvent}
				font={active.font}
				styles={active.styles}
				closable={active.closable}
				onClose={onClose}
			/>
		</div>,
		container,
	);
}
